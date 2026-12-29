// Who may see an image description. One shared rule for every agent-facing path.
// NULL audience: every agent sees the description (as before). A non-empty list: only those
// room members see it; everyone else gets the human's text plus a neutral line.

function mentionsEveryone(body: string): boolean {
  return /(^|[\s(])@everyone\b/i.test(body);
}

export interface AudienceMember {
  id: string;
  display_name: string;
  kind: string;
}

export interface AudienceMessage {
  sender_kind?: string | null | undefined;
  sender_name: string;
  body: string;
  image_description?: string | null | undefined;
  image_audience_member_ids?: string[] | null | undefined;
  mention_member_ids?: string[] | null | undefined;
}

/** Marks an audience that could not be determined: nobody sees the description. */
const NOBODY = "__nobody__";

function isAgent(member: AudienceMember | undefined): boolean {
  return member !== undefined && member.kind !== "user";
}

/**
 * The audience to save with a new human image message. Null when everyone may see it:
 * no image, 1:1 rooms, @everyone, or no @mentioned agent.
 */
export function imageAudienceAtSave(input: {
  hasImage: boolean;
  roomKind: string | null | undefined;
  body: string;
  mentionedIds: readonly string[];
  members: readonly AudienceMember[];
}): string[] | null {
  if (!input.hasImage || input.roomKind === "direct" || mentionsEveryone(input.body)) return null;
  const byId = new Map(input.members.map((m) => [m.id, m]));
  const agents = [...new Set(input.mentionedIds)].filter((id) => isAgent(byId.get(id)));
  return agents.length > 0 ? agents : null;
}

/**
 * The saved audience of a message, or null when everyone may see the description.
 * Pre-existing rows without a saved audience fall back to their saved mentions when the room
 * is a group room and the text has no @everyone. When the audience column was not loaded at
 * all, the description is hidden (fail closed).
 */
export function restrictedAudience(
  message: AudienceMessage,
  ctx: { roomKind?: string | null | undefined; members: readonly AudienceMember[] },
): string[] | null {
  if (!message.image_description?.trim()) return null;
  if (
    message.sender_kind !== undefined &&
    message.sender_kind !== null &&
    message.sender_kind !== "user"
  )
    return null;
  if (!("image_audience_member_ids" in message)) return [NOBODY];
  const saved = message.image_audience_member_ids;
  if (Array.isArray(saved)) return saved.length > 0 ? saved : null;
  // Legacy row (NULL): derive from saved mentions when sensible.
  const mentions = message.mention_member_ids;
  if (!Array.isArray(mentions) || mentions.length === 0) return null;
  if (ctx.roomKind === "direct" || mentionsEveryone(message.body)) return null;
  const byId = new Map(ctx.members.map((m) => [m.id, m]));
  const agents = mentions.filter((id) => {
    const member = byId.get(id);
    return member === undefined || member.kind !== "user";
  });
  return agents.length > 0 ? agents : null;
}

export function canSeeImageDescription(
  message: AudienceMessage,
  viewerMemberId: string | null | undefined,
  ctx: { roomKind?: string | null | undefined; members: readonly AudienceMember[] },
): boolean {
  const audience = restrictedAudience(message, ctx);
  if (audience === null) return true;
  return Boolean(viewerMemberId) && audience.includes(viewerMemberId as string);
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Names of the audience, in saved order; removed members are named "another agent". */
export function audienceNames(
  audience: readonly string[],
  members: readonly AudienceMember[],
): string[] {
  const byId = new Map(members.map((m) => [m.id, m.display_name]));
  const names = audience
    .filter((id) => id !== NOBODY)
    .map((id) => byId.get(id)?.trim() || "another agent");
  return [...new Set(names)];
}

/** "(Red showed an image to Yuki and Ani.)" */
export function hiddenImageLine(
  senderName: string,
  audience: readonly string[],
  members: readonly AudienceMember[],
): string {
  const names = audienceNames(audience, members);
  const who = names.length > 0 ? joinNames(names) : "selected agents";
  return `(${senderName.replace(/\s+/g, " ").trim()} showed an image to ${who}.)`;
}

/**
 * The message as one agent may see it. Viewers outside the audience get the human's own text
 * plus the neutral line, and no description. A null viewer (summaries, the orchestrator) never
 * sees a restricted description.
 */
export function messageForAgent<T extends AudienceMessage>(
  message: T,
  viewerMemberId: string | null | undefined,
  ctx: { roomKind?: string | null | undefined; members: readonly AudienceMember[] },
): T {
  const audience = restrictedAudience(message, ctx);
  if (audience === null) return message;
  if (viewerMemberId && audience.includes(viewerMemberId)) return message;
  const line = hiddenImageLine(message.sender_name, audience, ctx.members);
  const body = message.body.trim() ? `${message.body}\n${line}` : line;
  return {
    ...message,
    body,
    image_description: null,
    ...("image_recognized_member_ids" in message ? { image_recognized_member_ids: null } : {}),
  };
}

export function messagesForAgent<T extends AudienceMessage>(
  messages: readonly T[],
  viewerMemberId: string | null | undefined,
  ctx: { roomKind?: string | null | undefined; members: readonly AudienceMember[] },
): T[] {
  return messages.map((m) => messageForAgent(m, viewerMemberId, ctx));
}

/** Hint for people in the chat, e.g. "Only Yuki can see this". Null when not restricted. */
export function imageAudienceHint(
  message: AudienceMessage,
  ctx: { roomKind?: string | null | undefined; members: readonly AudienceMember[] },
): string | null {
  const audience = restrictedAudience(
    { ...message, image_description: message.image_description ?? "image" },
    ctx,
  );
  if (audience === null) return null;
  const names = audienceNames(audience, ctx.members);
  return `Only ${names.length > 0 ? joinNames(names) : "selected agents"} can see this`;
}
