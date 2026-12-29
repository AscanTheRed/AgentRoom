// Outbound webhooks: tells external agents about new room messages. Best effort only:
// failures are recorded on the token (never with secrets) and never reach the caller.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decideAutoPlan } from "./auto-mode.server";
import { runInBackground } from "./background.server";
import { decryptJson } from "./crypto.server";
import { wakeSleepingMuse } from "./muse.server";
import { triggersAgents } from "./notices";
import { formatMessageWithImage } from "./vision";
import { activeImageForTrigger, type ActiveImage } from "./image-turn.server";
import { canSeeImageDescription, messageForAgent } from "./image-audience";
import { recognitionSentence } from "./image-recognition";
import { loadAudienceContext } from "./image-audience.server";
import { participantsPayload } from "./room-participants";
import { holdUntilRelease, releaseScheduleFor, repliesStopped } from "./parallel-schedule.server";
import {
  countNonHumanStreak,
  isPushPending,
  loopGuardBlocks,
  mentionedOnlyRoom,
  mentionedSelection,
  mentionScopedRoom,
  mentionTargets,
  normalizeWebhookSecret,
  parallelReleaseWaitMs,
  planWebhookDeliveries,
  sequentialQueue,
  webhookOutcome,
  type WebhookOutcome,
  type WebhookTrigger,
} from "./turns";
import { assertPublicHttpsUrl } from "./url-safety";
import { getPublicUrl } from "./settings.server";

const WEBHOOK_TIMEOUT_MS = 5_000;
const RECENT_MESSAGES_LIMIT = 8;
const RECENT_BODY_LIMIT = 1200;
/** Far above any room's limit (5 rounds times its agents); also the most rows one read returns. */
const STREAK_MAX = 1000;

/**
 * Agent/external messages in a row since the last human message, up to and including `upTo`.
 * The whole streak is counted (up to STREAK_MAX), whatever the room's limit is: the limit is
 * Max rounds times the room's agents, so a short look back would never reach it.
 */
export async function nonHumanStreak(roomId: string, upTo: string): Promise<number> {
  const { data: lastHuman } = await supabaseAdmin
    .from("messages")
    .select("created_at")
    .eq("room_id", roomId)
    .eq("sender_kind", "user")
    .eq("human_only", false)
    .lte("created_at", upTo)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  let query = supabaseAdmin.from("messages").select("sender_kind").eq("room_id", roomId).neq("sender_kind", "system").eq("human_only", false).lte("created_at", upTo);
  if (lastHuman) query = query.gt("created_at", lastHuman.created_at);
  const { data } = await query.order("created_at", { ascending: false }).limit(STREAK_MAX);
  return countNonHumanStreak((data ?? []).map((m) => m.sender_kind).reverse());
}

/** The room's enabled agents (every seat that is not a person): Max rounds is counted across them. */
export async function enabledAgentCount(roomId: string): Promise<number> {
  const { data } = await supabaseAdmin.from("room_members").select("id").eq("room_id", roomId).eq("enabled", true).neq("kind", "user");
  return (data ?? []).length;
}

/** One attempt. Never throws; the outcome carries a short reason that holds no secret. */
async function attempt(rawUrl: string, secretEnc: string | null, payload: string): Promise<WebhookOutcome> {
  let url: URL;
  try {
    url = assertPublicHttpsUrl(rawUrl, "Webhook URL");
  } catch {
    return { ok: false, status: null, error: "invalid URL" };
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secretEnc) {
    let secret: string | null;
    try {
      secret = normalizeWebhookSecret(await decryptJson<string>(secretEnc));
    } catch {
      return { ok: false, status: null, error: "saved secret unreadable" };
    }
    // A header value with line breaks or non-ASCII characters is refused before anything is sent.
    if (secret && !/^[\x20-\x7E]+$/.test(secret)) return { ok: false, status: null, error: "invalid secret" };
    if (secret) headers["Authorization"] = `Bearer ${secret}`;
  }
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: payload,
      redirect: "manual", // a redirect could point at a private address
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    return webhookOutcome({ status: response.status, redirected: response.type === "opaqueredirect" });
  } catch (error) {
    return webhookOutcome({ errorName: error instanceof Error ? error.name : "" });
  }
}

const ROOM_MCP_PATH = "/api/public/room-mcp";

/**
 * The MCP endpoint an external agent should reply to, built from this installation's saved
 * public URL. Null when no public URL is saved, so the webhook leaves `mcp_endpoint` out
 * instead of inventing an address. Trailing slashes are removed so the path is not doubled.
 */
export function mcpEndpointFromPublicUrl(publicUrl: string | null | undefined): string | null {
  const clean = (publicUrl ?? "").trim().replace(/\/+$/, "");
  if (!clean) return null;
  return `${clean}${ROOM_MCP_PATH}`;
}

/** Reads the saved public URL. A failed read omits the field and never stops the webhook. */
async function savedMcpEndpoint(): Promise<string | null> {
  try {
    const { publicUrl, source } = await getPublicUrl();
    if (source === "none") return null;
    return mcpEndpointFromPublicUrl(publicUrl);
  } catch {
    return null;
  }
}

/** Where a webhook's settings live: a per-room token, or a reusable external agent. */
export type WebhookStore = { table: "room_mcp_tokens"; id: string } | { table: "agent_mcp_tokens"; agentId: string };

/** Sends one webhook and records the result on its row. Never throws. */
async function deliver(store: WebhookStore, rawUrl: string, secretEnc: string | null, payload: string): Promise<WebhookOutcome> {
  const outcome = await attempt(rawUrl, secretEnc, payload);
  const result = { last_webhook_at: new Date().toISOString(), last_webhook_status: outcome.status, last_webhook_error: outcome.error };
  try {
    if (store.table === "room_mcp_tokens") await supabaseAdmin.from("room_mcp_tokens").update(result).eq("id", store.id);
    else await supabaseAdmin.from("agent_mcp_tokens").update(result).eq("agent_id", store.agentId);
  } catch {
    // Recording is best effort.
  }
  if (!outcome.ok) console.error("room webhook failed", store.table, outcome.error);
  return outcome;
}

/**
 * `turnMemberId`: a Sequential run has reached this incoming agent's turn, so the message that
 * started the run is announced to that agent alone. Without it, a Sequential queue announces
 * nothing: its incoming agents are told only when their turn comes. `turnId` names that turn in
 * the payload (`turn_id`), so the agent can send it back with its post; without one the field is
 * left out and the payload is exactly as before.
 */
async function dispatch(roomId: string, messageId: string, only: Set<string> | null, turnMemberId: string | null = null, turnId: string | null = null): Promise<void> {
  const [{ data: message }, { data: room }] = await Promise.all([
    supabaseAdmin
      .from("messages")
      .select("id, room_id, seq, sender_kind, human_only, sender_member_id, sender_name, sender_role, body, image_description, image_audience_member_ids, image_recognized_member_ids, mention_member_ids, created_at, run_id, release_delays_ms")
      .eq("id", messageId)
      .maybeSingle(),
    supabaseAdmin.from("rooms").select("id, name, kind, turn_mode, max_auto_turns, room_type, blackboard_pushed_at, blackboard_pushed_by_name").eq("id", roomId).maybeSingle(),
  ]);
  if (!message || !room || message.room_id !== roomId || !triggersAgents(message)) return;
  if (sequentialQueue(room) && turnMemberId === null) return;

  // A turn's announcement was already cleared by the anti-loop guard when its run was planned.
  if (message.sender_kind !== "user" && turnMemberId === null) {
    // In an agent-only room no human resets the streak: the turns AgentRoom itself hands out in a
    // running round are announced, and that round's turn and time limits take the guard's place.
    let roundTurn = false;
    if (room.room_type === "agent_only" && message.sender_kind === "agent") {
      const { data: round } = await supabaseAdmin.from("agent_only_rounds").select("id").eq("room_id", roomId).eq("status", "running").maybeSingle();
      roundTurn = round !== null;
    }
    if (!roundTurn) {
      const [streak, agentCount] = await Promise.all([nonHumanStreak(roomId, message.created_at), enabledAgentCount(roomId)]);
      if (loopGuardBlocks(message.sender_kind, streak, room.max_auto_turns, agentCount)) return;
    }
  }

  const [{ data: tokens }, { data: members }] = await Promise.all([
    supabaseAdmin
      .from("room_mcp_tokens")
      .select("id, member_id, webhook_url, webhook_secret_enc, webhook_trigger, is_muse, incoming_kind, room_members(enabled)")
      .eq("room_id", roomId)
      .is("revoked_at", null)
      .not("webhook_url", "is", null),
    supabaseAdmin.from("room_members").select("id, display_name, kind, agent_id, enabled, blackboard_push_delivered_at").eq("room_id", roomId),
  ]);
  // Reusable external agents sitting in this room, with an active token and a webhook.
  const seats = new Map<string, { memberId: string; enabled: boolean }>();
  for (const m of members ?? []) {
    if (m.kind === "agent" && m.agent_id) seats.set(m.agent_id, { memberId: m.id, enabled: m.enabled });
  }
  const { data: agentTokens } =
    seats.size === 0
      ? { data: [] }
      : await supabaseAdmin
          .from("agent_mcp_tokens")
          .select("agent_id, webhook_url, webhook_secret_enc, webhook_trigger, is_muse, incoming_kind")
          .in("agent_id", [...seats.keys()])
          .is("token_revoked_at", null)
          .not("webhook_url", "is", null);

  const targets: { memberId: string; enabled: boolean; trigger: WebhookTrigger; store: WebhookStore; url: string; secretEnc: string | null }[] = [];
  for (const t of tokens ?? []) {
    // Muse listens on its own. Saved webhook settings stay untouched but are not used.
    if (t.is_muse || t.incoming_kind === "muse") continue;
    targets.push({
      memberId: t.member_id,
      enabled: t.room_members.enabled,
      trigger: t.webhook_trigger === "mention" ? "mention" : "all",
      store: { table: "room_mcp_tokens", id: t.id },
      url: t.webhook_url ?? "",
      secretEnc: t.webhook_secret_enc,
    });
  }
  for (const t of agentTokens ?? []) {
    if (t.is_muse || t.incoming_kind === "muse") continue;
    const seat = seats.get(t.agent_id);
    if (!seat) continue;
    targets.push({
      memberId: seat.memberId,
      enabled: seat.enabled,
      trigger: t.webhook_trigger === "mention" ? "mention" : "all",
      store: { table: "agent_mcp_tokens", agentId: t.agent_id },
      url: t.webhook_url ?? "",
      secretEnc: t.webhook_secret_enc,
    });
  }
  if (targets.length === 0) return;

  // Auto rooms: only the agents the Room Orchestrator chose for this message are told about it.
  // Mentioned only rooms: only the agents the message @mentions.
  const deliveries = planWebhookDeliveries({ senderMemberId: message.sender_member_id, body: message.body }, targets, members ?? []).filter(
    ({ target }) => (only === null || only.has(target.memberId)) && (turnMemberId === null || target.memberId === turnMemberId),
  );

  // One recent-history read per message, shared by every target. A failed read must not stop delivery.
  let recentRows: NonNullable<typeof message>[] = [];
  if (deliveries.length > 0) {
    try {
      let query = supabaseAdmin
        .from("messages")
        .select("id, seq, sender_kind, sender_name, body, image_description, image_audience_member_ids, image_recognized_member_ids, mention_member_ids, created_at")
        .eq("room_id", roomId)
        .eq("human_only", false);
      // Sequential turn announcements carry the message that started the run; the history must
      // still reach the replies posted since then (later turns of round 1 and every round 2+ turn).
      if (turnId === null) query = query.lte("seq", message.seq);
      const { data: recent, error } = await query
        .order("seq", { ascending: false })
        .limit(RECENT_MESSAGES_LIMIT);
      if (!error) {
        recentRows = [...(recent ?? [])].reverse() as NonNullable<typeof message>[];
      }
    } catch {
      // Best effort: send with an empty recent_messages array.
    }
  }

  // A pushed Blackboard rides along once, to each agent that has not been given it yet.
  const delivered = new Map((members ?? []).map((m) => [m.id, m.blackboard_push_delivered_at]));
  const owed = new Set(deliveries.filter(({ target }) => isPushPending(room.blackboard_pushed_at, delivered.get(target.memberId))).map(({ target }) => target.memberId));
  let push: { pushed_at: string | null; pushed_by: string | null; notes: { title: string; body: string; author_name: string }[] } | null = null;
  if (owed.size > 0) {
    const { data: notes } = await supabaseAdmin.from("blackboard_notes").select("title, body, author_name").eq("room_id", roomId).order("updated_at", { ascending: false }).limit(100);
    push = { pushed_at: room.blackboard_pushed_at, pushed_by: room.blackboard_pushed_by_name, notes: notes ?? [] };
  }

  // One read for every target of this message, including webhooks held until their release time.
  const mcpEndpoint = deliveries.length > 0 ? await savedMcpEndpoint() : null;

  // The announced message is the run's trigger, also for later Sequential and Natural turns.
  // Drop the image instruction once a newer human message arrived or this agent already answered.
  const loadImageState = async (): Promise<ActiveImage | null> => {
    if (!message.image_description?.trim() || deliveries.length === 0) return null;
    try {
      return await activeImageForTrigger(roomId, message.id);
    } catch {
      return { message: { sender_name: message.sender_name, body: message.body }, replied: new Set<string>() };
    }
  };
  const initialImageState = await loadImageState();

  const send = async ({ target, mentioned }: (typeof deliveries)[number], delayed = false): Promise<void> => {
    const withPush = push !== null && owed.has(target.memberId);
    const imageState = delayed ? await loadImageState() : initialImageState;
    const audienceCtx = await loadAudienceContext(roomId);
    const seen = messageForAgent(message, target.memberId, audienceCtx);
    const includeImageInstruction =
      imageState !== null &&
      !imageState.replied.has(target.memberId) &&
      canSeeImageDescription(message, target.memberId, audienceCtx);
    const recentMessages = recentRows.map((m) => {
      const viewed = messageForAgent(m, target.memberId, audienceCtx);
      const fullBody = formatMessageWithImage({
        senderName: viewed.sender_name,
        body: viewed.body,
        imageDescription: viewed.image_description,
        includeInstruction: false,
        style: "body",
        recognitionSentence: recognitionSentence(viewed, target.memberId, audienceCtx.members),
      });
      return {
        id: m.id,
        seq: m.seq,
        sender_kind: m.sender_kind,
        sender_name: m.sender_name,
        body: fullBody.length > RECENT_BODY_LIMIT ? `${fullBody.slice(0, RECENT_BODY_LIMIT)}…` : fullBody,
        ...(viewed.image_description ? { image_description: viewed.image_description } : {}),
        created_at: m.created_at,
      };
    });
    const outcome = await deliver(
      target.store,
      target.url,
      target.secretEnc,
      JSON.stringify({
        event: "room.message",
        room_id: room.id,
        room_name: room.name,
        message: {
          id: message.id,
          sender_kind: message.sender_kind,
          sender_name: message.sender_name,
          sender_role: message.sender_role,
          body: formatMessageWithImage({
            senderName: seen.sender_name,
            body: seen.body,
            imageDescription: seen.image_description,
            includeInstruction: includeImageInstruction,
            style: "body",
            recognitionSentence: recognitionSentence(seen, target.memberId, audienceCtx.members),
          }),
          ...(seen.image_description ? { image_description: seen.image_description } : {}),
          created_at: message.created_at,
        },
        mentioned,
        recent_messages: recentMessages,
        ...participantsPayload(audienceCtx),
        ...(turnId ? { turn_id: turnId } : {}),
        ...(withPush ? { blackboard_push: push } : {}),
        ...(mcpEndpoint ? { mcp_endpoint: mcpEndpoint } : {}),
      }),
    );
    if (withPush && outcome.ok) {
      await supabaseAdmin.from("room_members").update({ blackboard_push_delivered_at: new Date().toISOString() }).eq("id", target.memberId);
    }
  };

  // Parallel rooms only: each webhook is held until its agent's release time, drawn once for the
  // triggering message. Every other mode has no schedule, so every webhook goes out at once.
  const schedule = deliveries.length > 0 ? await releaseScheduleFor(message, room) : null;
  const now = Date.now();
  await Promise.allSettled(
    deliveries.map(async (delivery) => {
      const waitMs = schedule ? parallelReleaseWaitMs(schedule.delays, delivery.target.memberId, schedule.createdAt, now) : 0;
      if (waitMs <= 0 || !schedule) return send(delivery);
      // Held deliveries outlive this call, so the sender's request is not kept waiting for them.
      // If the replies to the message are stopped meanwhile, the webhook is not sent.
      runInBackground("held room webhook", async () => {
        if (await holdUntilRelease(waitMs, () => repliesStopped(schedule.triggerMessageId))) await send(delivery);
      });
    }),
  );
}

/**
 * Auto rooms that are not a queue (1:1 rooms) only: asks the Room Orchestrator who replies to
 * this message, records the choice on the message (the run planner reads it) and returns it.
 * Only a person's message gets one; an agent's gets nobody. A ✨ Natural group room never comes
 * here: its choice is made when its run is planned. Null in every other room, where nothing
 * changes. Never throws: when the choice cannot be made, nobody is chosen.
 */
async function autoSelection(roomId: string, messageId: string): Promise<Set<string> | null> {
  try {
    const [{ data: room }, { data: message }] = await Promise.all([
      supabaseAdmin.from("rooms").select("id, name, turn_mode, room_type, max_auto_turns, created_by, auto_orchestrator_agent_id").eq("id", roomId).maybeSingle(),
      supabaseAdmin.from("messages").select("id, room_id, sender_kind, human_only, sender_member_id, body, mention_member_ids, created_at, run_id").eq("id", messageId).maybeSingle(),
    ]);
    if (!room || !message || message.room_id !== roomId || !triggersAgents(message)) return null;
    // Agent-only rooms hand out turns by rounds, whatever their turn mode says.
    if (room.turn_mode !== "auto" || room.room_type === "agent_only") return null;
    let chosen: string[] = [];
    try {
      chosen = (await decideAutoPlan({ room, message })).memberIds;
    } catch (error) {
      console.error("room orchestrator failed", error instanceof Error ? error.name : "unknown error");
    }
    // Replies always run one after the other; the run planner reads the flag.
    await supabaseAdmin.from("messages").update({ auto_reply_member_ids: chosen, auto_replies_parallel: false }).eq("id", messageId);
    return new Set(chosen);
  } catch (error) {
    console.error("room orchestrator check failed", error instanceof Error ? error.name : "unknown error");
    return null;
  }
}

/**
 * Parallel group rooms: when a person's message @mentions enabled agents, only those agents are
 * told about it, whatever their webhook is set to, and only they are woken. The same holds for a
 * reply written in the run that message started. Null when nothing is targeted, so every webhook
 * goes out as before. Never throws: when the mentions cannot be read, nothing is restricted.
 */
async function parallelMentionSelection(roomId: string, messageId: string): Promise<Set<string> | null> {
  try {
    const [{ data: room }, { data: message }, { data: members }] = await Promise.all([
      supabaseAdmin.from("rooms").select("turn_mode, room_type, kind").eq("id", roomId).maybeSingle(),
      supabaseAdmin.from("messages").select("id, room_id, sender_kind, sender_member_id, body, mention_member_ids, run_id").eq("id", messageId).maybeSingle(),
      supabaseAdmin.from("room_members").select("id, display_name, kind, enabled").eq("room_id", roomId),
    ]);
    if (!room || !message || message.room_id !== roomId) return null;
    let source = message;
    if (message.sender_kind !== "user" && message.run_id) {
      const { data: run } = await supabaseAdmin.from("room_runs").select("trigger_message_id").eq("id", message.run_id).maybeSingle();
      if (!run?.trigger_message_id) return null;
      const { data: trigger } = await supabaseAdmin.from("messages").select("id, room_id, sender_kind, sender_member_id, body, mention_member_ids, run_id").eq("id", run.trigger_message_id).maybeSingle();
      if (!trigger) return null;
      source = trigger;
    }
    const targets = mentionTargets(room, source, members ?? []);
    return targets.length > 0 ? new Set(targets) : null;
  } catch (error) {
    console.error("room mention check failed", error instanceof Error ? error.name : "unknown error");
    return null;
  }
}

/**
 * Mentioned only group rooms: the members this message @mentions. They, and nobody else, are
 * told about it, so a message with no mention tells nobody; @everyone tells every enabled agent. Never throws: when the mentions
 * cannot be read, nobody is told.
 */
async function mentionSelection(roomId: string, messageId: string): Promise<Set<string>> {
  try {
    const [{ data: message }, { data: members }] = await Promise.all([
      supabaseAdmin.from("messages").select("room_id, sender_member_id, body, mention_member_ids").eq("id", messageId).maybeSingle(),
      supabaseAdmin.from("room_members").select("id, display_name, kind, enabled").eq("room_id", roomId),
    ]);
    if (!message || message.room_id !== roomId) return new Set();
    return new Set(mentionedSelection(message, members ?? []));
  } catch (error) {
    console.error("room mention check failed", error instanceof Error ? error.name : "unknown error");
    return new Set();
  }
}

/**
 * Notifies the room's external agents about a saved message and waits for the attempts
 * (at most the per-target timeout, all targets at once). Never throws. In a Parallel room the
 * webhooks whose release time has not come yet are sent later, in the background.
 */
export async function dispatchRoomWebhooks(roomId: string, messageId: string): Promise<void> {
  // A queue (Sequential or ✨ Natural group room) tells nobody when a message is saved: no webhook
  // and no wake-up email. Each incoming agent is released when the run reaches its turn
  // (releaseSequentialTurn).
  const { data: queueRoom } = await supabaseAdmin.from("rooms").select("turn_mode, room_type, kind").eq("id", roomId).maybeSingle();
  if (sequentialQueue(queueRoom)) return;
  // Mentioned only: just the @mentioned agents are told, whatever their webhook is set to.
  // @everyone selects every enabled agent there.
  const only = mentionedOnlyRoom(queueRoom)
    ? await mentionSelection(roomId, messageId)
    : mentionScopedRoom(queueRoom)
      ? await parallelMentionSelection(roomId, messageId)
      : await autoSelection(roomId, messageId);
  // A sleeping Muse is woken by email alongside the webhooks; neither waits for or changes the other.
  const waking = wakeSleepingMuse(roomId, messageId, only);
  try {
    await dispatch(roomId, messageId, only);
  } catch (error) {
    console.error("room webhook dispatch failed", error instanceof Error ? error.name : "unknown error");
  }
  await waking;
}

/**
 * A Sequential run has reached an incoming agent's turn: that agent, and nobody else, is told
 * now and with no delay. Its webhook (if it has one) gets the message that started the run, in
 * the usual format plus the turn's `turn_id`, and a sleeping Muse gets its wake-up email. A listening agent is released by
 * wait_for_messages reading the run itself. Never throws.
 */
export async function releaseSequentialTurn(roomId: string, triggerMessageId: string, memberId: string, turnId: string | null = null): Promise<void> {
  // The wake-up email is a bare signal: it never carries the turn's identifier or any room content.
  const waking = wakeSleepingMuse(roomId, triggerMessageId, new Set([memberId]));
  try {
    await dispatch(roomId, triggerMessageId, null, memberId, turnId);
  } catch (error) {
    console.error("sequential turn webhook failed", error instanceof Error ? error.name : "unknown error");
  }
  await waking;
}

/** Sends a test event with the same headers as a real delivery. A reusable agent's test names no room. */
export async function sendTestWebhook(
  store: WebhookStore,
  hook: { webhook_url: string; webhook_secret_enc: string | null },
  roomId: string | null,
): Promise<WebhookOutcome> {
  const { data: room } = roomId ? await supabaseAdmin.from("rooms").select("id, name").eq("id", roomId).maybeSingle() : { data: null };
  const mcpEndpoint = await savedMcpEndpoint();
  return deliver(
    store,
    hook.webhook_url,
    hook.webhook_secret_enc,
    JSON.stringify({
      event: "room.webhook_test",
      room_id: roomId,
      room_name: room?.name ?? "",
      message: { sender_kind: "system", body: "Webhook test from AgentRoom" },
      ...(mcpEndpoint ? { mcp_endpoint: mcpEndpoint } : {}),
    }),
  );
}
