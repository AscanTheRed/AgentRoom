import { createFileRoute } from "@tanstack/react-router";
import { executeLocalDbRequest, type LocalDbRequest } from "@/lib/local-db/pg-supabase-adapter.server";
import { getLocalDb } from "@/lib/local-db/pglite.server";
import { resolveRequestUserId } from "@/lib/local-db/session.server";

export const Route = createFileRoute("/api/local-db")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = (await request.json()) as LocalDbRequest | { kind: "whoami" };
          if (body && body.kind === "whoami") {
            const userId = await resolveRequestUserId(request);
            const db = await getLocalDb();
            const [row, setting] = await Promise.all([
              db.query<{ display_name: string }>("SELECT display_name FROM public.profiles WHERE id = $1::uuid", [userId]),
              db.query<{ value: string }>("SELECT value FROM public.app_settings WHERE key = 'owner_name_set'"),
            ]);
            const { LOCAL_USER_ID } = await import("@/lib/local-db/constants");
            const needsInitialName = userId === LOCAL_USER_ID && setting.rows[0]?.value !== "true";
            return new Response(
              JSON.stringify({
                data: { id: userId, displayName: row.rows[0]?.display_name ?? "", needsInitialName },
                error: null,
              }),
              { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } },
            );
          }
          const result = await executeLocalDbRequest(body as LocalDbRequest);
          return new Response(JSON.stringify(result), {
            status: 200,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          });
        } catch (err) {
          return new Response(
            JSON.stringify({ data: null, error: { message: err instanceof Error ? err.message : "Invalid request" } }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          );
        }
      },
    },
  },
});
