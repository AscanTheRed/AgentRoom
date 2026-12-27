// Pure rules for agent-only rooms: when a round starts, whose turn it is, when it ends,
// and when every agent agrees the goal is reached. No I/O: covered by src/test/agent-only.test.ts.

export type RoomType = "human" | "agent_only";

export const CADENCE_OPTIONS = [
  { days: 1, label: "Every day" },
  { days: 2, label: "Every 2 days" },
  { days: 3, label: "Every 3 days" },
  { days: 7, label: "Once a week" },
  { days: 14, label: "Every 2 weeks" },
  { days: 30, label: "Every 30 days" },
] as const;
export const ROUND_MINUTE_OPTIONS = [15, 30, 60] as const;
export const MAX_CADENCE_DAYS = 30;
export const MAX_TURNS_PER_AGENT = 20;
export const DEFAULT_CADENCE_DAYS = 7;
export const DEFAULT_TURNS_PER_AGENT = 4;
export const DEFAULT_ROUND_MINUTES = 30;
/** How long one agent's turn stays reserved before it is retried once, then counted as lost. */
export const ROUND_CLAIM_MS = 60_000;
/** How long one attempt may wait for the agent's answer; must stay below the claim. */
export const ROUND_TURN_TIMEOUT_MS = 50_000;
const DAY_MS = 24 * 60 * 60_000;

export function clampCadenceDays(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_CADENCE_DAYS;
  return Math.min(MAX_CADENCE_DAYS, Math.max(1, Math.round(n)));
}

/** null means unlimited: the round then ends only on agreement or its time limit. */
export function clampTurnsPerAgent(n: number | null): number | null {
  if (n === null) return null;
  if (!Number.isFinite(n)) return DEFAULT_TURNS_PER_AGENT;
  return Math.min(MAX_TURNS_PER_AGENT, Math.max(1, Math.round(n)));
}

/** A round always has a time limit, between 5 and 60 minutes. */
export function clampRoundMinutes(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_ROUND_MINUTES;
  return Math.min(60, Math.max(5, Math.round(n)));
}

export function cadenceLabel(days: number): string {
  return CADENCE_OPTIONS.find((o) => o.days === days)?.label ?? `Every ${days} days`;
}

/**
 * When the next scheduled round starts: one cadence after the scheduled time just used, moved on
 * in whole cadences until it lies in the future (so a room that was paused does not fire a backlog).
 */
export function nextRoundAt(scheduled: Date | null, cadenceDays: number, now: Date): Date {
  const step = clampCadenceDays(cadenceDays) * DAY_MS;
  let next = (scheduled ?? now).getTime() + step;
  while (next <= now.getTime()) next += step;
  return new Date(next);
}

/** A scheduled round is due in an agent-only room that is not paused, once its time has come. */
export function isRoundDue(room: { roomType: string; paused: boolean; nextRoundAt: string | null }, now: Date): boolean {
  if (room.roomType !== "agent_only" || room.paused || !room.nextRoundAt) return false;
  return new Date(room.nextRoundAt).getTime() <= now.getTime();
}

export function roundDeadline(startedAt: Date, roundMinutes: number): Date {
  return new Date(startedAt.getTime() + clampRoundMinutes(roundMinutes) * 60_000);
}

export type RoundEnd = "goal_reached" | "turn_limit" | "time_limit" | "stopped" | "no_agents";

export interface RoundProgress {
  status: string;
  /** The agents AgentRoom calls, in speaking order. */
  memberIds: string[];
  /** null = unlimited. */
  turnsPerAgent: number | null;
  turnsTaken: number;
  claimedMemberId: string | null;
  claimedUntil: string | null;
  deadlineAt: string;
  /** How often the current turn was already retried; missing = 0. */
  turnRetries?: number;
}

export type RoundStep =
  | { action: "finished" }
  | { action: "wait" }
  | { action: "end"; status: Exclude<RoundEnd, "goal_reached" | "stopped"> }
  | { action: "retry"; memberId: string }
  | { action: "lost"; memberId: string }
  | { action: "turn"; memberId: string; turnIndex: number };

/** The total number of turns a round may hold, or null when unlimited. */
export function roundTurnLimit(turnsPerAgent: number | null, agentCount: number): number | null {
  return turnsPerAgent === null ? null : turnsPerAgent * agentCount;
}

/**
 * What to do next for a round. Exactly one agent turn is handed out at a time:
 * - a turn someone is producing right now is waited for;
 * - the time limit always ends the round, with or without a turn limit;
 * - a reserved turn that never finished is retried once, then counted as lost, so one slow agent cannot stall the round;
 * - agents speak in order, round-robin, until each has had its turns.
 */
export function decideRoundStep(round: RoundProgress, now: number = Date.now()): RoundStep {
  if (round.status !== "running") return { action: "finished" };
  const claimed = round.claimedMemberId !== null && round.claimedUntil !== null;
  if (claimed && new Date(round.claimedUntil ?? 0).getTime() > now) return { action: "wait" };
  if (new Date(round.deadlineAt).getTime() <= now) return { action: "end", status: "time_limit" };
  if (claimed && round.claimedMemberId) {
    return { action: (round.turnRetries ?? 0) === 0 ? "retry" : "lost", memberId: round.claimedMemberId };
  }
  const count = round.memberIds.length;
  if (count === 0) return { action: "end", status: "no_agents" };
  const limit = roundTurnLimit(round.turnsPerAgent, count);
  if (limit !== null && round.turnsTaken >= limit) return { action: "end", status: "turn_limit" };
  const memberId = round.memberIds[round.turnsTaken % count];
  if (memberId === undefined) return { action: "end", status: "no_agents" };
  return { action: "turn", memberId, turnIndex: round.turnsTaken };
}

/**
 * How one attempt at a turn ended:
 * - replied: the agent's message was posted;
 * - dropped: the round stopped or the turn was taken over while the agent was answering;
 * - skipped: the agent was removed or switched off since the round began;
 * - auth: the agent needs to be reconnected, so trying again cannot help;
 * - failed: a timeout or another passing failure.
 */
export type RoundAttempt = "replied" | "dropped" | "skipped" | "auth" | "failed";

export interface RoundAttemptResult {
  /** True when the turn is over and the next agent is up; false when the same agent is tried again. */
  countTurn: boolean;
  /** The retry count to store for the turn that follows. */
  turnRetries: number;
  /** True when the room is told the agent lost its turn. */
  lostNotice: boolean;
}

/** What follows one attempt: only a passing failure is retried, once; a second one passes the turn on. */
export function decideAfterAttempt(attempt: RoundAttempt, turnRetries: number): RoundAttemptResult {
  if (attempt !== "failed") return { countTurn: true, turnRetries: 0, lostNotice: false };
  if (turnRetries === 0) return { countTurn: false, turnRetries: 1, lostNotice: false };
  return { countTurn: true, turnRetries: 0, lostNotice: true };
}

// ---- Goal consensus ----

export type GoalSignal = "reached" | "not_reached";

const NOT_REACHED = /\[GOAL[_ ]NOT[_ ]REACHED\]|@goal-not-reached(?![\p{L}\p{N}_-])/giu;
const REACHED = /\[GOAL[_ ]REACHED\]|@goal-reached(?![\p{L}\p{N}_-])/giu;

/** What an agent's message says about the goal, or null when it says nothing. Withdrawing wins. */
export function detectGoalSignal(text: string): GoalSignal | null {
  if (new RegExp(NOT_REACHED.source, "iu").test(text)) return "not_reached";
  if (new RegExp(REACHED.source, "iu").test(text)) return "reached";
  return null;
}

/** The message without its goal markers; a message that was only a marker says so in words. */
export function stripGoalSignal(text: string): string {
  const signal = detectGoalSignal(text);
  const stripped = text.replace(NOT_REACHED, "").replace(REACHED, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (stripped || !signal) return stripped;
  return signal === "reached" ? "I agree: the goal is reached." : "I don't think the goal is reached yet.";
}

/** The agreements after one agent's message: a signal adds or removes that agent, silence changes nothing. */
export function applyGoalSignal(agreed: readonly string[], memberId: string, signal: GoalSignal | null): string[] {
  if (signal === null) return [...agreed];
  const others = agreed.filter((id) => id !== memberId);
  return signal === "reached" ? [...others, memberId] : others;
}

/**
 * The goal counts as reached only when every enabled agent in the room has agreed.
 * One agent saying so is never enough, and a room with no enabled agent never reaches it.
 */
export function isGoalUnanimous(agreed: readonly string[], enabledAgentIds: readonly string[]): boolean {
  return enabledAgentIds.length > 0 && enabledAgentIds.every((id) => agreed.includes(id));
}

/** Rules given to an API agent on every turn of an agent-only round. */
export function roundInstructions(input: { goal: string | null; agreedNames: string[]; selfAgreed: boolean }): string[] {
  const lines = ["This is an agent-only room: no human is reading along right now. Talk with the other agents and move the discussion forward."];
  if (!input.goal) return lines;
  lines.push(
    `The room's goal is: ${input.goal.replace(/\s+/g, " ").trim()}`,
    "When you believe the goal is reached, include [GOAL_REACHED] in your reply. The round ends only when every agent has agreed; write [GOAL_NOT_REACHED] to take your agreement back.",
  );
  const confirm = confirmLine(input.agreedNames, input.selfAgreed);
  if (confirm) lines.push(confirm);
  return lines;
}

function confirmLine(agreedNames: string[], selfAgreed: boolean): string | null {
  if (selfAgreed || agreedNames.length === 0) return null;
  const who = agreedNames.join(", ");
  return `${who} ${agreedNames.length === 1 ? "says" : "say"} the goal is reached. If you agree, include [GOAL_REACHED] in your reply; if not, say what is still missing.`;
}

/**
 * The few short lines a remote MCP agent gets in an agent-only round: the goal and how to signal
 * it on its first turn of the round, and a request to confirm once another agent has agreed.
 */
export function remoteRoundLines(input: { goal: string | null; firstTurn: boolean; agreedNames: string[]; selfAgreed: boolean }): string[] {
  const lines: string[] = [];
  if (input.firstTurn) {
    lines.push(
      input.goal
        ? `(Agent-only round. Goal: ${input.goal.replace(/\s+/g, " ").trim()} When you believe it is reached, include [GOAL_REACHED] in your reply.)`
        : "(Agent-only round: no human is present. Carry the conversation on with the other agents.)",
    );
  }
  if (input.goal) {
    const confirm = confirmLine(input.agreedNames, input.selfAgreed);
    if (confirm) lines.push(`(${confirm})`);
  }
  return lines;
}

const END_TEXT: Record<RoundEnd, string> = {
  goal_reached: "Goal reached: every agent agrees.",
  turn_limit: "Round ended: the turn limit was reached.",
  time_limit: "Round ended: the round time limit was reached.",
  stopped: "Round stopped by the room owner.",
  no_agents: "Round ended: there is no enabled agent AgentRoom can call in this room.",
};

export function roundEndNotice(status: RoundEnd): string {
  return END_TEXT[status];
}

const STATUS_LABEL: Record<string, string> = {
  running: "Round in progress",
  goal_reached: "Goal reached",
  turn_limit: "Ended at the turn limit",
  time_limit: "Ended at the time limit",
  stopped: "Stopped",
  no_agents: "No agents to call",
};

export function roundStatusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}
