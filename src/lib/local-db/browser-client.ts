// Browser-side Supabase-compatible client for single-user local mode.
// Sends queries to /api/local-db (backed by embedded PGlite) and storage to /api/local-storage.
import { LOCAL_USER_DEFAULT_NAME, LOCAL_USER_EMAIL, LOCAL_USER_ID } from "./constants";

type LocalResponse<T = any> = {
  data: T | null;
  error: { message: string; code?: string; details?: string; hint?: string } | null;
  count?: number | null;
};

async function postLocalDb(payload: unknown): Promise<LocalResponse> {
  try {
    const res = await fetch("/api/local-db", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as LocalResponse;
    return json;
  } catch (err) {
    return { data: null, error: { message: err instanceof Error ? err.message : "Local database request failed" } };
  }
}

class BrowserQueryBuilder implements PromiseLike<LocalResponse> {
  private req: Record<string, any>;

  constructor(table: string) {
    this.req = { kind: "query", table, action: "select", filters: [], orders: [] };
  }

  select(columns = "*", options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }) {
    if (this.req["action"] === "select") {
      this.req["columns"] = columns;
      if (options) this.req["selectOptions"] = options;
    } else {
      this.req["returning"] = columns;
    }
    return this;
  }

  insert(values: unknown) { this.req["action"] = "insert"; this.req["values"] = values; return this; }
  update(values: unknown) { this.req["action"] = "update"; this.req["values"] = values; return this; }
  upsert(values: unknown, options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.req["action"] = "upsert";
    this.req["values"] = values;
    if (options) this.req["upsertOptions"] = options;
    return this;
  }
  delete() { this.req["action"] = "delete"; return this; }

  eq(col: string, val: unknown) { this.req["filters"].push({ type: "eq", col, val }); return this; }
  neq(col: string, val: unknown) { this.req["filters"].push({ type: "neq", col, val }); return this; }
  gt(col: string, val: unknown) { this.req["filters"].push({ type: "gt", col, val }); return this; }
  gte(col: string, val: unknown) { this.req["filters"].push({ type: "gte", col, val }); return this; }
  lt(col: string, val: unknown) { this.req["filters"].push({ type: "lt", col, val }); return this; }
  lte(col: string, val: unknown) { this.req["filters"].push({ type: "lte", col, val }); return this; }
  ilike(col: string, val: unknown) { this.req["filters"].push({ type: "ilike", col, val }); return this; }
  like(col: string, val: unknown) { this.req["filters"].push({ type: "like", col, val }); return this; }
  is(col: string, val: null | boolean) { this.req["filters"].push({ type: "is", col, val }); return this; }
  in(col: string, val: unknown[]) { this.req["filters"].push({ type: "in", col, val }); return this; }
  not(col: string, op: string, val: unknown) { this.req["filters"].push({ type: "not", col, op, val }); return this; }

  order(col: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.req["orders"].push({
      col,
      ascending: options?.ascending ?? true,
      ...(options?.nullsFirst !== undefined ? { nullsFirst: options.nullsFirst } : {}),
    });
    return this;
  }

  limit(n: number) { this.req["limit"] = n; return this; }
  range(from: number, to: number) { this.req["range"] = [from, to]; return this; }
  single() { this.req["single"] = true; return this; }
  maybeSingle() { this.req["maybeSingle"] = true; return this; }

  then<TResult1 = LocalResponse, TResult2 = never>(
    onfulfilled?: ((value: LocalResponse) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return postLocalDb(this.req).then(onfulfilled, onrejected);
  }
}

export function createLocalSupabaseBrowserClient() {
  const localUser = {
    id: LOCAL_USER_ID,
    email: LOCAL_USER_EMAIL,
    user_metadata: { display_name: LOCAL_USER_DEFAULT_NAME },
    app_metadata: {},
    aud: "authenticated",
    created_at: new Date(0).toISOString(),
  };

  const localSession = {
    access_token: "local-session",
    refresh_token: "local-refresh",
    token_type: "bearer",
    expires_in: 3600 * 24 * 365,
    user: localUser,
  };

  return {
    from(table: string) {
      return new BrowserQueryBuilder(table);
    },
    rpc(fn: string, args?: Record<string, unknown>) {
      return postLocalDb({ kind: "rpc", rpcName: fn, ...(args ? { rpcArgs: args } : {}) });
    },
    auth: {
      async getUser() {
        try {
          const res = await postLocalDb({ kind: "whoami" });
          const u = res.data as { id?: string; displayName?: string; needsInitialName?: boolean } | null;
          if (u?.id) {
            return {
              data: {
                user: {
                  ...localUser,
                  id: u.id,
                  email: "",
                  user_metadata: {
                    display_name: u.displayName ?? "",
                    needs_initial_name: Boolean(u.needsInitialName),
                  },
                },
              },
              error: null,
            };
          }
        } catch {
          // fallback to local owner
        }
        return { data: { user: localUser }, error: null };
      },
      async getSession() {
        const { data } = await this.getUser();
        return { data: { session: { ...localSession, user: data.user } }, error: null };
      },
      onAuthStateChange(_cb: (event: string, session: typeof localSession | null) => void) {
        return {
          data: {
            subscription: {
              unsubscribe() {},
            },
          },
        };
      },
      async signOut() {
        return { error: null };
      },
      async signInWithPassword() {
        return { data: { user: localUser, session: localSession }, error: null };
      },
      async signUp() {
        return { data: { user: localUser, session: localSession }, error: null };
      },
      async resetPasswordForEmail() {
        return { data: {}, error: null };
      },
      async updateUser() {
        return { data: { user: localUser }, error: null };
      },
      async setSession() {
        return { data: { user: localUser, session: localSession }, error: null };
      },
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(objectPath: string, file: Blob | File, options?: { contentType?: string }) {
            try {
              const qs = new URLSearchParams({ bucket, path: objectPath });
              const res = await fetch(`/api/local-storage?${qs}`, {
                method: "POST",
                headers: { "Content-Type": options?.contentType || file.type || "application/octet-stream" },
                body: file,
              });
              if (!res.ok) {
                return { data: null, error: { message: "Upload failed" } };
              }
              return { data: { path: objectPath }, error: null };
            } catch (err) {
              return { data: null, error: { message: err instanceof Error ? err.message : "Upload failed" } };
            }
          },
          async download(objectPath: string) {
            try {
              const qs = new URLSearchParams({ bucket, path: objectPath });
              const res = await fetch(`/api/local-storage?${qs}`);
              if (!res.ok) {
                return { data: null, error: { message: "File not found" } };
              }
              const blob = await res.blob();
              return { data: blob, error: null };
            } catch (err) {
              return { data: null, error: { message: err instanceof Error ? err.message : "Download failed" } };
            }
          },
          async remove() {
            return { data: [], error: null };
          },
        };
      },
    },
    channel(_name: string) {
      const ch = {
        on() { return ch; },
        subscribe() { return ch; },
      };
      return ch;
    },
    removeChannel() {
      return Promise.resolve("ok");
    },
  };
}
