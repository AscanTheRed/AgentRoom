import { createFileRoute } from "@tanstack/react-router";
import { tickAgentOnlyRooms } from "@/lib/agent-only.server";
import { runInBackground } from "@/lib/background.server";
import { sweepExpiredExternalTurns } from "@/lib/orchestrator.server";

// Manual or external trigger for the agent-only tick. In local-first mode, the in-process
// scheduler in src/lib/local-db/scheduler.server.ts already runs this automatically every minute.
export const Route = createFileRoute("/api/public/jobs/agent-only-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expected = process.env["AGENTROOM_CRON_SECRET"];
        if (expected) {
          const auth = request.headers.get("authorization") ?? "";
          if (auth !== `Bearer ${expected}`) {
            return new Response("Unauthorized", { status: 401 });
          }
        }
        const work = tickAgentOnlyRooms();
        const sweep = sweepExpiredExternalTurns();
        runInBackground("agent-only tick", () => work);
        runInBackground("sequential timeout sweep", () => sweep);
        try {
          const [ticked, swept] = await Promise.all([work, sweep]);
          return Response.json({ ok: true, ...ticked, swept_turns: swept.advanced });
        } catch {
          return Response.json({ ok: false }, { status: 500 });
        }
      },
    },
  },
});
