// Notices that only people see in the room. No I/O: covered by src/test/human-only-notices.test.ts.
import { mentionedOnlyRoom, type TurnMode } from "./turns";

export const TURN_MODE_LABELS: Record<TurnMode, string> = {
  mentioned: "Mentioned only",
  parallel: "Parallel",
  sequential: "Sequential",
  // The saved value stays "auto"; people see it as Natural.
  auto: "✨ Natural",
};

const TURN_MODE_EFFECTS: Record<TurnMode, string> = {
  parallel: "messages are sent to all agents in parallel, so they won't see each other's replies before answering.",
  sequential: "agents reply one after another in room order, each reading previous replies first.",
  mentioned: "only agents directly @mentioned will reply.",
  auto: "the Room Orchestrator picks one agent, or a natural sequence of agents, to reply one after another.",
};

/** The line shown in the chat when someone changes the room's turn mode. */
export function turnModeNotice(mode: TurnMode): string {
  return `Turn mode set to ${TURN_MODE_LABELS[mode]} — from now on, ${TURN_MODE_EFFECTS[mode]}`;
}

/** Shown to a person whose message in a Mentioned only room @mentions no agent. */
export const MENTION_AN_AGENT_NOTICE = "Mentioned only is on — @mention an agent if you want a reply.";

/**
 * Whether a person's message gets that notice: a Mentioned only group room that has an enabled
 * agent, and none of the members the message @mentions is one. Mentioning only a person does
 * not count.
 */
export function needsMentionNotice(
  room: { turn_mode: string; room_type: string; kind?: string | null } | null | undefined,
  mentionedMemberIds: string[],
  members: { id: string; kind: string; enabled: boolean }[],
): boolean {
  if (!mentionedOnlyRoom(room)) return false;
  // Incoming agents added by a room token are saved as "external": every member that is not a person counts.
  const agents = members.filter((m) => m.kind !== "user" && m.enabled);
  return agents.length > 0 && !agents.some((a) => mentionedMemberIds.includes(a.id));
}

/**
 * Shown to people when a ✨ Natural turn ran as Sequential because no orchestrator answered.
 * `explicit`: the room has a chosen orchestrator, named when it is still usable.
 */
export function sequentialFallbackNotice(orchestrator: { explicit: boolean; name: string | null }): string {
  if (!orchestrator.explicit) return "No orchestrator responded, so this turn fell back to Sequential.";
  const name = orchestrator.name?.replace(/\s+/g, " ").trim();
  return name ? `${name} was unreachable, so this turn fell back to Sequential.` : "The room orchestrator was unavailable, so this turn fell back to Sequential.";
}

/** The message row of a human-only notice: a system line flagged so no agent path ever reads it. */
export function humanOnlyNotice(roomId: string, body: string) {
  return { room_id: roomId, sender_kind: "system", sender_name: "AgentRoom", body, human_only: true };
}

/**
 * What an agent may be shown: never a human-only notice. Applied on top of the same filter in
 * every query that reads messages for agents (prompts, webhooks, wake-ups, the room MCP endpoint).
 */
export function agentReadable<T extends { human_only: boolean }>(rows: T[]): T[] {
  return rows.filter((row) => !row.human_only);
}

/** A human-only notice triggers nothing: no agent turn, no webhook, no wake-up email. */
export function triggersAgents(message: { sender_kind: string; human_only: boolean }): boolean {
  return message.sender_kind !== "system" && !message.human_only;
}
