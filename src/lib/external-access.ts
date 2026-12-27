// Pure rules for reusable external agents (one token, many rooms).

export type RoomChoice = { ok: true; roomId: string } | { ok: false; error: string };

/** A per-room token only ever works in its own room; naming another room is refused. */
export function resolveTokenRoom(tokenRoomId: string, requested?: string | null): RoomChoice {
  if (requested && requested !== tokenRoomId) {
    return { ok: false, error: "This token only works in the room it was created for. Leave room_id out, or pass that room's id." };
  }
  return { ok: true, roomId: tokenRoomId };
}

/**
 * A reusable agent token works in every room where the agent is an enabled member.
 * Without room_id it falls back to the agent's only room; with several, room_id is required.
 */
export function resolveAgentRoom(enabledRoomIds: readonly string[], requested?: string | null): RoomChoice {
  if (requested) {
    return enabledRoomIds.includes(requested)
      ? { ok: true, roomId: requested }
      : { ok: false, error: "This agent is not an active member of that room. Call list_rooms to see the rooms it can use." };
  }
  const [only, ...rest] = enabledRoomIds;
  if (only === undefined) return { ok: false, error: "This agent has no active rooms yet. Ask its owner to add it to a room." };
  if (rest.length > 0) return { ok: false, error: "This agent is in several rooms. Pass room_id (call list_rooms to see them)." };
  return { ok: true, roomId: only };
}
