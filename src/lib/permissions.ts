// Who may do what in a room. The room owner is whoever created it (rooms.created_by).
// The same rules are enforced in server functions and in the database's access policies.

export const OWNER_ONLY_HINT = "Only the room owner can change this";

export function isRoomOwner(room: { created_by: string }, userId: string): boolean {
  return room.created_by === userId;
}

/** Members edit and delete their own Blackboard notes; the owner may edit or delete any note. */
export function canEditNote(note: { author_user_id: string | null }, userId: string, isOwner: boolean): boolean {
  return isOwner || (note.author_user_id !== null && note.author_user_id === userId);
}

/**
 * The owner removes anyone else; members can only leave. The owner can leave the conversation
 * (keeping the room) only while inside it; an owner who is observing has nothing to leave.
 */
export function canRemoveMember(target: { user_id: string | null; in_room?: boolean }, userId: string, isOwner: boolean): boolean {
  if (target.user_id === userId) return !isOwner || target.in_room === true;
  return isOwner;
}

/** Only the room owner, or the person who brought an agent into the room, may switch it on or off. */
export function canToggleAgent(target: { added_by: string | null }, userId: string, isOwner: boolean): boolean {
  return isOwner || (target.added_by !== null && target.added_by === userId);
}

/**
 * An agent may update an existing Blackboard note only when it wrote that note itself. A note by
 * anyone else, human or agent, is never overwritten, whoever brought the agent into the room.
 */
export function canAgentOverwriteNote(note: { author_member_id: string | null }, agent: { memberId: string }): boolean {
  return note.author_member_id !== null && note.author_member_id === agent.memberId;
}

/**
 * Where an agent's sign-in may return to: only this app's own address, as the server sees it.
 * `allowedHosts` come from the request itself, never from the caller's input.
 */
export function oauthCallbackUrl(origin: string, allowedHosts: readonly string[]): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new Error("Sign-in must start from this app.");
  }
  const allowed = allowedHosts.map((h) => h.toLowerCase());
  if (!allowed.includes(url.host.toLowerCase())) throw new Error("Sign-in must start from this app.");
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !local) throw new Error("Sign-in must start from a secure page.");
  return `${url.origin}/api/public/mcp-oauth-callback`;
}
