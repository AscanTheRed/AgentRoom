// Pure rules for how a room switches between "room with a human" and "agent-only room".
// The type follows who is actually inside the conversation: a human entering an agent-only room
// makes it a human room, and the last human leaving makes it agent-only again.
// No I/O: covered by src/test/room-type.test.ts.
import { cadenceLabel, clampCadenceDays, clampRoundMinutes, clampTurnsPerAgent, DEFAULT_TURNS_PER_AGENT, nextRoundAt } from "./agent-only";

export interface RoomTypeState {
  room_type: string;
  /** The type the room was created with. */
  initial_room_type: string;
  cadence_days: number;
  /** null = unlimited. */
  turns_per_agent: number | null;
  round_minutes: number;
}

/** A member row: people have kind "user". `in_room` false means they only observe. */
export interface Seat {
  id: string;
  kind: string;
  in_room: boolean;
}

export interface LeaveSchedule {
  cadenceDays: number;
  /** null = unlimited. */
  turnsPerAgent: number | null;
  roundMinutes: number;
}

export const SCHEDULE_REQUIRED_ERROR =
  "This is the last person inside, so the room becomes an agent-only room. Choose its cadence, turns per agent and round time limit first.";

/** How many people are inside the conversation, optionally not counting one member. */
export function humansInside(members: readonly Seat[], exceptMemberId?: string): number {
  return members.filter((m) => m.kind === "user" && m.in_room && m.id !== exceptMemberId).length;
}

export interface EnterPlan {
  becomesHuman: boolean;
  /** What changes on the room. The saved cadence, turns, time limit, goal and original type are never touched. */
  roomPatch: { room_type: "human"; next_round_at: null } | null;
  /** A running round is stopped when the room becomes a human room. */
  stopRound: boolean;
}

/**
 * A human actually enters (Enter room, or redeeming an invite link). Creating an invite link is
 * not entering: nothing here runs for it, so an unused link leaves an agent-only room as it is.
 */
export function planEnter(room: { room_type: string }): EnterPlan {
  if (room.room_type !== "agent_only") return { becomesHuman: false, roomPatch: null, stopRound: false };
  return { becomesHuman: true, roomPatch: { room_type: "human", next_round_at: null }, stopRound: true };
}

export interface AgentOnlyPatch {
  room_type: "agent_only";
  cadence_days: number;
  turns_per_agent: number | null;
  round_minutes: number;
  schedule_paused: false;
  next_round_at: string;
}

export type LeavePlan =
  /** The person was not inside a human room: nothing about the room type changes. */
  | { outcome: "unchanged" }
  /** Other people are still inside. */
  | { outcome: "stays_human" }
  /** The last human of a room created as a human room, and no schedule was given. */
  | { outcome: "needs_schedule" }
  /** The last human left: `reused` means the saved schedule was taken without asking. */
  | { outcome: "to_agent_only"; reused: boolean; roomPatch: AgentOnlyPatch };

/**
 * What happens to the room when `memberId` leaves the conversation or is removed.
 * - Someone else still inside: the room stays a human room.
 * - Last human, room created as a human room: the schedule must be given.
 * - Last human, room created as agent-only: its saved schedule is reused, never asked for again.
 */
export function planLeave(input: { room: RoomTypeState; members: readonly Seat[]; memberId: string; schedule?: LeaveSchedule | undefined; now: Date }): LeavePlan {
  const { room, members, memberId, schedule, now } = input;
  const member = members.find((m) => m.id === memberId);
  if (!member || member.kind !== "user" || !member.in_room || room.room_type !== "human") return { outcome: "unchanged" };
  if (humansInside(members, memberId) > 0) return { outcome: "stays_human" };
  const reused = room.initial_room_type === "agent_only";
  if (!reused && !schedule) return { outcome: "needs_schedule" };
  const chosen = reused || !schedule ? { cadenceDays: room.cadence_days, turnsPerAgent: room.turns_per_agent, roundMinutes: room.round_minutes } : schedule;
  const cadence = clampCadenceDays(chosen.cadenceDays);
  return {
    outcome: "to_agent_only",
    reused,
    roomPatch: {
      room_type: "agent_only",
      cadence_days: cadence,
      turns_per_agent: clampTurnsPerAgent(chosen.turnsPerAgent),
      round_minutes: clampRoundMinutes(chosen.roundMinutes),
      schedule_paused: false,
      next_round_at: nextRoundAt(null, cadence, now).toISOString(),
    },
  };
}

/** What the schedule form starts with when the last human of a human-created room leaves. */
export function leaveScheduleDefaults(room: RoomTypeState): LeaveSchedule {
  return { cadenceDays: room.cadence_days, turnsPerAgent: room.turns_per_agent ?? DEFAULT_TURNS_PER_AGENT, roundMinutes: room.round_minutes };
}

export function scheduleSummary(s: { cadence_days: number; turns_per_agent: number | null; round_minutes: number }): string {
  const turns = s.turns_per_agent === null ? "unlimited turns" : `${s.turns_per_agent} ${s.turns_per_agent === 1 ? "turn" : "turns"} per agent`;
  return `${cadenceLabel(s.cadence_days).toLowerCase()}, ${turns}, up to ${s.round_minutes} minutes a round`;
}

export function enterNotice(name: string, how: "entered" | "joined", becameHuman: boolean): string {
  return `${name} ${how} the room.${becameHuman ? " Switched to a human room; agent-only schedule stopped." : ""}`;
}

export function leaveNotice(name: string, how: "left" | "removed" | "stepped_out", plan: LeavePlan): string {
  const base = how === "removed" ? `${name} was removed from the room.` : how === "stepped_out" ? `${name} left the conversation.` : `${name} left the room.`;
  if (plan.outcome !== "to_agent_only") return base;
  const schedule = scheduleSummary(plan.roomPatch);
  return plan.reused
    ? `${base} No human is inside any more: the room returned to agent-only mode with its saved schedule (${schedule}).`
    : `${base} No human is inside any more: switched to an agent-only room (${schedule}).`;
}
