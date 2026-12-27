// Pure timing rules for a turn waiting on the owner's browser (see ./local-turns.server).
// Covered by src/test/local-turns.test.ts.

/** How often the waiting request looks at the parked turn. */
export const LOCAL_POLL_MS = 1_000;
/** No browser of the owner took the turn in this time: the PC is offline, the tab closed, or the owner is on a phone. */
export const LOCAL_CLAIM_WAIT_MS = 25_000;
/** Once a browser took the turn, the local model gets this long to answer. */
export const LOCAL_REPLY_WAIT_MS = 120_000;

export type LocalTurnVerdict = "wait" | "offline" | "slow" | "failed" | "done";

/**
 * What the waiting request does next.
 * - "done" / "failed": the browser reported; a row that vanished (room or agent deleted) is "failed".
 * - "offline": still unclaimed after LOCAL_CLAIM_WAIT_MS (or the caller's shorter limit).
 * - "slow": claimed, but no answer within LOCAL_REPLY_WAIT_MS of the claim (or the caller's limit).
 */
export function localTurnVerdict(
  turn: { status: string; claimedAt: string | null } | null,
  clock: { startedAt: number; now: number; timeoutMs?: number | undefined },
): LocalTurnVerdict {
  if (!turn) return "failed";
  if (turn.status === "done") return "done";
  if (turn.status === "failed") return "failed";
  const elapsed = clock.now - clock.startedAt;
  const overall = clock.timeoutMs ?? Number.POSITIVE_INFINITY;
  if (turn.status === "pending") return elapsed >= Math.min(LOCAL_CLAIM_WAIT_MS, overall) ? "offline" : "wait";
  const claimedAt = turn.claimedAt ? new Date(turn.claimedAt).getTime() : clock.startedAt;
  return clock.now - claimedAt >= LOCAL_REPLY_WAIT_MS || elapsed >= overall ? "slow" : "wait";
}
