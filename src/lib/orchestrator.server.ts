// Decides which agents answer a message and saves that plan on a run. Replies are then
// produced one request at a time (advanceRun), each written into the room as it finishes.
import { autoRepliesTogether } from "./auto-mode";
import { decideAutoPlan, localAutoRequest } from "./auto-mode.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { detectGoalSignal, remoteRoundLines, roundInstructions, stripGoalSignal, type GoalSignal } from "./agent-only";
import { canAgentOverwriteNote } from "./permissions";
import { AdapterError, shortReason } from "./adapter-error";
import { runInBackground } from "./background.server";
import { loadSecrets } from "./agent-secrets.server";
import { LOCAL_BROWSER, type LocalAutoRequest } from "./local-llm";
import { participantsLine } from "./room-participants";
import { markParticipantsDelivered, pendingParticipants, type ParticipantsDelivery } from "./room-participants.server";
import { askOwnerBrowser } from "./local-turns.server";
import { humanOnlyNotice } from "./notices";
import { askRemoteMcp } from "./mcp-client.server";
import { getAccessToken } from "./mcp-oauth.server";
import { callOpenAiCompatible, DEFAULT_BASE_URL, type AdapterReply } from "./openai-adapter.server";
import {
  buildAgentPrompt,
  byReleaseOrder,
  buildRemoteDeltaPrompt,
  CONTEXT_MESSAGE_LIMIT,
  extractPinnedNote,
  decideNextTurn,
  EXTERNAL_TURN_TIMEOUT_MS,
  externalPostEffect,
  extractMentions,
  formatExternalTurnId,
  formatPushedBlackboard,
  isPushPending,
  isQueuedTurnMode,
  loopGuardBlocks,
  mentionTargets,
  mentionsEveryone,
  openExternalTurnId,
  parallelReleaseWaitMs,
  parseReleaseDelays,
  planTurns,
  pushedNotice,
  REMOTE_DELTA_LIMIT,
  REMOTE_FIRST_CONTACT_LIMIT,
  REMOTE_NOTE_LIMIT,
  remainingAutoTurns,
  remoteBlackboardRequested,
  sequentialQueue,
  shuffled,
  skipsSequentialTurn,
  takesPlannedTurn,
  TURN_CLAIM_MS,
  type AgentRole,
  type AgentTurn,
  type ExternalPostEffect,
  type SequentialRunRef,
  type TurnMode,
} from "./turns";
import { holdUntilRelease } from "./parallel-schedule.server";
import { dispatchRoomWebhooks, enabledAgentCount, nonHumanStreak, releaseSequentialTurn } from "./webhooks.server";
import { imageForRun } from "./image-turn.server";
import { messageForAgent, messagesForAgent } from "./image-audience";
import { loadAudienceContext } from "./image-audience.server";

export { DEFAULT_BASE_URL };
/** How many replies of a parallel run one caller produces at the same time. */
export const PARALLEL_LANES = 3;

interface AgentRow {
  id: string;
  owner_id: string;
  /** Set for Local LLM agents (both roads). */
  local_runner: string | null;
  name: string;
  role: string;
  connector: string;
  status: string;
  base_url: string | null;
  model: string | null;
  mcp_url: string | null;
  system_prompt: string | null;
  can_write_blackboard: boolean;
}

export async function postSystemNotice(roomId: string, body: string, runId: string | null = null): Promise<void> {
  await supabaseAdmin.from("messages").insert({
    room_id: roomId,
    sender_kind: "system",
    sender_name: "AgentRoom",
    body,
    run_id: runId,
  });
}

/**
 * Adds a Blackboard note written by an agent, or updates the note with the same title that this
 * agent wrote itself (see `canAgentOverwriteNote`). A same-title note by anyone else is left
 * intact and a new note authored by this agent is added.
 */
export async function upsertBlackboardNote(roomId: string, memberId: string, authorName: string, title: string, body: string): Promise<string> {
  const [{ data: matches }, { data: member }] = await Promise.all([
    supabaseAdmin
      .from("blackboard_notes")
      .select("id, author_member_id")
      .eq("room_id", roomId)
      .ilike("title", title.replace(/[%_\\]/g, "\\$&"))
      .order("updated_at", { ascending: false })
      .limit(20),
    supabaseAdmin.from("room_members").select("id").eq("id", memberId).eq("room_id", roomId).maybeSingle(),
  ]);
  if (!member) throw new Error("Could not save the Blackboard note.");
  const existing = (matches ?? []).find((note) => canAgentOverwriteNote(note, { memberId }));
  if (existing) {
    await supabaseAdmin.from("blackboard_notes").update({ body, updated_by_name: authorName }).eq("id", existing.id);
    return existing.id;
  }
  const { data, error } = await supabaseAdmin
    .from("blackboard_notes")
    .insert({ room_id: roomId, title, body, author_name: authorName, updated_by_name: authorName, author_member_id: memberId })
    .select("id")
    .single();
  if (error) throw new Error("Could not save the Blackboard note.");
  return data.id;
}

/** True when someone pressed Stop, or the run is no longer running (for example, it was timed out). */
async function isCancelled(runId: string): Promise<boolean> {
  const { data } = await supabaseAdmin.from("room_runs").select("cancel_requested, status").eq("id", runId).maybeSingle();
  return !data || data.cancel_requested || data.status !== "running";
}

/**
 * Marks runs with no heartbeat for 10 minutes as failed and posts a notice in their room.
 * Runs in one database statement, so two callers never post the notice twice.
 */
export async function failStaleRuns(roomId?: string): Promise<void> {
  const { error } = await supabaseAdmin.rpc("fail_stale_runs", roomId ? { p_room_id: roomId } : {});
  if (error) console.error("stale run cleanup failed", error.code);
}

/** What a turn belongs to: a room run started by a message, or a round of an agent-only room. */
export interface TurnContext {
  runId: string | null;
  /** True when the reply must not be posted any more (Stop, or the run or round is over). */
  cancelled: () => Promise<boolean>;
  round?: { goal: string | null; firstTurn: boolean; agreedNames: string[]; selfAgreed: boolean };
  /** A shorter limit for the agent's answer; without it the adapters keep their own. */
  timeoutMs?: number;
  /** True when the caller decides itself what to say about a failed reply (sign-in problems are still announced). */
  suppressFailureNotice?: boolean;
}

export interface TurnOutcome {
  posted: boolean;
  /** What the reply said about an agent-only room's goal. */
  signal: GoalSignal | null;
  /** Set when the call failed: "auth" when the agent must be reconnected, "error" otherwise. */
  failure?: "auth" | "error" | null;
  /** True when the reply (or its failure) was dropped because the turn was no longer wanted. */
  cancelled?: boolean;
}

/** The push this agent has not been given yet, or null. Each push reaches each agent once. */
async function pendingPush(roomId: string, memberId: string): Promise<{ by: string | null } | null> {
  const [{ data: room }, { data: member }] = await Promise.all([
    supabaseAdmin.from("rooms").select("blackboard_pushed_at, blackboard_pushed_by_name").eq("id", roomId).maybeSingle(),
    supabaseAdmin.from("room_members").select("blackboard_push_delivered_at").eq("id", memberId).maybeSingle(),
  ]);
  if (!room || !member || !isPushPending(room.blackboard_pushed_at, member.blackboard_push_delivered_at)) return null;
  return { by: room.blackboard_pushed_by_name };
}

export async function markPushDelivered(memberId: string): Promise<void> {
  await supabaseAdmin.from("room_members").update({ blackboard_push_delivered_at: new Date().toISOString() }).eq("id", memberId);
}

/**
 * Remote MCP agents keep their own memory: send only what happened since they last spoke.
 * `pinRequested` is true only when the human message that started this run asks this agent for a Blackboard note.
 * The full Blackboard is added only right after a push (`pushed`), never on ordinary turns.
 */
async function buildRemotePrompt(
  agentName: string,
  memberId: string,
  roomId: string,
  roomName: string,
  ctx: TurnContext,
): Promise<{ prompt: string; pinRequested: boolean; pushed: boolean; participants: ParticipantsDelivery | null }> {
  const { data: last } = await supabaseAdmin
    .from("messages")
    .select("created_at")
    .eq("room_id", roomId)
    .eq("sender_member_id", memberId)
    .eq("sender_kind", "agent")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  let recentQuery = supabaseAdmin
    .from("messages")
    .select("id, sender_kind, sender_member_id, sender_name, body, image_description, image_audience_member_ids, image_recognized_member_ids, mention_member_ids")
    .eq("room_id", roomId)
    .neq("sender_kind", "system")
    .eq("human_only", false)
    .order("created_at", { ascending: false })
    .limit(last ? REMOTE_DELTA_LIMIT : REMOTE_FIRST_CONTACT_LIMIT);
  if (last) recentQuery = recentQuery.gt("created_at", last.created_at);
  const { data: run } = ctx.runId
    ? await supabaseAdmin.from("room_runs").select("planned_member_ids, trigger_message_id").eq("id", ctx.runId).maybeSingle()
    : { data: null };
  const [{ data: recent }, { data: notes }, { data: trigger }, { data: others }, push] = await Promise.all([
    recentQuery,
    last
      ? supabaseAdmin
          .from("blackboard_notes")
          .select("title")
          .eq("room_id", roomId)
          .gt("updated_at", last.created_at)
          .order("updated_at", { ascending: false })
          .limit(REMOTE_NOTE_LIMIT)
      : Promise.resolve({ data: [] as { title: string }[] }),
    run
      ? supabaseAdmin.from("messages").select("sender_kind, body, mention_member_ids, created_at").eq("id", run.trigger_message_id).eq("room_id", roomId).maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin.from("room_members").select("id, display_name").eq("room_id", roomId).neq("kind", "user").neq("id", memberId),
    pendingPush(roomId, memberId),
  ]);
  const extraLines: string[] = [];
  if (push) {
    const { data: board } = await supabaseAdmin.from("blackboard_notes").select("title, body, author_name").eq("room_id", roomId).order("updated_at", { ascending: false }).limit(30);
    extraLines.push(formatPushedBlackboard(board ?? [], push.by));
  }
  if (ctx.round) extraLines.push(...remoteRoundLines(ctx.round));
  const planned = run?.planned_member_ids ?? [];
  // Only the human message that started this run can ask for a note, and only once per agent.
  const pinRequested = remoteBlackboardRequested({
    trigger: trigger ? { senderKind: trigger.sender_kind, body: trigger.body, mentionMemberIds: trigger.mention_member_ids } : null,
    memberId,
    agentName,
    otherAgents: (others ?? []).map((m) => ({ id: m.id, name: m.display_name })),
    onlyPlanned: planned.length > 0 && planned.every((id) => id === memberId),
    alreadyAnswered: last !== null && trigger !== null && last.created_at > trigger.created_at,
  });
  const imageMessage = ctx.runId ? await imageForRun(roomId, ctx.runId, memberId) : undefined;
  const remoteAudience = await loadAudienceContext(roomId);
  const participants = await pendingParticipants(roomId, memberId, remoteAudience);
  const prompt = buildRemoteDeltaPrompt({
    roomName,
    imageMessage,
    agentMemberId: memberId,
    members: remoteAudience.members,
    participantsLine: participants?.line ?? "",
    hasSpoken: last !== null,
    messages: messagesForAgent([...(recent ?? [])].reverse(), memberId, remoteAudience),
    updatedNoteTitles: (notes ?? []).map((n) => n.title),
    blackboardRequested: pinRequested,
    extraLines,
  });
  return { prompt, pinRequested, pushed: push !== null, participants };
}

/** The agent's raw reply. `pinRequested`: a human asked this remote agent for a note, so the reply itself may be pinned. */
async function callAgent(agent: AgentRow, memberId: string, roomId: string, roomName: string, ctx: TurnContext): Promise<AdapterReply & { pinRequested?: boolean }> {
  if (agent.connector === "mcp_remote") {
    if (!agent.mcp_url) throw new AdapterError("error", "it has no MCP server URL");
    const [accessToken, remote] = await Promise.all([getAccessToken(agent.id), buildRemotePrompt(agent.name, memberId, roomId, roomName, ctx)]);
    const text = await askRemoteMcp({ url: agent.mcp_url, accessToken, prompt: remote.prompt, ...(ctx.timeoutMs === undefined ? {} : { timeoutMs: ctx.timeoutMs }) });
    if (remote.participants) await markParticipantsDelivered(roomId, memberId, remote.participants);
    if (remote.pushed) await markPushDelivered(memberId);
    return { text, pinRequested: remote.pinRequested };
  }
  const [{ data: notes }, { data: recent }, push] = await Promise.all([
    supabaseAdmin.from("blackboard_notes").select("title, body, author_name").eq("room_id", roomId).order("updated_at", { ascending: false }).limit(30),
    supabaseAdmin.from("messages").select("id, sender_kind, sender_member_id, sender_name, body, image_description, image_audience_member_ids, image_recognized_member_ids, mention_member_ids").eq("room_id", roomId).neq("sender_kind", "system").eq("human_only", false).order("created_at", { ascending: false }).limit(CONTEXT_MESSAGE_LIMIT),
    pendingPush(roomId, memberId),
  ]);
  const instructions = [...(push ? [pushedNotice(push.by)] : []), ...(ctx.round ? roundInstructions(ctx.round) : [])];
  const audienceCtx = await loadAudienceContext(roomId);
  const runImage = ctx.runId ? await imageForRun(roomId, ctx.runId, memberId) : undefined;
  const imageMessage = runImage ? messageForAgent(runImage, memberId, audienceCtx) : runImage;
  const prompt = buildAgentPrompt({
    agentMemberId: memberId,
    imageMessage,
    members: audienceCtx.members,
    participantsLine: participantsLine(audienceCtx),
    agentName: agent.name,
    agentRole: agent.role as AgentRole,
    roomName,
    notes: notes ?? [],
    messages: messagesForAgent([...(recent ?? [])].reverse(), memberId, audienceCtx),
    instructions,
    ...(ctx.round ? { closing: (recent ?? []).length > 0 ? `Continue the conversation as ${agent.name}.` : `Open the conversation as ${agent.name}.` } : {}),
  });
  if (agent.connector === "openai_compatible") {
    const secrets = await loadSecrets(agent.id);
    if (!agent.model) throw new AdapterError("error", "it has no model name");
    const reply = await callOpenAiCompatible({
      baseUrl: agent.base_url || DEFAULT_BASE_URL,
      model: agent.model,
      apiKey: secrets.apiKey,
      systemPrompt: agent.system_prompt,
      prompt,
      // Every enabled agent may write Blackboard notes, whatever its role. Only a Local LLM agent
      // has a switch for it, because many local models cannot handle tools.
      allowBlackboard: agent.local_runner ? agent.can_write_blackboard : true,
      ...(ctx.timeoutMs === undefined ? {} : { timeoutMs: ctx.timeoutMs }),
    });
    if (push) await markPushDelivered(memberId);
    return reply;
  }
  if (agent.connector === LOCAL_BROWSER) {
    // The server never calls localhost: the same prompt is handed to the owner's open room, which
    // asks the model on that PC and reports back. Nobody there in time: the turn is given up.
    const reply = await askOwnerBrowser({
      agent,
      memberId,
      roomId,
      prompt,
      allowBlackboard: agent.can_write_blackboard,
      timeoutMs: ctx.timeoutMs,
      cancelled: ctx.cancelled,
    });
    if (push) await markPushDelivered(memberId);
    return reply;
  }
  throw new AdapterError("error", "its connector is not supported");
}

/** Saves an agent's notes; a note that cannot be saved never costs the agent its chat message. */
async function pinNotes(roomId: string, memberId: string, agentName: string, notes: { title: string; body: string }[]): Promise<void> {
  for (const note of notes) {
    try {
      await upsertBlackboardNote(roomId, memberId, agentName, note.title, note.body);
    } catch {
      console.error("an agent's Blackboard note could not be saved");
    }
  }
}

export async function runTurn(turn: AgentTurn, agent: AgentRow, roomId: string, roomName: string, ctx: TurnContext): Promise<TurnOutcome> {
  const runId = ctx.runId;
  try {
    const reply = await callAgent(agent, turn.memberId, roomId, roomName, ctx);
    if (await ctx.cancelled()) return { posted: false, signal: null, cancelled: true };
    // Goal markers count only in an agent-only round that has a goal.
    const signal = ctx.round?.goal ? detectGoalSignal(reply.text) : null;
    let text = ctx.round?.goal ? stripGoalSignal(reply.text) : reply.text;
    // An @blackboard: command or a [BLACKBOARD] block pins a note for any agent; a reply without
    // either is pinned only when a human asked this remote agent for a note.
    const pinned = extractPinnedNote(text, agent.name, reply.pinRequested === true);
    if (pinned) text = pinned.chat;
    await pinNotes(roomId, turn.memberId, agent.name, [...(reply.note ? [reply.note] : []), ...(pinned ? [{ title: pinned.title, body: pinned.body }] : [])]);
    const { data: saved } = await supabaseAdmin
      .from("messages")
      .insert({
        room_id: roomId,
        sender_kind: "agent",
        sender_member_id: turn.memberId,
        sender_name: agent.name,
        sender_role: agent.role,
        body: text.slice(0, 20000),
        run_id: runId,
      })
      .select("id")
      .single();
    if (saved) await dispatchRoomWebhooks(roomId, saved.id);
    if (agent.status !== "connected") {
      agent.status = "connected";
      await supabaseAdmin.from("agents").update({ status: "connected", status_detail: null }).eq("id", agent.id);
    }
    return { posted: Boolean(saved), signal };
  } catch (error) {
    const needsAuth = error instanceof AdapterError && error.kind === "needs_auth";
    const reason = error instanceof AdapterError ? error.message : "something went wrong on our side";
    if (!(error instanceof AdapterError)) console.error("agent turn failed", shortReason(error));
    // A PC that is switched off is not a broken agent: a Local LLM agent keeps its status.
    if (agent.connector !== LOCAL_BROWSER) {
      agent.status = needsAuth ? "needs_auth" : "error";
      await supabaseAdmin.from("agents").update({ status: agent.status, status_detail: shortReason(new Error(reason)) }).eq("id", agent.id);
    }
    // After Stop the room stays quiet: a failure of a reply nobody is waiting for is not announced.
    const failure = needsAuth ? "auth" : "error";
    if (await ctx.cancelled()) return { posted: false, signal: null, failure, cancelled: true };
    if (needsAuth || !ctx.suppressFailureNotice) {
      await postSystemNotice(
        roomId,
        needsAuth
          ? `${agent.name} needs re-authentication (${reason}). Its owner can reconnect it under My Agents.`
          : `${agent.name} couldn't reply: ${shortReason(new Error(reason))}.`,
        runId,
      );
    }
    return { posted: false, signal: null, failure };
  }
}

/**
 * Who asked the room's agents to reply: a signed-in human, or an external agent holding a valid
 * room token. A called agent's reply ("agent") never starts a run, in any mode.
 */
export type OrchestrationStarter =
  | { kind: "user"; userId: string }
  | { kind: "external"; memberId: string; sponsorId: string }
  | { kind: "agent"; memberId: string; sponsorId: string };

/**
 * Sequential queue only: the incoming agents that get no turn for this message because their
 * webhook is set to "only when @mentioned" and the message that starts the run does not mention
 * them (see skipsSequentialTurn). Returns their member ids.
 */
async function unmentionedWebhookSeats(roomId: string, incoming: { id: string; agent_id: string }[], mentionedIds: Set<string>): Promise<Set<string>> {
  const skipped = new Set<string>();
  if (incoming.length === 0) return skipped;
  const [{ data: agentTokens }, { data: roomTokens }] = await Promise.all([
    supabaseAdmin.from("agent_mcp_tokens").select("agent_id, webhook_url, webhook_trigger, is_muse").in("agent_id", incoming.map((m) => m.agent_id)).is("token_revoked_at", null),
    supabaseAdmin.from("room_mcp_tokens").select("member_id, webhook_url, webhook_trigger, is_muse").eq("room_id", roomId).in("member_id", incoming.map((m) => m.id)).is("revoked_at", null),
  ]);
  const byAgent = new Map((agentTokens ?? []).map((t) => [t.agent_id, t]));
  const byMember = new Map((roomTokens ?? []).map((t) => [t.member_id, t]));
  for (const member of incoming) {
    const token = byAgent.get(member.agent_id) ?? byMember.get(member.id);
    if (token && skipsSequentialTurn({ webhookUrl: token.webhook_url, webhookTrigger: token.webhook_trigger, isMuse: token.is_muse }, mentionedIds.has(member.id))) skipped.add(member.id);
  }
  return skipped;
}

/**
 * The enabled agent seats that can be given a planned turn for this message, in room order: never
 * the sender, incoming agents only in a queue, and without a mention-only webhook the message
 * does not mention.
 */
async function plannedSeats(
  room: { id: string; kind: string; turn_mode: string; room_type: string },
  trigger: { body: string; mention_member_ids: string[] },
  senderMemberId: string,
): Promise<{ memberId: string; name: string }[]> {
  const { data: members } = await supabaseAdmin
    .from("room_members")
    .select("id, agent_id, display_name")
    .eq("room_id", room.id)
    .eq("kind", "agent")
    .eq("enabled", true)
    // The room order saved from the sidebar; agents without a position come last, oldest first.
    .order("sort_order", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  const agentMembers = (members ?? []).filter((m): m is typeof m & { agent_id: string } => m.agent_id !== null && m.id !== senderMemberId);
  if (agentMembers.length === 0) return [];
  const { data: agentRows } = await supabaseAdmin
    .from("agents")
    .select("id, connector")
    .in("id", agentMembers.map((m) => m.agent_id));
  // Incoming agents speak for themselves through the room MCP endpoint: they are never called.
  // Only a queue (Sequential or ✨ Natural group rooms) plans a turn for them like everyone else;
  // the run then waits for their post instead of calling them.
  const queue = sequentialQueue(room);
  const known = new Set((agentRows ?? []).filter((a) => takesPlannedTurn(queue, a.connector)).map((a) => a.id));
  // A webhook that only fires on an @mention is left out of every round of a queue started by a
  // message that does not mention its agent. Mentions are judged on the message that starts the
  // run: the same message the turn announcement sends.
  const external = new Set((agentRows ?? []).filter((a) => a.connector === "external").map((a) => a.id));
  const skipped = queue
    ? await unmentionedWebhookSeats(
        room.id,
        agentMembers.filter((m) => external.has(m.agent_id)),
        new Set([...trigger.mention_member_ids, ...extractMentions(trigger.body, agentMembers)]),
      )
    : new Set<string>();
  return agentMembers.filter((m) => known.has(m.agent_id) && !skipped.has(m.id)).map((m) => ({ memberId: m.id, name: m.display_name }));
}

/**
 * Validates the request, plans the turns and saves them on a new room_runs row.
 * Returns the run id, or null when there is nothing to run.
 */
async function prepareRun(starter: OrchestrationStarter, roomId: string, messageId: string, autoPicks?: string[]): Promise<string | null> {
  await failStaleRuns(roomId);
  const [{ data: room }, { data: trigger }] = await Promise.all([
    supabaseAdmin.from("rooms").select("id, name, kind, turn_mode, max_auto_turns, room_type, created_by, auto_orchestrator_agent_id").eq("id", roomId).maybeSingle(),
    supabaseAdmin.from("messages").select("id, room_id, sender_kind, sender_member_id, body, mention_member_ids, auto_reply_member_ids, auto_replies_parallel, release_delays_ms, created_at").eq("id", messageId).maybeSingle(),
  ]);
  if (!room || !trigger || trigger.room_id !== roomId || trigger.sender_kind !== starter.kind || !trigger.sender_member_id) {
    throw new Error("Message not found.");
  }
  // In an agent-only room the schedule's rounds hand out the turns, never a message.
  if (room.room_type === "agent_only") return null;
  // A called agent's reply never starts a run.
  if (starter.kind === "agent") return null;
  // ✨ Natural: only a person's message is answered. An incoming agent's post starts nothing, so
  // replies never re-trigger the Room Orchestrator.
  const natural = room.turn_mode === "auto";
  if (starter.kind !== "user" && natural) return null;
  const senderMemberId = trigger.sender_member_id;
  let turnBudget = Number.POSITIVE_INFINITY;
  if (starter.kind === "user") {
    const { data: sender } = await supabaseAdmin.from("room_members").select("id").eq("id", senderMemberId).eq("user_id", starter.userId).maybeSingle();
    if (!sender) throw new Error("Only the author of a message can ask agents to reply to it.");
    if (natural) {
      // A new human message supersedes the ✨ Natural run still answering an older one: that run is
      // closed, so a late post carrying its turn_id is saved as stale and touches nothing else.
      // "stopped" is the status the database knows for a run ended before its last turn.
      const { error: supersedeError } = await supabaseAdmin
        .from("room_runs")
        .update({ cancel_requested: true, status: "stopped", active_member_ids: [], finished_at: new Date().toISOString() })
        .eq("room_id", roomId)
        .eq("status", "running")
        .eq("turn_mode", "auto")
        // Asking twice for the same message must not close the run it already has.
        .neq("trigger_message_id", messageId);
      if (supersedeError) console.error("superseding the older Natural run failed", supersedeError.code);
    }
  } else {
    if (senderMemberId !== starter.memberId) throw new Error("Message not found.");
    // Anti-loop guard: agents may only keep talking among themselves up to the room's limit.
    // The limit is the room's Max rounds times its enabled agents.
    const [streak, agentCount] = await Promise.all([nonHumanStreak(roomId, trigger.created_at), enabledAgentCount(roomId)]);
    if (loopGuardBlocks(trigger.sender_kind, streak, room.max_auto_turns, agentCount)) return null;
    turnBudget = remainingAutoTurns(streak, room.max_auto_turns, agentCount);
  }

  const seats = await plannedSeats(room, trigger, senderMemberId);
  // Sequential or Parallel group room, a person's message that @mentions enabled agents (and does
  // not say @everyone): only those agents reply to this message, once each. The room keeps its mode.
  // Parallel plans only the agents AgentRoom calls, so a mention of incoming agents alone leaves
  // no called agent to plan; those incoming agents are reached by their webhook or their wait.
  let planMentions = trigger.mention_member_ids;
  let eligible = seats;
  if (!natural && (room.turn_mode === "sequential" || room.turn_mode === "parallel")) {
    planMentions = [];
    if (trigger.sender_kind === "user" && !mentionsEveryone(trigger.body)) {
      const { data: mentionMembers } = await supabaseAdmin.from("room_members").select("id, display_name, kind, enabled").eq("room_id", roomId);
      planMentions = mentionTargets(room, trigger, mentionMembers ?? []);
    }
    if (planMentions.length > 0) {
      const targeted = new Set(planMentions);
      eligible = seats.filter((seat) => targeted.has(seat.memberId));
      if (eligible.length === 0) return null;
    }
  }
  if (eligible.length === 0) return null;
  const queue = sequentialQueue(room);
  // Parallel only: the random order drawn for this message when it was saved, shared with the
  // room's webhook and listening agents. A message without a stored schedule is shuffled here.
  const releaseDelays = parseReleaseDelays(trigger.release_delays_ms);
  // ✨ Natural: the Room Orchestrator is asked once per human message, here, and its ordered
  // choice is saved on the message. A choice already recorded is used as it is.
  let chosenIds = trigger.auto_reply_member_ids;
  // Set when no orchestrator answered: this one turn runs as Sequential. The room stays ✨ Natural.
  let sequentialFallback: ReturnType<typeof planTurns> | null = null;
  if (natural && chosenIds === null) {
    try {
      // Only seats that can take a planned turn here are offered to the orchestrator.
      const plan = await decideAutoPlan({
        room,
        message: trigger,
        onlyMemberIds: new Set(eligible.map((m) => m.memberId)),
        // What the sender's browser got from the Local LLM orchestrator on their own PC, if anything.
        ...(starter.kind === "user" && autoPicks && autoPicks.length > 0 ? { browserPicks: { userId: starter.userId, memberIds: autoPicks } } : {}),
      });
      chosenIds = plan.memberIds;
      if (plan.fallback) {
        sequentialFallback = planTurns("sequential", eligible, trigger.mention_member_ids, room.max_auto_turns);
        chosenIds = [...new Set(sequentialFallback.turns.map((t) => t.memberId))];
      }
      // Recorded only while no choice is saved yet, so two requests for one message post one notice.
      const { data: recorded } = await supabaseAdmin
        .from("messages")
        .update({ auto_reply_member_ids: chosenIds, auto_replies_parallel: false })
        .eq("id", messageId)
        .is("auto_reply_member_ids", null)
        .select("id");
      if (plan.fallbackNotice && recorded && recorded.length > 0) {
        const { error: noticeError } = await supabaseAdmin.from("messages").insert(humanOnlyNotice(roomId, plan.fallbackNotice));
        if (noticeError) console.error("saving the Sequential fallback notice failed", noticeError.code);
      }
    } catch (error) {
      console.error("room orchestrator failed", error instanceof Error ? error.name : "unknown error");
    }
  }
  const fullPlan = sequentialFallback ?? planTurns(
    room.turn_mode as TurnMode,
    room.turn_mode === "parallel" ? (releaseDelays ? byReleaseOrder(eligible, releaseDelays) : shuffled(eligible)) : eligible,
    // Auto: only the agents the Room Orchestrator chose, in its order; without a recorded
    // choice, only the @mentioned ones.
    natural ? (chosenIds ?? trigger.mention_member_ids) : planMentions,
    room.max_auto_turns,
  );
  const turns = fullPlan.turns.slice(0, turnBudget);
  // Auto replies run one after the other, however many agents were chosen. Only an older message
  // saved when the fallback still let everyone answer at once carries the flag that says otherwise,
  // and only outside a queue, whose incoming agents can only be waited for one at a time.
  const together = fullPlan.parallel || (natural && !queue && autoRepliesTogether(trigger.auto_replies_parallel));
  const firstTurn = turns[0];
  if (!firstTurn) return null;

  const { data: run, error: runError } = await supabaseAdmin
    .from("room_runs")
    .insert({
      room_id: roomId,
      trigger_message_id: messageId,
      turn_mode: room.turn_mode,
      max_turns: turns.length,
      started_by: starter.kind === "user" ? starter.userId : starter.sponsorId,
      active_member_ids: together ? turns.map((t) => t.memberId) : [firstTurn.memberId],
      planned_member_ids: turns.map((t) => t.memberId),
      parallel: together,
      heartbeat_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (runError || !run) return null; // already orchestrated for this message
  return run.id;
}

const RUN_FIELDS = "id, room_id, status, cancel_requested, parallel, planned_member_ids, next_turn, turns_used, claimed_until, turn_mode, trigger_message_id, external_turn_started_at";
export const AGENT_FIELDS = "id, owner_id, local_runner, name, role, connector, status, base_url, model, mcp_url, system_prompt, can_write_blackboard";

/**
 * Runs one reserved turn, then records it as finished whatever happened. `waitMs` holds back
 * only the start of this agent's call (its Parallel release); a run stopped meanwhile calls nobody.
 */
async function runClaimedTurn(runId: string, roomId: string, memberId: string, waitMs = 0): Promise<void> {
  try {
    if (waitMs > 0 && !(await holdUntilRelease(waitMs, () => isCancelled(runId)))) return;
    const [{ data: room }, { data: member }] = await Promise.all([
      supabaseAdmin.from("rooms").select("name").eq("id", roomId).maybeSingle(),
      supabaseAdmin.from("room_members").select("id, agent_id, display_name, enabled").eq("id", memberId).eq("room_id", roomId).maybeSingle(),
    ]);
    // An agent removed or switched off since the run was planned simply loses its turn.
    if (!room || !member || !member.enabled || !member.agent_id) return;
    const { data: agent } = await supabaseAdmin.from("agents").select(AGENT_FIELDS).eq("id", member.agent_id).maybeSingle();
    if (agent) await runTurn({ memberId, name: member.display_name }, agent, roomId, room.name, { runId, cancelled: () => isCancelled(runId) });
  } finally {
    const { error } = await supabaseAdmin.rpc("finish_run_turn", { p_run_id: runId, p_member_id: memberId });
    if (error) console.error("finishing an agent turn failed", error.code);
  }
}

/**
 * Parallel runs only: how long this agent still waits for the release drawn for it when the
 * triggering message was saved. Zero in every other mode and for a message without a schedule.
 */
async function releaseWaitMs(turnMode: string, triggerMessageId: string, memberId: string): Promise<number> {
  if (turnMode !== "parallel") return 0;
  const { data: trigger } = await supabaseAdmin.from("messages").select("release_delays_ms, created_at").eq("id", triggerMessageId).maybeSingle();
  if (!trigger) return 0;
  return parallelReleaseWaitMs(parseReleaseDelays(trigger.release_delays_ms), memberId, trigger.created_at);
}

/** "external": the run is waiting for an incoming agent to post on its turn; ask again shortly. */
export type AdvanceState = "ran" | "waiting" | "external" | "finished";

/** How often a caller holding its request open looks whether the incoming agent has posted. */
const EXTERNAL_TURN_POLL_MS = 1_000;
/** After an incoming agent posts, an open room gets this long to take the next turn in a request of its own. */
const EXTERNAL_HANDOFF_MS = 3_000;

/** True when this seat is an enabled incoming agent (webhook or listening), which is waited for instead of called. */
async function isIncomingSeat(roomId: string, memberId: string): Promise<boolean> {
  const { data: member } = await supabaseAdmin.from("room_members").select("enabled, agent_id").eq("id", memberId).eq("room_id", roomId).maybeSingle();
  if (!member || !member.enabled || !member.agent_id) return false;
  const { data: agent } = await supabaseAdmin.from("agents").select("connector").eq("id", member.agent_id).maybeSingle();
  return agent?.connector === "external";
}

/**
 * Ends the incoming agent's turn that a Sequential run is waiting for. True for the one caller
 * that ended it: the database only closes the turn with this index while it is still open, so a
 * post and a timeout arriving together, or a late post, never end two turns.
 */
export async function finishExternalTurn(runId: string, turnIndex: number): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc("finish_external_turn", { p_run_id: runId, p_turn_index: turnIndex });
  if (error) console.error("finishing an incoming agent's turn failed", error.code);
  return data === true;
}

/**
 * Runs at most one agent reply of a run and returns when it has been saved.
 * "ran": a reply was produced, ask again. "waiting": someone else is producing a reply.
 * "external": a Sequential run is waiting for an incoming agent to post on its turn.
 * "finished": the run is over. Safe to call from several places at once: each turn is
 * reserved with a compare-and-swap on next_turn, so it is handed out once.
 *
 * `holdMs`: how long the caller keeps its request open while an incoming agent's turn is being
 * waited for, so the next agent starts as soon as that agent posts (or its 60 seconds run out)
 * and its reply is produced inside this request.
 */
export async function advanceRun(runId: string, opts: { holdMs?: number } = {}): Promise<AdvanceState> {
  const holdUntil = Date.now() + (opts.holdMs ?? 0);
  let attempts = 0;
  while (attempts < 6) {
    attempts += 1;
    const { data: run } = await supabaseAdmin.from("room_runs").select(RUN_FIELDS).eq("id", runId).maybeSingle();
    if (!run) return "finished";
    const decision = decideNextTurn({
      status: run.status,
      cancelRequested: run.cancel_requested,
      parallel: run.parallel,
      plannedMemberIds: run.planned_member_ids,
      nextTurn: run.next_turn,
      turnsUsed: run.turns_used,
      claimedUntil: run.claimed_until,
      externalTurnStartedAt: run.external_turn_started_at,
    });
    if (decision.action === "finished") return "finished";
    if (decision.action === "wait") {
      if (!decision.external) return "waiting";
      if (Date.now() + EXTERNAL_TURN_POLL_MS > holdUntil) return "external";
      await new Promise<void>((resolve) => setTimeout(resolve, EXTERNAL_TURN_POLL_MS));
      attempts -= 1; // waiting is not a failed attempt
      continue;
    }
    if (decision.action === "timeout_external") {
      // 60 seconds without a post: the turn is over and the next agent is up.
      await finishExternalTurn(runId, decision.turnIndex);
      continue;
    }
    const now = new Date();
    if (decision.action === "close") {
      // Only a run that is still running is closed here: one already timed out stays "failed".
      await supabaseAdmin
        .from("room_runs")
        .update({ status: decision.status, active_member_ids: [], finished_at: now.toISOString() })
        .eq("id", runId)
        .eq("status", "running")
        .eq("next_turn", run.next_turn);
      continue; // re-read: a turn may have been handed out in between
    }
    // Queue (Sequential or ✨ Natural): an incoming agent is not called. Its turn is opened, it is
    // told, and the run waits for its post for at most 60 seconds.
    const incoming = isQueuedTurnMode(run.turn_mode) && !run.parallel && (await isIncomingSeat(run.room_id, decision.memberId));
    const { data: claimed } = await supabaseAdmin
      .from("room_runs")
      .update({
        next_turn: run.next_turn + 1,
        claimed_until: new Date(now.getTime() + (incoming ? EXTERNAL_TURN_TIMEOUT_MS : TURN_CLAIM_MS)).toISOString(),
        external_turn_started_at: incoming ? now.toISOString() : null,
        heartbeat_at: now.toISOString(),
        ...(run.parallel ? {} : { active_member_ids: [decision.memberId] }),
      })
      .eq("id", runId)
      .eq("status", "running")
      .eq("cancel_requested", false)
      .eq("next_turn", run.next_turn)
      .select("id");
    if (!claimed || claimed.length === 0) continue; // someone else took this turn
    if (incoming) {
      await releaseSequentialTurn(run.room_id, run.trigger_message_id, decision.memberId, formatExternalTurnId(runId, decision.turnIndex));
      attempts -= 1;
      continue; // now waits for the post, or reports "external"
    }
    // The turn is already reserved, so each caller holds its own index and waits on its own.
    const waitMs = await releaseWaitMs(run.turn_mode, run.trigger_message_id, decision.memberId);
    await runClaimedTurn(runId, run.room_id, decision.memberId, waitMs);
    return "ran";
  }
  return "waiting";
}

/** What a new post by this incoming agent means for the room's running Sequential runs (see `externalPostEffect`). */
export async function externalPostEffectFor(roomId: string, memberId: string, turnId?: string): Promise<ExternalPostEffect> {
  return externalPostEffect(await runningSequentialRuns(roomId), memberId, Date.now(), turnId);
}

/** The identifier of the turn open for this incoming agent in the room right now, or null. */
export async function openExternalTurnIdFor(roomId: string, memberId: string): Promise<string | null> {
  return openExternalTurnId(await runningSequentialRuns(roomId), memberId);
}

/** The room's running queue runs (Sequential and ✨ Natural) that have not been stopped, oldest first. */
async function runningSequentialRuns(roomId: string): Promise<SequentialRunRef[]> {
  const { data: runs } = await supabaseAdmin
    .from("room_runs")
    .select("id, planned_member_ids, next_turn, external_turn_started_at")
    .eq("room_id", roomId)
    .eq("status", "running")
    .in("turn_mode", ["sequential", "auto"])
    .eq("parallel", false)
    .eq("cancel_requested", false)
    .order("created_at", { ascending: true })
    .limit(20);
  return runs ?? [];
}

/**
 * After an incoming agent's post: keeps the Sequential run moving when no open room does. An
 * open room that is holding for this turn takes the next one first, inside its own request; if
 * nobody has by then, the run is carried on here. Also ends a turn whose 60 seconds have passed.
 */
export function continueSequentialRun(runId: string): void {
  runInBackground("sequential run", async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, EXTERNAL_HANDOFF_MS));
    await driveRun(runId, false);
  });
}

/** The most timed-out turns one sweep ends. */
const SWEEP_BATCH = 50;

/**
 * Ends every incoming agent's Sequential turn that has been open for 60 seconds or more and
 * carries each run on, so a timed-out turn moves on with no room open in a browser. Called by
 * the minute tick and by incoming agents' own calls.
 * Safe next to an open room and to other sweeps: a turn is ended only by `finish_external_turn`
 * (compare-and-swap on the turn index), and only the caller that ended it drives the run, so no
 * turn is ended twice and no agent is called twice. A stopped or finished run is never touched.
 * `drive: "background"` ends the turns before returning and hands the driving to the background,
 * for callers that must not wait for agent replies. Never throws.
 */
export async function sweepExpiredExternalTurns(opts: { roomId?: string; drive?: "await" | "background" } = {}): Promise<{ advanced: number }> {
  let advanced = 0;
  try {
    const cutoff = new Date(Date.now() - EXTERNAL_TURN_TIMEOUT_MS).toISOString();
    let query = supabaseAdmin
      .from("room_runs")
      .select("id, next_turn")
      .eq("status", "running")
      .eq("parallel", false)
      .eq("cancel_requested", false)
      .not("external_turn_started_at", "is", null)
      .lte("external_turn_started_at", cutoff);
    if (opts.roomId) query = query.eq("room_id", opts.roomId);
    const { data: expired } = await query.order("external_turn_started_at", { ascending: true }).limit(SWEEP_BATCH);
    const won: string[] = [];
    for (const run of expired ?? []) {
      try {
        // Only the caller that ended the turn carries the run on; Stop pressed meanwhile wins.
        if ((await finishExternalTurn(run.id, run.next_turn - 1)) && !(await isCancelled(run.id))) won.push(run.id);
      } catch (error) {
        console.error("ending a timed-out turn failed", error instanceof Error ? error.name : "unknown error");
      }
    }
    advanced = won.length;
    const drive = async () => {
      await Promise.allSettled(won.map((runId) => driveRun(runId, false)));
    };
    if (won.length > 0) {
      if (opts.drive === "background") runInBackground("sequential timeout sweep", drive);
      else await drive();
    }
  } catch (error) {
    console.error("timed-out turn sweep failed", error instanceof Error ? error.name : "unknown error");
  }
  return { advanced };
}

/** Keeps producing replies until the run is over or someone else is driving it. */
async function driveRun(runId: string, parallel: boolean): Promise<void> {
  const lane = async () => {
    while ((await advanceRun(runId)) === "ran") {
      // next turn
    }
  };
  await Promise.all(Array.from({ length: parallel ? PARALLEL_LANES : 1 }, lane));
}

/**
 * Plans the agents' replies to a human message and returns at once. No reply is produced
 * here: the open room asks for them one at a time through advanceRun, so a long reply
 * lives inside its own request instead of in work that outlives one.
 */
export async function startOrchestration(
  starter: OrchestrationStarter,
  roomId: string,
  messageId: string,
  /** ✨ Natural only: the speakers the sender's browser got from its Local LLM orchestrator. */
  autoPicks?: string[],
): Promise<{ started: boolean; runId: string | null }> {
  const runId = await prepareRun(starter, roomId, messageId, autoPicks);
  return { started: runId !== null, runId };
}

/**
 * Plans the replies and produces as many as it can. For callers already running in the
 * background (an external agent's message): if this is cut short, an open room carries on.
 */
export async function runOrchestration(starter: OrchestrationStarter, roomId: string, messageId: string): Promise<{ started: boolean }> {
  const runId = await prepareRun(starter, roomId, messageId);
  if (!runId) return { started: false };
  const { data: run } = await supabaseAdmin.from("room_runs").select("parallel").eq("id", runId).maybeSingle();
  await driveRun(runId, run?.parallel ?? false);
  return { started: true };
}

/**
 * ✨ Natural: what the sender's browser needs to ask the Local LLM orchestrator on their own PC
 * before the run is planned, or null when the server decides by itself (another room mode, a
 * choice already recorded, @mentions, or an orchestrator the server can call). Only the author of
 * the message is answered, and only when that Local LLM agent is their own.
 */
export async function localAutoRequestFor(userId: string, roomId: string, messageId: string): Promise<LocalAutoRequest | null> {
  const [{ data: room }, { data: trigger }] = await Promise.all([
    supabaseAdmin.from("rooms").select("id, name, kind, turn_mode, room_type, created_by, auto_orchestrator_agent_id").eq("id", roomId).maybeSingle(),
    supabaseAdmin.from("messages").select("id, room_id, sender_kind, sender_member_id, body, mention_member_ids, auto_reply_member_ids, created_at").eq("id", messageId).maybeSingle(),
  ]);
  if (!room || !trigger || trigger.room_id !== roomId || trigger.sender_kind !== "user" || !trigger.sender_member_id) return null;
  if (room.turn_mode !== "auto" || room.room_type === "agent_only" || trigger.auto_reply_member_ids !== null) return null;
  const { data: sender } = await supabaseAdmin.from("room_members").select("id").eq("id", trigger.sender_member_id).eq("user_id", userId).maybeSingle();
  if (!sender) return null;
  const eligible = await plannedSeats(room, trigger, trigger.sender_member_id);
  if (eligible.length === 0) return null;
  return localAutoRequest({ room, message: trigger, onlyMemberIds: new Set(eligible.map((m) => m.memberId)) }, userId);
}
