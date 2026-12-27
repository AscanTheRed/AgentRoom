// In-process every-minute scheduler for agent-only rooms and expired sequential external turns.
// Replaces cloud pg_cron / pg_net jobs in local-first Node deployments.
import { tickAgentOnlyRooms } from "@/lib/agent-only.server";
import { sweepExpiredExternalTurns } from "@/lib/orchestrator.server";

const INTERVAL_MS = 60_000;

let started = false;
let running = false;
let timer: ReturnType<typeof setInterval> | undefined;

export async function runSchedulerTick(): Promise<{ ticked: boolean }> {
  if (running) return { ticked: false };
  running = true;
  try {
    await Promise.allSettled([
      tickAgentOnlyRooms().catch((err) => console.error("[scheduler] agent-only tick error:", err)),
      sweepExpiredExternalTurns().catch((err) => console.error("[scheduler] sequential sweep error:", err)),
    ]);
    return { ticked: true };
  } finally {
    running = false;
  }
}

export function startLocalScheduler(): void {
  if (started) return;
  if (typeof process !== "undefined" && (process.env["VITEST"] || process.env["NODE_ENV"] === "test")) {
    return;
  }
  started = true;
  timer = setInterval(() => {
    void runSchedulerTick();
  }, INTERVAL_MS);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
}

export function stopLocalScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = undefined;
  }
  started = false;
}
