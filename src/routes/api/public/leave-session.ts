import { createFileRoute } from "@tanstack/react-router";
import { GUEST_COOKIE_NAME } from "@/lib/local-db/constants";

// Ends an invited person's browser session. Profiles, rooms, and agents stay saved.
export const Route = createFileRoute("/api/public/leave-session")({
  server: {
    handlers: {
      POST: async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Set-Cookie": `${GUEST_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
          },
        }),
    },
  },
});
