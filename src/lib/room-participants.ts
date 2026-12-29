// Who is in a group room, as told to every agent. 1:1 rooms get nothing.
export const MAX_LISTED_PARTICIPANTS = 12;

export interface ParticipantMember {
  id?: string;
  display_name: string;
  kind: string;
  enabled?: boolean | null | undefined;
  in_room?: boolean | null | undefined;
  sort_order?: number | null | undefined;
  created_at?: string | null | undefined;
}

export interface Participant {
  name: string;
  /** Stored member kind: "user" (a person), "agent", or "external" (an incoming agent). */
  kind: string;
}

export interface ParticipantContext {
  roomKind: string | null;
  roomType?: string | null | undefined;
  members: readonly ParticipantMember[];
}

function sanitize(raw: string): string {
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>()[\],]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(clean).slice(0, 60).join("").trim();
}

function compareTime(a: ParticipantMember, b: ParticipantMember): number {
  const ac = a.created_at ?? "";
  const bc = b.created_at ?? "";
  return ac < bc ? -1 : ac > bc ? 1 : 0;
}

function compare(a: ParticipantMember, b: ParticipantMember): number {
  const ao = typeof a.sort_order === "number" ? a.sort_order : null;
  const bo = typeof b.sort_order === "number" ? b.sort_order : null;
  if (ao !== bo) {
    if (ao === null) return 1;
    if (bo === null) return -1;
    return ao - bo;
  }
  return compareTime(a, b);
}

function enabledParticipants(
  ctx: ParticipantContext,
): { member: ParticipantMember; name: string }[] {
  const enabled = ctx.members.filter((m) => m.enabled !== false);
  const humans =
    ctx.roomType === "agent_only"
      ? []
      : enabled.filter((m) => m.kind === "user" && m.in_room !== false).sort(compareTime);
  const agents = enabled.filter((m) => m.kind !== "user").sort(compare);
  return [...humans, ...agents].flatMap((m) => {
    const name = typeof m.display_name === "string" ? sanitize(m.display_name) : "";
    return name ? [{ member: m, name }] : [];
  });
}

/** Humans first, then enabled agents in room order, including the recipient. Null outside group rooms. */
export function roomParticipants(
  ctx: ParticipantContext,
): { participants: Participant[]; omitted: number } | null {
  if (ctx.roomKind !== "group") return null;
  const list = enabledParticipants(ctx).map(({ member, name }) => ({ name, kind: member.kind }));
  return {
    participants: list.slice(0, MAX_LISTED_PARTICIPANTS),
    omitted: Math.max(0, list.length - MAX_LISTED_PARTICIPANTS),
  };
}

/** "(Group chat with Red, Yuki, Ani, PUK and Romeo.)", or "" for a 1:1 room. */
export function participantsLine(ctx: ParticipantContext): string {
  const list = roomParticipants(ctx);
  if (!list || list.participants.length === 0) return "";
  return "(Group chat with " + joinedParticipants(list) + ".)";
}

function joinedParticipants(list: { participants: Participant[]; omitted: number }): string {
  const names = list.participants.map((p) => p.name);
  if (list.omitted > 0) {
    names.push(list.omitted + (list.omitted === 1 ? " other" : " others"));
  }
  return names.length === 1
    ? (names[0] ?? "")
    : names.slice(0, -1).join(", ") + " and " + (names[names.length - 1] ?? "");
}

/** Animates/MCP wording. The recipient is excluded, before applying the cap. */
export function remoteParticipantsLine(ctx: ParticipantContext, recipientId: string): string {
  const list = roomParticipants({
    ...ctx,
    members: ctx.members.filter((m) => m.id !== recipientId),
  });
  if (!list || list.participants.length === 0) return "";
  return (
    "(You are in this group chat right now, together with " +
    joinedParticipants(list) +
    ". The messages below are from this group chat. Reply here, in the group.)"
  );
}

/** Full set of other participants, independent of their order and of the display cap. */
export function participantsSignature(ctx: ParticipantContext, recipientId: string): string {
  const entries = enabledParticipants(ctx)
    .filter((p) => p.member.id !== recipientId)
    .map((p) => JSON.stringify([p.member.id ?? "", p.name, p.member.kind]))
    .sort();
  return JSON.stringify(entries);
}

/** The whole composer text is the command; surrounding whitespace is ignored. */
export function isParticipantsCommand(body: string): boolean {
  const text = body.trim();
  return text === "/participants" || text === "/partecipants";
}

/** Additive fields for incoming agents. Empty for a 1:1 room. */
export function participantsPayload(ctx: ParticipantContext): {
  participants?: Participant[];
  participants_others?: number;
} {
  const list = roomParticipants(ctx);
  if (!list || list.participants.length === 0) return {};
  return {
    participants: list.participants,
    ...(list.omitted > 0 ? { participants_others: list.omitted } : {}),
  };
}
