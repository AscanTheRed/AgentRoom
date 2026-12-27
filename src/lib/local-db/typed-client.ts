// Lightweight TypeScript types for the local PGlite database client, using the generated Database schema
// without depending on @supabase/supabase-js.
import type { Database } from "@/integrations/supabase/types";

type PublicSchema = Database["public"];
type TablesMap = PublicSchema["Tables"];
type FunctionsMap = PublicSchema["Functions"];

export interface LocalDbError {
  message: string;
  code?: string;
  details?: string;
  hint?: string;
}

export type LocalResult<T> =
  | { data: T; error: null; count?: number | null }
  | { data: null; error: LocalDbError; count?: number | null };

export type LocalMaybeResult<T> =
  | { data: T | null; error: null; count?: number | null }
  | { data: null; error: LocalDbError; count?: number | null };

export interface LocalQuery<Row, Insert, Update, Out = Row[]> extends PromiseLike<LocalResult<Out>> {
  select<TOut = Row & { agents?: any; room_members?: any }>(
    columns?: string,
    options?: { count?: "exact" | "planned" | "estimated"; head?: boolean },
  ): LocalQuery<Row, Insert, Update, TOut[]>;
  insert(values: Insert | Insert[]): LocalQuery<Row, Insert, Update, Row[]>;
  update(values: Update): LocalQuery<Row, Insert, Update, Row[]>;
  upsert(
    values: Insert | Insert[],
    options?: { onConflict?: string; ignoreDuplicates?: boolean },
  ): LocalQuery<Row, Insert, Update, Row[]>;
  delete(): LocalQuery<Row, Insert, Update, Row[]>;
  eq(col: string, val: unknown): this;
  neq(col: string, val: unknown): this;
  gt(col: string, val: unknown): this;
  gte(col: string, val: unknown): this;
  lt(col: string, val: unknown): this;
  lte(col: string, val: unknown): this;
  ilike(col: string, val: unknown): this;
  like(col: string, val: unknown): this;
  is(col: string, val: null | boolean): this;
  in(col: string, val: unknown[]): this;
  not(col: string, op: string, val: unknown): this;
  order(col: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this;
  limit(n: number): this;
  range(from: number, to: number): this;
  single(): PromiseLike<LocalResult<Out extends (infer U)[] ? U : Out>>;
  maybeSingle(): PromiseLike<LocalMaybeResult<Out extends (infer U)[] ? U : Out>>;
}

export interface LocalUser {
  id: string;
  email?: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
  aud: string;
  created_at: string;
}

export interface LocalSession {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: LocalUser;
}

export interface LocalStorageBucket {
  upload(
    path: string,
    data: ArrayBuffer | Uint8Array | Blob | File,
    options?: { contentType?: string; upsert?: boolean },
  ): Promise<LocalResult<{ path: string }>>;
  download(path: string): Promise<LocalResult<Blob>>;
  remove(paths: string[]): Promise<LocalResult<unknown[]>>;
}

export interface TypedLocalClient {
  from<T extends keyof TablesMap>(
    table: T,
  ): LocalQuery<TablesMap[T]["Row"], TablesMap[T]["Insert"], TablesMap[T]["Update"]>;
  rpc<F extends keyof FunctionsMap>(
    fn: F,
    args?: FunctionsMap[F]["Args"],
  ): Promise<LocalResult<FunctionsMap[F]["Returns"]>>;
  rpc(fn: string, args?: Record<string, unknown>): Promise<LocalResult<any>>;
  auth: {
    getUser(): Promise<{ data: { user: LocalUser | null }; error: LocalDbError | null }>;
    getSession(): Promise<{ data: { session: LocalSession | null }; error: LocalDbError | null }>;
    getClaims: (token?: string) => Promise<{ data: { claims: Record<string, unknown> } | null; error: LocalDbError | null }>;
    onAuthStateChange: (cb: (event: string, session: LocalSession | null) => void) => {
      data: { subscription: { unsubscribe(): void } };
    };
    signOut: () => Promise<{ error: LocalDbError | null }>;
    admin: {
      getUserById(id: string): Promise<{ data: { user: LocalUser | null }; error: LocalDbError | null }>;
    };
  };
  storage: {
    from(bucket: string): LocalStorageBucket;
  };
}
