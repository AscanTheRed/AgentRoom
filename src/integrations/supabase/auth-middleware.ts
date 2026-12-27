// Local-first request identity middleware: identifies invited guests via cookie or defaults to the local owner.
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createLocalSupabaseServerClient } from "@/lib/local-db/pg-supabase-adapter.server";
import { resolveRequestUserId } from "@/lib/local-db/session.server";

export const requireSupabaseAuth = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    let request: Request | undefined;
    try {
      request = getRequest();
    } catch {
      request = undefined;
    }
    const userId = await resolveRequestUserId(request);
    return next({
      context: {
        supabase: createLocalSupabaseServerClient() as any,
        userId,
        claims: { sub: userId, email: "", role: "authenticated" },
      },
    });
  },
);
