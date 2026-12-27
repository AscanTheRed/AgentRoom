// Local-first server database client backed by embedded PGlite.
import { createLocalSupabaseServerClient } from "@/lib/local-db/pg-supabase-adapter.server";
import type { TypedLocalClient } from "@/lib/local-db/typed-client";

export const supabaseAdmin: TypedLocalClient = createLocalSupabaseServerClient() as unknown as TypedLocalClient;

export function createSupabaseClient(_accessToken?: string): TypedLocalClient {
  return createLocalSupabaseServerClient() as unknown as TypedLocalClient;
}
