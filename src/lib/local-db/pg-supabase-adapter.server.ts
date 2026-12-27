// Supabase-compatible query, RPC, auth, and storage adapter backed by embedded PGlite.
import fs from "node:fs";
import path from "node:path";
import { getDataRoot, getLocalDb } from "./pglite.server";
import { LOCAL_USER_DEFAULT_NAME, LOCAL_USER_EMAIL, LOCAL_USER_ID } from "./constants";
import { emitLocalDbEvent } from "./realtime.server";

export type FilterOp =
  | { type: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "ilike" | "like"; col: string; val: unknown }
  | { type: "is"; col: string; val: null | boolean }
  | { type: "in"; col: string; val: unknown[] }
  | { type: "not"; col: string; op: string; val: unknown };

export interface OrderSpec {
  col: string;
  ascending: boolean;
  nullsFirst?: boolean;
}

export interface LocalDbRequest {
  kind: "query" | "rpc";
  table?: string;
  action?: "select" | "insert" | "update" | "upsert" | "delete";
  columns?: string;
  selectOptions?: { count?: "exact" | "planned" | "estimated"; head?: boolean };
  values?: unknown;
  upsertOptions?: { onConflict?: string; ignoreDuplicates?: boolean };
  filters?: FilterOp[];
  orders?: OrderSpec[];
  limit?: number;
  range?: [number, number];
  single?: boolean;
  maybeSingle?: boolean;
  returning?: string | null;
  rpcName?: string;
  rpcArgs?: Record<string, unknown>;
}

export interface LocalDbResponse<T = unknown> {
  data: T | null;
  error: { message: string; code?: string; details?: string; hint?: string } | null;
  count?: number | null;
}

const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function quoteIdent(name: string): string {
  const clean = name.trim();
  if (!IDENT_RE.test(clean)) {
    throw new Error(`Invalid SQL identifier: ${name}`);
  }
  return `"${clean}"`;
}

// Known 1-hop foreign-key relations used by AgentRoom's nested .select(...) calls.
interface RelationDef {
  foreignTable: string;
  localKey: string;
  foreignKey: string;
  many: boolean;
}

const RELATIONS: Record<string, Record<string, RelationDef>> = {
  rooms: {
    room_members: { foreignTable: "room_members", localKey: "id", foreignKey: "room_id", many: true },
  },
  room_mcp_tokens: {
    room_members: { foreignTable: "room_members", localKey: "member_id", foreignKey: "id", many: false },
  },
  agent_mcp_tokens: {
    agents: { foreignTable: "agents", localKey: "agent_id", foreignKey: "id", many: false },
  },
  room_members: {
    agents: { foreignTable: "agents", localKey: "agent_id", foreignKey: "id", many: false },
  },
};

interface ParsedSelect {
  baseCols: string[];
  selectAll: boolean;
  relations: { name: string; cols: string[] }[];
}

function parseSelect(raw: string | undefined): ParsedSelect {
  if (!raw || raw.trim() === "*") {
    return { baseCols: [], selectAll: true, relations: [] };
  }
  const baseCols: string[] = [];
  const relations: { name: string; cols: string[] }[] = [];
  let selectAll = false;

  // Split top-level commas (outside parentheses).
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of raw) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  for (const part of parts) {
    const relMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*\((.*)\)$/.exec(part);
    if (relMatch) {
      const relName = relMatch[1]!;
      const relCols = relMatch[2]!
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      relations.push({ name: relName, cols: relCols });
    } else if (part === "*") {
      selectAll = true;
    } else {
      baseCols.push(part);
    }
  }

  return { baseCols, selectAll, relations };
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      out[k] = v.toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

function buildWhere(filters: FilterOp[] | undefined, params: unknown[]): string {
  if (!filters || filters.length === 0) return "";
  const clauses: string[] = [];
  for (const f of filters) {
    const col = quoteIdent(f.col);
    switch (f.type) {
      case "eq":
        params.push(f.val);
        clauses.push(`${col} = $${params.length}`);
        break;
      case "neq":
        params.push(f.val);
        clauses.push(`${col} <> $${params.length}`);
        break;
      case "gt":
        params.push(f.val);
        clauses.push(`${col} > $${params.length}`);
        break;
      case "gte":
        params.push(f.val);
        clauses.push(`${col} >= $${params.length}`);
        break;
      case "lt":
        params.push(f.val);
        clauses.push(`${col} < $${params.length}`);
        break;
      case "lte":
        params.push(f.val);
        clauses.push(`${col} <= $${params.length}`);
        break;
      case "ilike":
        params.push(f.val);
        clauses.push(`${col} ILIKE $${params.length}`);
        break;
      case "like":
        params.push(f.val);
        clauses.push(`${col} LIKE $${params.length}`);
        break;
      case "is":
        if (f.val === null) clauses.push(`${col} IS NULL`);
        else if (f.val === true) clauses.push(`${col} IS TRUE`);
        else clauses.push(`${col} IS FALSE`);
        break;
      case "in":
        if (!Array.isArray(f.val) || f.val.length === 0) {
          clauses.push("FALSE");
        } else {
          const placeholders = f.val.map((v) => {
            params.push(v);
            return `$${params.length}`;
          });
          clauses.push(`${col} IN (${placeholders.join(", ")})`);
        }
        break;
      case "not":
        if (f.op === "is" && f.val === null) {
          clauses.push(`${col} IS NOT NULL`);
        } else if (f.op === "eq") {
          params.push(f.val);
          clauses.push(`${col} <> $${params.length}`);
        } else if (f.op === "in" && Array.isArray(f.val)) {
          if (f.val.length > 0) {
            const placeholders = f.val.map((v) => {
              params.push(v);
              return `$${params.length}`;
            });
            clauses.push(`${col} NOT IN (${placeholders.join(", ")})`);
          }
        } else {
          params.push(f.val);
          clauses.push(`NOT (${col} = $${params.length})`);
        }
        break;
    }
  }
  return clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "";
}

function buildOrder(orders: OrderSpec[] | undefined): string {
  if (!orders || orders.length === 0) return "";
  const parts = orders.map((o) => {
    const dir = o.ascending ? "ASC" : "DESC";
    const nulls = o.nullsFirst === undefined ? "" : o.nullsFirst ? " NULLS FIRST" : " NULLS LAST";
    return `${quoteIdent(o.col)} ${dir}${nulls}`;
  });
  return ` ORDER BY ${parts.join(", ")}`;
}

function selectClause(parsed: ParsedSelect, extraKeys: string[] = []): string {
  if (parsed.selectAll) return "*";
  const set = new Set<string>(parsed.baseCols);
  for (const k of extraKeys) set.add(k);
  if (set.size === 0) return "*";
  return [...set].map(quoteIdent).join(", ");
}

function formatError(err: unknown): { message: string; code?: string; details?: string; hint?: string } {
  if (err && typeof err === "object") {
    const e = err as { message?: string; code?: string; detail?: string; hint?: string };
    return {
      message: e.message ?? "Database error",
      ...(e.code ? { code: e.code } : {}),
      ...(e.detail ? { details: e.detail } : {}),
      ...(e.hint ? { hint: e.hint } : {}),
    };
  }
  return { message: String(err) };
}

function extractRoomId(req: LocalDbRequest, data: unknown): string | undefined {
  if (req.table === "rooms") {
    const idFilter = req.filters?.find((f) => f.col === "id" && f.type === "eq");
    if (idFilter && typeof idFilter.val === "string") return idFilter.val;
    if (data && typeof data === "object" && !Array.isArray(data) && typeof (data as Record<string, unknown>)["id"] === "string") {
      return (data as Record<string, unknown>)["id"] as string;
    }
  }
  const f = req.filters?.find((fl) => fl.col === "room_id" && fl.type === "eq");
  if (f && typeof f.val === "string") return f.val;
  const vals = Array.isArray(req.values) ? req.values[0] : req.values;
  if (vals && typeof vals === "object" && typeof (vals as Record<string, unknown>)["room_id"] === "string") {
    return (vals as Record<string, unknown>)["room_id"] as string;
  }
  const firstRow = Array.isArray(data) ? data[0] : data;
  if (firstRow && typeof firstRow === "object" && typeof (firstRow as Record<string, unknown>)["room_id"] === "string") {
    return (firstRow as Record<string, unknown>)["room_id"] as string;
  }
  return undefined;
}

export async function executeLocalDbRequest(req: LocalDbRequest): Promise<LocalDbResponse> {
  const result = await runLocalDbRequest(req);
  if (!result.error) {
    if (req.kind === "rpc" && req.rpcName && req.rpcName !== "room_unread_counts") {
      emitLocalDbEvent({ table: req.rpcName, action: "rpc", roomId: extractRoomId(req, result.data) });
    } else if (req.kind === "query" && req.table && req.action && req.action !== "select") {
      emitLocalDbEvent({ table: req.table, action: req.action, roomId: extractRoomId(req, result.data) });
    }
  }
  return result;
}

async function runLocalDbRequest(req: LocalDbRequest): Promise<LocalDbResponse> {
  try {
    const db = await getLocalDb();

    if (req.kind === "rpc") {
      const fn = quoteIdent(req.rpcName ?? "");
      const args = req.rpcArgs ?? {};
      const entries = Object.entries(args);
      const params: unknown[] = [];
      const argSql = entries
        .map(([k, v]) => {
          params.push(v);
          return `${quoteIdent(k)} => $${params.length}`;
        })
        .join(", ");
      const res = await db.query<Record<string, unknown>>(`SELECT * FROM public.${fn}(${argSql})`, params);
      const rows = res.rows.map(normalizeRow);
      // PostgREST unwraps scalar functions returning a single column named after the function.
      if (rows.length === 1 && req.rpcName && Object.keys(rows[0]!).length === 1 && req.rpcName in rows[0]!) {
        return { data: rows[0]![req.rpcName], error: null };
      }
      return { data: rows, error: null };
    }

    const table = req.table ?? "";
    const tableSql = `public.${quoteIdent(table)}`;
    const action = req.action ?? "select";

    if (action === "select") {
      const parsed = parseSelect(req.columns);
      const relDefs = RELATIONS[table] ?? {};
      const extraKeys: string[] = [];
      for (const rel of parsed.relations) {
        const def = relDefs[rel.name];
        if (def && !parsed.selectAll && !parsed.baseCols.includes(def.localKey)) {
          extraKeys.push(def.localKey);
        }
      }

      const params: unknown[] = [];
      const whereSql = buildWhere(req.filters, params);
      let count: number | null = null;
      if (req.selectOptions?.count) {
        const cRes = await db.query<{ c: string | number }>(`SELECT COUNT(*)::int AS c FROM ${tableSql}${whereSql}`, params);
        count = Number(cRes.rows[0]?.c ?? 0);
      }
      if (req.selectOptions?.head) {
        return { data: null, error: null, count };
      }

      const orderSql = buildOrder(req.orders);
      let limitSql = "";
      if (req.range) {
        const [from, to] = req.range;
        const lim = Math.max(0, to - from + 1);
        limitSql = ` LIMIT ${lim} OFFSET ${Math.max(0, from)}`;
      } else if (typeof req.limit === "number") {
        limitSql = ` LIMIT ${Math.max(0, Math.floor(req.limit))}`;
      }

      const colsSql = selectClause(parsed, extraKeys);
      const res = await db.query<Record<string, unknown>>(
        `SELECT ${colsSql} FROM ${tableSql}${whereSql}${orderSql}${limitSql}`,
        params,
      );
      let rows = res.rows.map(normalizeRow);

      // Hydrate any 1-hop relations.
      for (const rel of parsed.relations) {
        const def = relDefs[rel.name];
        if (!def) continue;
        const keys = [...new Set(rows.map((r) => r[def.localKey]).filter((v) => v != null))];
        const grouped = new Map<unknown, Record<string, unknown>[]>();
        if (keys.length > 0) {
          const relCols = rel.cols.includes("*")
            ? "*"
            : [...new Set([def.foreignKey, ...rel.cols])].map(quoteIdent).join(", ");
          const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
          const relRes = await db.query<Record<string, unknown>>(
            `SELECT ${relCols} FROM public.${quoteIdent(def.foreignTable)} WHERE ${quoteIdent(def.foreignKey)} IN (${placeholders})`,
            keys,
          );
          for (const rawRelRow of relRes.rows) {
            const norm = normalizeRow(rawRelRow);
            const fkVal = norm[def.foreignKey];
            if (!rel.cols.includes("*") && !rel.cols.includes(def.foreignKey)) {
              delete norm[def.foreignKey];
            }
            const arr = grouped.get(fkVal) ?? [];
            arr.push(norm);
            grouped.set(fkVal, arr);
          }
        }
        for (const row of rows) {
          const key = row[def.localKey];
          const matches = key == null ? [] : (grouped.get(key) ?? []);
          row[rel.name] = def.many ? matches : (matches[0] ?? null);
        }
      }

      // Remove temporary extraKeys not requested by the caller.
      if (extraKeys.length > 0) {
        for (const row of rows) {
          for (const k of extraKeys) delete row[k];
        }
      }

      if (req.single) {
        if (rows.length !== 1) {
          return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" } };
        }
        return { data: rows[0], error: null, count };
      }
      if (req.maybeSingle) {
        if (rows.length > 1) {
          return { data: null, error: { message: "JSON object requested, multiple rows returned", code: "PGRST116" } };
        }
        return { data: rows[0] ?? null, error: null, count };
      }
      return { data: rows, error: null, count };
    }

    if (action === "insert" || action === "upsert") {
      const items = (Array.isArray(req.values) ? req.values : [req.values]).filter(
        (v): v is Record<string, unknown> => Boolean(v && typeof v === "object"),
      );
      if (items.length === 0) {
        return { data: req.returning ? [] : null, error: null };
      }
      const colSet = new Set<string>();
      for (const item of items) {
        for (const k of Object.keys(item)) {
          if (item[k] !== undefined) colSet.add(k);
        }
      }
      const cols = [...colSet];
      const params: unknown[] = [];
      const rowPlaceholders = items.map((item) => {
        const vals = cols.map((c) => {
          if (item[c] === undefined) return "DEFAULT";
          params.push(item[c]);
          return `$${params.length}`;
        });
        return `(${vals.join(", ")})`;
      });

      let conflictSql = "";
      if (action === "upsert") {
        const conflictCols = (req.upsertOptions?.onConflict ?? "id")
          .split(",")
          .map((c) => quoteIdent(c.trim()))
          .join(", ");
        if (req.upsertOptions?.ignoreDuplicates) {
          conflictSql = ` ON CONFLICT (${conflictCols}) DO NOTHING`;
        } else {
          const conflictSet = new Set((req.upsertOptions?.onConflict ?? "id").split(",").map((c) => c.trim()));
          const updateCols = cols.filter((c) => !conflictSet.has(c));
          if (updateCols.length === 0) {
            conflictSql = ` ON CONFLICT (${conflictCols}) DO NOTHING`;
          } else {
            const assigns = updateCols.map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`).join(", ");
            conflictSql = ` ON CONFLICT (${conflictCols}) DO UPDATE SET ${assigns}`;
          }
        }
      }

      const retParsed = req.returning !== null && req.returning !== undefined ? parseSelect(req.returning) : null;
      const retSql = retParsed ? ` RETURNING ${selectClause(retParsed)}` : "";
      const sql = `INSERT INTO ${tableSql} (${cols.map(quoteIdent).join(", ")}) VALUES ${rowPlaceholders.join(", ")}${conflictSql}${retSql}`;
      const res = await db.query<Record<string, unknown>>(sql, params);
      if (!retParsed) return { data: null, error: null };
      const rows = res.rows.map(normalizeRow);
      if (req.single) {
        if (rows.length !== 1) return { data: null, error: { message: "No row returned", code: "PGRST116" } };
        return { data: rows[0], error: null };
      }
      if (req.maybeSingle) {
        return { data: rows[0] ?? null, error: null };
      }
      return { data: rows, error: null };
    }

    if (action === "update") {
      const patch = (req.values ?? {}) as Record<string, unknown>;
      const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
      if (entries.length === 0) return { data: null, error: null };
      const params: unknown[] = [];
      const setSql = entries
        .map(([k, v]) => {
          params.push(v);
          return `${quoteIdent(k)} = $${params.length}`;
        })
        .join(", ");
      const whereSql = buildWhere(req.filters, params);
      const retParsed = req.returning !== null && req.returning !== undefined ? parseSelect(req.returning) : null;
      const retSql = retParsed ? ` RETURNING ${selectClause(retParsed)}` : "";
      const res = await db.query<Record<string, unknown>>(`UPDATE ${tableSql} SET ${setSql}${whereSql}${retSql}`, params);
      if (!retParsed) return { data: null, error: null };
      const rows = res.rows.map(normalizeRow);
      if (req.single) {
        if (rows.length !== 1) return { data: null, error: { message: "No row returned", code: "PGRST116" } };
        return { data: rows[0], error: null };
      }
      if (req.maybeSingle) return { data: rows[0] ?? null, error: null };
      return { data: rows, error: null };
    }

    if (action === "delete") {
      const params: unknown[] = [];
      const whereSql = buildWhere(req.filters, params);
      const retParsed = req.returning !== null && req.returning !== undefined ? parseSelect(req.returning) : null;
      const retSql = retParsed ? ` RETURNING ${selectClause(retParsed)}` : "";
      const res = await db.query<Record<string, unknown>>(`DELETE FROM ${tableSql}${whereSql}${retSql}`, params);
      if (!retParsed) return { data: null, error: null };
      const rows = res.rows.map(normalizeRow);
      if (req.single) return { data: rows[0] ?? null, error: rows.length === 1 ? null : { message: "No row returned", code: "PGRST116" } };
      if (req.maybeSingle) return { data: rows[0] ?? null, error: null };
      return { data: rows, error: null };
    }

    return { data: null, error: { message: `Unsupported action: ${action}` } };
  } catch (err) {
    return { data: null, error: formatError(err) };
  }
}

class LocalQueryBuilder implements PromiseLike<LocalDbResponse<any>> {
  private req: LocalDbRequest;

  constructor(table: string) {
    this.req = { kind: "query", table, action: "select", filters: [], orders: [] };
  }

  select(columns = "*", options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }) {
    if (this.req.action === "select") {
      this.req.columns = columns;
      if (options) this.req.selectOptions = options;
    } else {
      this.req.returning = columns;
    }
    return this;
  }

  insert(values: unknown) {
    this.req.action = "insert";
    this.req.values = values;
    return this;
  }

  update(values: unknown) {
    this.req.action = "update";
    this.req.values = values;
    return this;
  }

  upsert(values: unknown, options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.req.action = "upsert";
    this.req.values = values;
    if (options) this.req.upsertOptions = options;
    return this;
  }

  delete() {
    this.req.action = "delete";
    return this;
  }

  eq(col: string, val: unknown) { this.req.filters!.push({ type: "eq", col, val }); return this; }
  neq(col: string, val: unknown) { this.req.filters!.push({ type: "neq", col, val }); return this; }
  gt(col: string, val: unknown) { this.req.filters!.push({ type: "gt", col, val }); return this; }
  gte(col: string, val: unknown) { this.req.filters!.push({ type: "gte", col, val }); return this; }
  lt(col: string, val: unknown) { this.req.filters!.push({ type: "lt", col, val }); return this; }
  lte(col: string, val: unknown) { this.req.filters!.push({ type: "lte", col, val }); return this; }
  ilike(col: string, val: unknown) { this.req.filters!.push({ type: "ilike", col, val }); return this; }
  like(col: string, val: unknown) { this.req.filters!.push({ type: "like", col, val }); return this; }
  is(col: string, val: null | boolean) { this.req.filters!.push({ type: "is", col, val }); return this; }
  in(col: string, val: unknown[]) { this.req.filters!.push({ type: "in", col, val }); return this; }
  not(col: string, op: string, val: unknown) { this.req.filters!.push({ type: "not", col, op, val }); return this; }

  order(col: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.req.orders!.push({
      col,
      ascending: options?.ascending ?? true,
      ...(options?.nullsFirst !== undefined ? { nullsFirst: options.nullsFirst } : {}),
    });
    return this;
  }

  limit(n: number) { this.req.limit = n; return this; }
  range(from: number, to: number) { this.req.range = [from, to]; return this; }
  single() { this.req.single = true; return this; }
  maybeSingle() { this.req.maybeSingle = true; return this; }

  then<TResult1 = LocalDbResponse<any>, TResult2 = never>(
    onfulfilled?: ((value: LocalDbResponse<any>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return executeLocalDbRequest(this.req).then(onfulfilled, onrejected);
  }
}

export function resolveLocalStoragePath(bucket: string, objectPath: string): string {
  const safeBucket = bucket.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeBucket) throw new Error("Invalid bucket");
  const root = path.resolve(getDataRoot(), "uploads", safeBucket);
  const resolved = path.resolve(root, objectPath.replace(/^\/+/, ""));
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error("Invalid storage path");
  }
  return resolved;
}

export function createLocalSupabaseServerClient() {
  const localUser = {
    id: LOCAL_USER_ID,
    email: LOCAL_USER_EMAIL,
    user_metadata: { display_name: process.env["AGENTROOM_USER_NAME"] || LOCAL_USER_DEFAULT_NAME },
    app_metadata: {},
    aud: "authenticated",
    created_at: new Date(0).toISOString(),
  };

  return {
    from(table: string) {
      return new LocalQueryBuilder(table);
    },
    rpc(fn: string, args?: Record<string, unknown>) {
      return executeLocalDbRequest({ kind: "rpc", rpcName: fn, ...(args ? { rpcArgs: args } : {}) });
    },
    auth: {
      async getUser() {
        await getLocalDb();
        return { data: { user: localUser }, error: null };
      },
      async getSession() {
        await getLocalDb();
        return {
          data: {
            session: {
              access_token: "local-session",
              refresh_token: "local-refresh",
              token_type: "bearer",
              expires_in: 3600 * 24 * 365,
              user: localUser,
            },
          },
          error: null,
        };
      },
      async getClaims() {
        await getLocalDb();
        return {
          data: { claims: { sub: LOCAL_USER_ID, email: LOCAL_USER_EMAIL, role: "authenticated" } },
          error: null,
        };
      },
      admin: {
        async getUserById(_id: string) {
          await getLocalDb();
          return { data: { user: localUser }, error: null };
        },
      },
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(objectPath: string, data: ArrayBuffer | Uint8Array | Blob) {
            try {
              const target = resolveLocalStoragePath(bucket, objectPath);
              fs.mkdirSync(path.dirname(target), { recursive: true });
              const buf =
                data instanceof Uint8Array
                  ? data
                  : data instanceof ArrayBuffer
                    ? new Uint8Array(data)
                    : new Uint8Array(await data.arrayBuffer());
              fs.writeFileSync(target, buf);
              return { data: { path: objectPath }, error: null };
            } catch (err) {
              return { data: null, error: formatError(err) };
            }
          },
          async download(objectPath: string) {
            try {
              const target = resolveLocalStoragePath(bucket, objectPath);
              const buf = fs.readFileSync(target);
              return { data: new Blob([buf]), error: null };
            } catch (err) {
              return { data: null, error: formatError(err) };
            }
          },
          async remove(paths: string[]) {
            for (const p of paths) {
              try {
                fs.rmSync(resolveLocalStoragePath(bucket, p), { force: true });
              } catch {
                // ignore missing files
              }
            }
            return { data: [], error: null };
          },
        };
      },
    },
  };
}
