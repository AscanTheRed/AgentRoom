import { AUTO_NEEDS_API_AGENT, AUTO_ORCHESTRATOR_INVALID, autoModeAvailable, canBeAutoOrchestrator, normalizeSpontaneousReactions, ORCHESTRATOR_CONNECTORS } from "./auto-mode";
import { normalizeRoomIcon } from "./avatars";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { clampCadenceDays, clampRoundMinutes, clampTurnsPerAgent, nextRoundAt } from "./agent-only";
import { randomToken } from "./crypto.server";
import { inviteRejection, inviteStatus } from "./invites";
import { OWNER_ONLY_HINT, canToggleAgent, isRoomOwner } from "./permissions";
import { enterNotice, leaveNotice, planEnter, planLeave, SCHEDULE_REQUIRED_ERROR, type LeaveSchedule } from "./room-type";
import { switchToAgentOnly, switchToHuman } from "./room-type.server";
import { humanOnlyNotice, MENTION_AN_AGENT_NOTICE, needsMentionNotice, turnModeNotice } from "./notices";
import { byRoomOrder, clampAutoTurns, drawParallelSchedule, everyoneMentionIds, extractMentions, mentionedOnlyRoom, newRoomMaxRounds, newRoomTurnMode, planAgentOrder, type TurnMode } from "./turns";
import { dispatchRoomWebhooks } from "./webhooks.server";
import { imageAudienceAtSave } from "./image-audience";
import { isParticipantsCommand } from "./room-participants";
import { cleanVisionDescription } from "./vision";
import { parseRecognition } from "./recognition";
import { loadRecognitionCandidates } from "./recognition.server";
import { deleteRoomChatImages, saveChatImage } from "./vision.server";

export async function requireMember(roomId: string, userId: string) {
  const { data } = await supabaseAdmin
    .from("room_members")
    .select("id, display_name, in_room")
    .eq("room_id", roomId)
    .eq("user_id", userId)
    .eq("kind", "user")
    .maybeSingle();
  if (!data) throw new Error("You are not a member of this room.");
  return data;
}

/** The room owner is whoever created the room, and must still be a member of it. */
export async function requireRoomOwner(roomId: string, userId: string) {
  const member = await requireMember(roomId, userId);
  const { data: room } = await supabaseAdmin.from("rooms").select("created_by").eq("id", roomId).maybeSingle();
  if (!room || room.created_by !== userId) throw new Error(`${OWNER_ONLY_HINT}.`);
  return member;
}

async function displayName(userId: string): Promise<string> {
  const { data } = await supabaseAdmin.from("profiles").select("display_name").eq("id", userId).maybeSingle();
  return data?.display_name ?? "Member";
}

async function ownedAgents(userId: string, agentIds: string[]) {
  if (agentIds.length === 0) return [];
  const { data } = await supabaseAdmin.from("agents").select("id, name, role").eq("owner_id", userId).in("id", agentIds);
  return data ?? [];
}

/** Whether this person has saved an API or Local LLM agent: the Room Orchestrator of their Auto rooms can use it. */
async function hasSavedApiAgent(userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin.from("agents").select("id").eq("owner_id", userId).in("connector", ORCHESTRATOR_CONNECTORS);
  return (data ?? []).length > 0;
}

/** Auto needs a model for the Room Orchestrator: an enabled API agent in the room, or one saved by its owner. */
async function roomCanUseAuto(roomId: string): Promise<boolean> {
  const [{ data: room }, { data: seats }] = await Promise.all([
    supabaseAdmin.from("rooms").select("created_by").eq("id", roomId).maybeSingle(),
    supabaseAdmin.from("room_members").select("agent_id").eq("room_id", roomId).eq("kind", "agent").eq("enabled", true),
  ]);
  if (!room) return false;
  const agentIds = (seats ?? []).flatMap((s) => (s.agent_id ? [s.agent_id] : []));
  const { data: inRoom } = agentIds.length === 0 ? { data: [] } : await supabaseAdmin.from("agents").select("id").in("id", agentIds).in("connector", ORCHESTRATOR_CONNECTORS);
  return autoModeAvailable((inRoom ?? []).length > 0, await hasSavedApiAgent(room.created_by));
}

/** The chosen Auto orchestrator must be an API agent of the room's owner, or an API agent sitting in the room. */
async function assertAutoOrchestrator(roomId: string, agentId: string): Promise<void> {
  const [{ data: room }, { data: agent }, { data: seats }] = await Promise.all([
    supabaseAdmin.from("rooms").select("created_by").eq("id", roomId).maybeSingle(),
    supabaseAdmin.from("agents").select("id, owner_id, connector, model").eq("id", agentId).maybeSingle(),
    supabaseAdmin.from("room_members").select("agent_id").eq("room_id", roomId).eq("kind", "agent").eq("agent_id", agentId),
  ]);
  const seated = (seats ?? []).flatMap((s) => (s.agent_id ? [s.agent_id] : []));
  if (!room || !canBeAutoOrchestrator(agent, room.created_by, seated)) throw new Error(AUTO_ORCHESTRATOR_INVALID);
}

export interface AgentOnlySetup {
  cadenceDays: number;
  /** null = unlimited. */
  turnsPerAgent: number | null;
  roundMinutes: number;
}

/**
 * `agentOnly` makes an agent-only room, whose first scheduled round starts one cadence from now.
 * Its owner is a member (sees and manages it) but is not inside the conversation.
 */
export async function createRoom(userId: string, input: { name: string; kind: "direct" | "group"; agentIds: string[]; agentOnly?: AgentOnlySetup | undefined; icon?: string | undefined }) {
  const agents = await ownedAgents(userId, input.agentIds);
  const icon = normalizeRoomIcon(input.icon, userId);
  const schedule = input.agentOnly
    ? {
        room_type: "agent_only",
        initial_room_type: "agent_only",
        cadence_days: clampCadenceDays(input.agentOnly.cadenceDays),
        turns_per_agent: clampTurnsPerAgent(input.agentOnly.turnsPerAgent),
        round_minutes: clampRoundMinutes(input.agentOnly.roundMinutes),
        next_round_at: nextRoundAt(null, input.agentOnly.cadenceDays, new Date()).toISOString(),
      }
    : {};
  const kind = input.agentOnly ? "group" : input.kind;
  // The agents added here are the creator's own, so a saved API agent covers "an API agent in the room" too (same rule as roomCanUseAuto).
  const turnMode = newRoomTurnMode(kind, Boolean(input.agentOnly), await hasSavedApiAgent(userId));
  const { data: room, error } = await supabaseAdmin
    .from("rooms")
    .insert({ name: input.name, kind, created_by: userId, turn_mode: turnMode, ...newRoomMaxRounds(turnMode), icon_url: icon, ...schedule })
    .select("id")
    .single();
  if (error || !room) throw new Error("Could not create the room.");
  // Rows inserted together must name the same columns: a column one row leaves out is sent as NULL, not its default.
  const { error: memberError } = await supabaseAdmin.from("room_members").insert([
    { room_id: room.id, kind: "user", user_id: userId, display_name: await displayName(userId), added_by: userId, in_room: !input.agentOnly, sort_order: null },
    // Rows added together share one timestamp, so the room order is written down here.
    ...agents.map((a, position) => ({ room_id: room.id, kind: "agent", agent_id: a.id, display_name: a.name, role: a.role, added_by: userId, in_room: true, sort_order: position })),
  ]);
  if (memberError) {
    await supabaseAdmin.from("rooms").delete().eq("id", room.id);
    throw new Error("Could not create the room.");
  }
  return { roomId: room.id };
}

export async function createInvite(userId: string, roomId: string) {
  await requireRoomOwner(roomId, userId);
  const token = randomToken(24);
  const { error } = await supabaseAdmin.from("room_invites").insert({ room_id: roomId, token, created_by: userId });
  if (error) throw new Error("Could not create an invite link.");
  return { token };
}

/** One atomic delete cascades to room data, never to the saved agents. */
export async function deleteRoom(userId: string, roomId: string, confirmed: boolean) {
  if (confirmed !== true) throw new Error("Confirm that you want to permanently delete this room.");
  await requireRoomOwner(roomId, userId);
  const { data, error } = await supabaseAdmin
    .from("rooms")
    .delete()
    .eq("id", roomId)
    .eq("created_by", userId)
    .select("id")
    .maybeSingle();
  if (error || !data) throw new Error("Could not delete the room. Please try again.");
  deleteRoomChatImages(roomId);
  return { ok: true };
}

export async function revokeInvite(userId: string, inviteId: string) {
  const { data: invite } = await supabaseAdmin.from("room_invites").select("id, room_id").eq("id", inviteId).maybeSingle();
  if (!invite) throw new Error("Invite not found.");
  await requireRoomOwner(invite.room_id, userId);
  await supabaseAdmin.from("room_invites").update({ revoked_at: new Date().toISOString() }).eq("id", inviteId);
  return { ok: true };
}

/**
 * Joins a room through an invite link. A link lets exactly one person in: it is marked used in the
 * same statement that checks it is still unused, unrevoked and unexpired, so two people can never
 * redeem it at once. Someone who is already a member is sent to the room and the link stays unused.
 * The newcomer is inside the conversation, so an agent-only room becomes a human room; a link
 * nobody has used changes nothing.
 */
export async function acceptInvite(userId: string, token: string) {
  const { data: invite } = await supabaseAdmin
    .from("room_invites")
    .select("id, room_id, expires_at, revoked_at, used_at")
    .eq("token", token)
    .maybeSingle();
  if (!invite) throw new Error("This invite link is not valid.");
  const { data: existing } = await supabaseAdmin.from("room_members").select("id").eq("room_id", invite.room_id).eq("user_id", userId).maybeSingle();
  if (existing) return { roomId: invite.room_id, alreadyMember: true };
  const rejection = inviteRejection(inviteStatus(invite));
  if (rejection) throw new Error(rejection);
  const now = new Date().toISOString();
  const { data: claimed } = await supabaseAdmin
    .from("room_invites")
    .update({ used_at: now, used_by: userId })
    .eq("id", invite.id)
    .is("used_at", null)
    .is("revoked_at", null)
    .gt("expires_at", now)
    .select("id");
  if (!claimed || claimed.length === 0) throw new Error(inviteRejection("used") ?? "This invite link has already been used.");
  const name = await displayName(userId);
  const { error } = await supabaseAdmin
    .from("room_members")
    .insert({ room_id: invite.room_id, kind: "user", user_id: userId, display_name: name, added_by: userId });
  if (error) {
    // Joining failed: hand the link back, but only if this person is still the one holding it.
    await supabaseAdmin.from("room_invites").update({ used_at: null, used_by: null }).eq("id", invite.id).eq("used_by", userId);
    throw new Error("Could not join the room.");
  }
  const becameHuman = await enterConversation(invite.room_id);
  await supabaseAdmin.from("messages").insert({ room_id: invite.room_id, sender_kind: "system", sender_name: "AgentRoom", body: enterNotice(name, "joined", becameHuman) });
  return { roomId: invite.room_id, alreadyMember: false };
}

/** A human is now inside: an agent-only room becomes a human room. Returns whether it switched. */
async function enterConversation(roomId: string): Promise<boolean> {
  const { data: room } = await supabaseAdmin.from("rooms").select("room_type").eq("id", roomId).maybeSingle();
  return room ? switchToHuman(roomId, planEnter(room)) : false;
}

/**
 * "Enter room": a member who was only observing (such as the owner of an agent-only room) steps
 * into the conversation. An agent-only room becomes a human room and its schedule stops.
 */
export async function enterRoom(userId: string, roomId: string) {
  const me = await requireMember(roomId, userId);
  if (me.in_room) return { becameHuman: false };
  const { error } = await supabaseAdmin.from("room_members").update({ in_room: true }).eq("id", me.id);
  if (error) throw new Error("Could not enter the room.");
  const becameHuman = await enterConversation(roomId);
  await supabaseAdmin.from("messages").insert({ room_id: roomId, sender_kind: "system", sender_name: "AgentRoom", body: enterNotice(me.display_name, "entered", becameHuman) });
  return { becameHuman };
}

/** Any human member may push the Blackboard: each enabled agent is given all of it once, on its next turn. */
export async function pushBlackboard(userId: string, roomId: string) {
  const me = await requireMember(roomId, userId);
  const pushedAt = new Date().toISOString();
  const { error } = await supabaseAdmin.from("rooms").update({ blackboard_pushed_at: pushedAt, blackboard_pushed_by_name: me.display_name }).eq("id", roomId);
  if (error) throw new Error("The Blackboard could not be pushed.");
  return { pushedAt, pushedBy: me.display_name };
}

export async function addAgentToRoom(userId: string, roomId: string, agentId: string) {
  await requireMember(roomId, userId);
  const [agent] = await ownedAgents(userId, [agentId]);
  if (!agent) throw new Error("You can only add your own agents.");
  const { error } = await supabaseAdmin
    .from("room_members")
    .insert({ room_id: roomId, kind: "agent", agent_id: agent.id, display_name: agent.name, role: agent.role, added_by: userId });
  if (error) throw new Error(error.code === "23505" ? "That agent is already in this room." : "Could not add the agent.");
  await supabaseAdmin.from("messages").insert({ room_id: roomId, sender_kind: "system", sender_name: "AgentRoom", body: `${agent.name} was added to the room.` });
  return { ok: true };
}

/** Saves the order of a room's agents (the sidebar drag and drop). Any member of the room may. */
export async function reorderRoomAgents(userId: string, roomId: string, memberIds: string[]) {
  await requireMember(roomId, userId);
  const { data: seats } = await supabaseAdmin.from("room_members").select("id, sort_order, created_at").eq("room_id", roomId).neq("kind", "user");
  const order = planAgentOrder(byRoomOrder(seats ?? []).map((s) => s.id), memberIds);
  if (!order) throw new Error("That order does not match the agents in this room.");
  const results = await Promise.all(
    order.map((id, position) => supabaseAdmin.from("room_members").update({ sort_order: position }).eq("id", id).eq("room_id", roomId).neq("kind", "user")),
  );
  if (results.some((r) => r.error)) throw new Error("Could not save the agent order.");
  return { ok: true };
}

export async function setMemberEnabled(userId: string, memberId: string, enabled: boolean) {
  const { data: member } = await supabaseAdmin.from("room_members").select("id, room_id, kind, added_by").eq("id", memberId).maybeSingle();
  if (!member || member.kind === "user") throw new Error("Member not found.");
  await requireMember(member.room_id, userId);
  const { data: room } = await supabaseAdmin.from("rooms").select("created_by").eq("id", member.room_id).maybeSingle();
  if (!room || !canToggleAgent(member, userId, isRoomOwner(room, userId))) {
    throw new Error("Only the room owner or the person who added this agent can switch it on or off.");
  }
  await supabaseAdmin.from("room_members").update({ enabled }).eq("id", memberId);
  return { ok: true };
}

/**
 * Removes a member, or lets someone leave. An invited person who leaves (or is removed) loses
 * their seat; the owner leaving only steps out of the conversation and keeps the room.
 * When the last human inside goes, the room becomes agent-only: a room created as a human room
 * needs `schedule`; a room created as agent-only reuses its saved schedule.
 */
export async function removeMember(userId: string, memberId: string, schedule?: LeaveSchedule | undefined) {
  const { data: member } = await supabaseAdmin
    .from("room_members")
    .select("id, room_id, kind, user_id, added_by, display_name, in_room")
    .eq("id", memberId)
    .maybeSingle();
  if (!member) throw new Error("Member not found.");
  const isSelf = member.user_id === userId;
  if (isSelf) await requireMember(member.room_id, userId);
  else await requireRoomOwner(member.room_id, userId);
  const [{ data: room }, { data: people }] = await Promise.all([
    supabaseAdmin.from("rooms").select("created_by, room_type, initial_room_type, cadence_days, turns_per_agent, round_minutes").eq("id", member.room_id).maybeSingle(),
    supabaseAdmin.from("room_members").select("id, kind, in_room").eq("room_id", member.room_id).eq("kind", "user"),
  ]);
  if (!room) throw new Error("Room not found.");
  // The owner keeps their seat: leaving only takes them out of the conversation.
  const steppingOut = isSelf && room.created_by === userId;
  if (steppingOut && !member.in_room) throw new Error("You are not inside this room's conversation.");
  const plan = planLeave({ room, members: people ?? [], memberId, schedule, now: new Date() });
  if (plan.outcome === "needs_schedule") throw new Error(SCHEDULE_REQUIRED_ERROR);
  const { error } = steppingOut
    ? await supabaseAdmin.from("room_members").update({ in_room: false }).eq("id", memberId)
    : await supabaseAdmin.from("room_members").delete().eq("id", memberId);
  if (error) throw new Error(isSelf ? "Could not leave the room." : "Could not remove the member.");
  const becameAgentOnly = plan.outcome === "to_agent_only" ? await switchToAgentOnly(member.room_id, plan.roomPatch) : false;
  await supabaseAdmin.from("messages").insert({
    room_id: member.room_id,
    sender_kind: "system",
    sender_name: "AgentRoom",
    body: leaveNotice(member.display_name, steppingOut ? "stepped_out" : isSelf ? "left" : "removed", becameAgentOnly ? plan : { outcome: "unchanged" }),
  });
  // `left`: the caller no longer has access to the room.
  return { left: isSelf && !steppingOut, becameAgentOnly };
}

export async function sendMessage(
  userId: string,
  roomId: string,
  body: string,
  image?: { dataUrl: string; description: string; recognizedMemberIds?: string[] | undefined } | undefined,
) {
  const me = await requireMember(roomId, userId);
  const { data: room } = await supabaseAdmin.from("rooms").select("room_type, turn_mode, kind").eq("id", roomId).maybeSingle();
  if (room?.room_type === "agent_only") throw new Error("This is an agent-only room: its agents talk among themselves. Use the Blackboard to steer them, or press Enter room to join the conversation.");
  if (!me.in_room) throw new Error("You are observing this room. Press Enter room to write in it.");
  const { data: members } = await supabaseAdmin.from("room_members").select("id, display_name, kind, enabled").eq("room_id", roomId);
  const others = (members ?? []).filter((m) => m.id !== me.id);
  // Mentioned only group rooms: @everyone counts as a mention of every enabled agent. In every
  // other mode it is plain text here (a Natural room reads it from the text when it decides).
  // Sequential and Parallel group rooms read the saved @mentions when the replies are planned:
  // a person's @mention of enabled agents makes only those agents answer that message.
  const trimmedBody = body.trim();
  if (!image && isParticipantsCommand(trimmedBody)) throw new Error("Use the participants command on its own; it is not a chat message.");
  if (!trimmedBody && !image) throw new Error("Write a message or attach an image.");
  let imageFields: { image_path?: string; image_mime?: string; image_description?: string; image_audience_member_ids?: string[] | null; image_recognized_member_ids?: string[] | null } = {};
  if (image) {
    const candidates = await loadRecognitionCandidates(roomId);
    // The describing step already resolved recognition. If it sent its result (even an empty
    // list), only strip leftover markers here: do not infer names again from the description.
    const parsed = parseRecognition(image.description, candidates, {
      fallback: image.recognizedMemberIds === undefined,
    });
    const description = cleanVisionDescription(parsed.text);
    if (!description) throw new Error("Could not describe the image. Please try again.");
    const allowed = new Set(candidates.map((c) => c.memberId));
    const recognized = [...new Set([...(image.recognizedMemberIds ?? []), ...parsed.recognizedMemberIds])].filter((id) => allowed.has(id));
    const saved = saveChatImage(roomId, image.dataUrl);
    imageFields = {
      image_path: saved.imagePath,
      image_mime: saved.imageMime,
      image_description: description,
      image_recognized_member_ids: recognized.length > 0 ? recognized : null,
    };
  }
  // Mentions and @everyone are computed ONLY from the human's own text, never from image_description.
  const everyoneIds = mentionedOnlyRoom(room) ? everyoneMentionIds(trimmedBody, others, me.id) : [];
  const mentionedIds = [...new Set([...extractMentions(trimmedBody, others), ...everyoneIds])];
  if (image) {
    // Only real @mentions of agents in the human's own text restrict an image; @everyone and 1:1 rooms do not.
    imageFields.image_audience_member_ids = imageAudienceAtSave({
      hasImage: true,
      roomKind: room?.kind,
      body: trimmedBody,
      mentionedIds: extractMentions(trimmedBody, others),
      members: others,
    });
  }
  const { data, error } = await supabaseAdmin
    .from("messages")
    .insert({
      room_id: roomId,
      sender_kind: "user",
      sender_member_id: me.id,
      sender_name: me.display_name,
      body: trimmedBody,
      ...imageFields,
      mention_member_ids: mentionedIds,
      // Parallel rooms: the random release schedule is drawn here, once, and saved with the
      // message, so webhooks, listening agents and the run all follow the same one.
      release_delays_ms: room ? drawParallelSchedule(room, { senderKind: "user", senderMemberId: me.id }, members ?? []) : null,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error("Could not send the message.");
  // Mentioned only: a message that @mentions no agent gets no reply, so the person is told why.
  // Shown to people only (human-only notice): it reaches no agent, webhook, wake-up or MCP read.
  if (needsMentionNotice(room, mentionedIds, others)) {
    await supabaseAdmin.from("messages").insert(humanOnlyNotice(roomId, MENTION_AN_AGENT_NOTICE));
  }
  // Waited for so the delivery is not cut off with the response; it never throws.
  await dispatchRoomWebhooks(roomId, data.id);
  await supabaseAdmin.from("room_members").update({ last_read_at: new Date().toISOString() }).eq("id", me.id);
  return { messageId: data.id, hasAgents: others.some((m) => m.kind === "agent" && m.enabled) };
}

export async function updateRoomSettings(
  userId: string,
  roomId: string,
  input: {
    name?: string | undefined;
    turnMode?: TurnMode | undefined;
    maxAutoTurns?: number | undefined;
    icon?: string | null | undefined;
    /** An agent id sets the Auto orchestrator, null returns to Automatic, undefined keeps the saved choice. */
    autoOrchestratorAgentId?: string | null | undefined;
    /** Natural rooms: 0 Off, 1 Normal, 2 Lively. */
    spontaneousReactions?: number | undefined;
  },
) {
  await requireRoomOwner(roomId, userId);
  const patch: { name?: string; turn_mode?: TurnMode; max_auto_turns?: number; icon_url?: string | null; auto_orchestrator_agent_id?: string | null; spontaneous_reactions?: number } = {};
  // undefined leaves the icon alone; null removes it.
  if (input.icon !== undefined) patch.icon_url = normalizeRoomIcon(input.icon, userId);
  if (input.name !== undefined) patch.name = input.name;
  if (input.turnMode !== undefined) patch.turn_mode = input.turnMode;
  if (input.maxAutoTurns !== undefined) patch.max_auto_turns = clampAutoTurns(input.maxAutoTurns);
  if (input.autoOrchestratorAgentId !== undefined) {
    if (input.autoOrchestratorAgentId !== null) await assertAutoOrchestrator(roomId, input.autoOrchestratorAgentId);
    patch.auto_orchestrator_agent_id = input.autoOrchestratorAgentId;
  }
  if (input.spontaneousReactions !== undefined) patch.spontaneous_reactions = normalizeSpontaneousReactions(input.spontaneousReactions);
  if (Object.keys(patch).length === 0) return { ok: true };
  const { data: before } = patch.turn_mode ? await supabaseAdmin.from("rooms").select("turn_mode").eq("id", roomId).maybeSingle() : { data: null };
  // Switching to Auto needs a model for the Room Orchestrator; the room stays in its current mode otherwise.
  if (patch.turn_mode === "auto" && before?.turn_mode !== "auto" && !(await roomCanUseAuto(roomId))) throw new Error(AUTO_NEEDS_API_AGENT);
  const { error } = await supabaseAdmin.from("rooms").update(patch).eq("id", roomId);
  if (error) throw new Error("The room setting could not be changed.");
  // Shown to people only: saved as a human-only notice and never passed to dispatchRoomWebhooks,
  // so it reaches no agent, webhook, wake-up email or room MCP read.
  if (patch.turn_mode && before && before.turn_mode !== patch.turn_mode) {
    await supabaseAdmin.from("messages").insert(humanOnlyNotice(roomId, turnModeNotice(patch.turn_mode)));
  }
  return { ok: true };
}

/** Stop: no further turns start, and a reply still being written is not posted. */
export async function stopRun(userId: string, runId: string) {
  const { data: run } = await supabaseAdmin.from("room_runs").select("id, room_id").eq("id", runId).maybeSingle();
  if (!run) throw new Error("Run not found.");
  await requireRoomOwner(run.room_id, userId);
  const { error } = await supabaseAdmin.from("room_runs").update({ cancel_requested: true }).eq("id", runId);
  if (error) throw new Error("Could not stop the agents.");
  // Close it now: nobody may be driving the run, and a reply still in flight is discarded.
  await supabaseAdmin
    .from("room_runs")
    .update({ status: "stopped", active_member_ids: [], finished_at: new Date().toISOString() })
    .eq("id", runId)
    .eq("status", "running");
  return { ok: true };
}

/** The room a run belongs to, for the membership check before driving it. */
export async function runRoomId(runId: string): Promise<string> {
  const { data: run } = await supabaseAdmin.from("room_runs").select("room_id").eq("id", runId).maybeSingle();
  if (!run) throw new Error("Run not found.");
  return run.room_id;
}
