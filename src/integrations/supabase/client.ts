// Local-first browser database client backed by /api/local-db (embedded PGlite).
import { createLocalSupabaseBrowserClient } from "@/lib/local-db/browser-client";
import type { TypedLocalClient } from "@/lib/local-db/typed-client";

export const supabase: TypedLocalClient = createLocalSupabaseBrowserClient() as unknown as TypedLocalClient;
