import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import * as agentOnly from "./agent-only.server";
import * as localTurns from "./local-turns.server";
import { advanceRun, failStaleRuns, localAutoRequestFor, startOrchestration } from "./orchestrator.server";
import { isMuseEmail, MUSE_EMAIL_ERROR } from "./muse";
import * as rooms from "./rooms.server";
import * as summary from "./summary.server";
import * as tokens from "./tokens.server";
import { describeImageWithServerAgent } from "./vision.server";
import { recognitionCandidatesForUser } from "./recognition.server";

const id = z.string().uuid();
const role = z.enum(["companion", "advisor", "specialist"]);
const webhookUrl = z.string().trim().max(2000).nullable();
const webhookSecret = z.string().max(500).nullable();
const webhookTrigger = z.enum(["all", "mention"]);
const avatar = z.string().trim().max(1000).nullable();
const museEmail = z
  .string()
  .trim()
  .max(200)
  .refine((v) => v === "" || isMuseEmail(v), MUSE_EMAIL_ERROR)
  .nullable();

export const createRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        name: z.string().trim().min(1).max(80),
        kind: z.enum(["direct", "group"]),
        agentIds: z.array(id).max(20),
        icon: z.string().max(200).optional(),
        agentOnly: z
          .object({
            cadenceDays: z.number().int().min(1).max(30),
            turnsPerAgent: z.number().int().min(1).max(20).nullable(),
            roundMinutes: z.number().int().min(5).max(60),
            goal: z.string().trim().max(2000).optional(),
          })
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const created = await rooms.createRoom(context.userId, { name: data.name, kind: data.kind, agentIds: data.agentIds, agentOnly: data.agentOnly, icon: data.icon });
    if (data.agentOnly?.goal) await agentOnly.setRoomGoal(context.userId, created.roomId, data.agentOnly.goal);
    return created;
  });

/** Records a Blackboard push: every enabled agent is given the whole Blackboard once, on its next turn. */
export const pushBlackboard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => rooms.pushBlackboard(context.userId, data.roomId));

export const updateRoomSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        roomId: id,
        cadenceDays: z.number().int().min(1).max(30).optional(),
        turnsPerAgent: z.number().int().min(1).max(20).nullable().optional(),
        roundMinutes: z.number().int().min(5).max(60).optional(),
        paused: z.boolean().optional(),
        goal: z.string().trim().max(2000).optional(),
      })
      .parse(d),
  )
  .handler(({ data, context }) =>
    agentOnly.updateSchedule(context.userId, data.roomId, {
      cadenceDays: data.cadenceDays,
      turnsPerAgent: data.turnsPerAgent,
      roundMinutes: data.roundMinutes,
      paused: data.paused,
      goal: data.goal,
    }),
  );

export const startRoundNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => agentOnly.startRoundNow(context.userId, data.roomId));

export const stopRound = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => agentOnly.stopRound(context.userId, data.roomId));

/** Produces one agent turn of the room's running round. The open room calls it; so does the schedule. */
export const runRoundTurn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => agentOnly.driveRound(context.userId, data.roomId));

/** On demand only. Written by an API agent; remote MCP and incoming agents are never asked. */
export const summarizeRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => summary.summarizeRoom(context.userId, data.roomId));

export const createInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => rooms.createInvite(context.userId, data.roomId));

export const deleteRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id, confirmed: z.literal(true) }).parse(d))
  .handler(({ data, context }) => rooms.deleteRoom(context.userId, data.roomId, data.confirmed));

export const revokeInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ inviteId: id }).parse(d))
  .handler(({ data, context }) => rooms.revokeInvite(context.userId, data.inviteId));

export const acceptInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ token: z.string().min(10).max(200) }).parse(d))
  .handler(({ data, context }) => rooms.acceptInvite(context.userId, data.token));

/** Lets an invited person join via a single-use expiring link by choosing their own display name (no login required). */
export const acceptGuestInvite = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ token: z.string().min(10).max(200), displayName: z.string().trim().min(1).max(60) }).parse(d))
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { createGuestProfile } = await import("@/lib/local-db/session.server");
    const { userId, setCookieHeader } = await createGuestProfile(data.displayName);
    const result = await rooms.acceptInvite(userId, data.token);
    setResponseHeader("Set-Cookie", setCookieHeader);
    return result;
  });

export const addAgentToRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id, agentId: id }).parse(d))
  .handler(({ data, context }) => rooms.addAgentToRoom(context.userId, data.roomId, data.agentId));

/** Saves the order of the room's agents, which Sequential mode follows. */
export const reorderRoomAgents = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id, memberIds: z.array(id).min(1).max(200) }).parse(d))
  .handler(({ data, context }) => rooms.reorderRoomAgents(context.userId, data.roomId, data.memberIds));

export const setMemberEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ memberId: id, enabled: z.boolean() }).parse(d))
  .handler(({ data, context }) => rooms.setMemberEnabled(context.userId, data.memberId, data.enabled));

export const removeMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        memberId: id,
        // Needed when this is the last person inside a room that was created as a human room.
        agentOnly: z
          .object({
            cadenceDays: z.number().int().min(1).max(30),
            turnsPerAgent: z.number().int().min(1).max(20).nullable(),
            roundMinutes: z.number().int().min(5).max(60),
          })
          .optional(),
      })
      .parse(d),
  )
  .handler(({ data, context }) => rooms.removeMember(context.userId, data.memberId, data.agentOnly));

/** Steps into the conversation; an agent-only room becomes a human room. */
export const enterRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => rooms.enterRoom(context.userId, data.roomId));

export const sendMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        roomId: id,
        body: z.string().trim().max(8000),
        image: z
          .object({
            dataUrl: z.string().min(30).max(12_000_000),
            description: z.string().trim().min(1).max(4000),
            recognizedMemberIds: z.array(id).max(50).optional(),
          })
          .optional(),
      })
      .refine((v) => v.body.length > 0 || Boolean(v.image), "Write a message or attach an image.")
      .parse(d),
  )
  .handler(({ data, context }) => rooms.sendMessage(context.userId, data.roomId, data.body, data.image));

export const resendRoomParticipants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(async ({ data, context }) => {
    const { resendParticipants } = await import("./room-participants.server");
    return resendParticipants(context.userId, data.roomId);
  });

export const getRoomRecognitionCandidates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => recognitionCandidatesForUser(context.userId, data.roomId));

export const describeRoomImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        roomId: id,
        agentId: id,
        imageDataUrl: z.string().min(30).max(12_000_000),
        userText: z.string().max(4000).optional(),
      })
      .parse(d),
  )
  .handler(({ data, context }) => describeImageWithServerAgent(context.userId, data));

export const orchestrateRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  // autoPicks: ✨ Natural only, the speakers this browser got from the sender's own Local LLM orchestrator.
  .inputValidator((d) => z.object({ roomId: id, messageId: id, autoPicks: z.array(id).max(50).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    await rooms.requireMember(data.roomId, context.userId);
    // Plans the run and returns { started, runId } at once. The open room then asks for
    // the replies one at a time with runNextTurn.
    return startOrchestration({ kind: "user", userId: context.userId }, data.roomId, data.messageId, data.autoPicks);
  });

/**
 * ✨ Natural with a Local LLM orchestrator ("Direct from this browser"): the routing prompt for the
 * sender's own browser to ask the model on their PC. Null when the server decides by itself.
 */
export const getLocalAutoRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id, messageId: id }).parse(d))
  .handler(async ({ data, context }) => {
    await rooms.requireMember(data.roomId, context.userId);
    return localAutoRequestFor(context.userId, data.roomId, data.messageId);
  });

/** The turns waiting for this person's own Local LLM agents in a room they are a member of, each handed out once. */
export const claimLocalTurns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => localTurns.claimLocalTurns(context.userId, data.roomId));

const localNote = z.object({ title: z.string().max(500), body: z.string().max(20000) });

/** The browser's answer for a turn it claimed: the local model's reply, or why there is none. */
export const submitLocalTurn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .union([
        z.object({ turnId: id, text: z.string().trim().min(1).max(40000), note: localNote.optional() }),
        z.object({ turnId: id, error: z.object({ reason: z.enum(["unreachable", "timeout", "error"]), message: z.string().max(500) }) }),
      ])
      .parse(d),
  )
  .handler(({ data, context }) =>
    localTurns.submitLocalTurn(
      context.userId,
      "error" in data ? { turnId: data.turnId, error: data.error } : { turnId: data.turnId, text: data.text, ...(data.note ? { note: data.note } : {}) },
    ),
  );

/** How long one request stays open waiting for an incoming agent's post in a Sequential run. */
const EXTERNAL_TURN_HOLD_MS = 20_000;

/**
 * Produces one agent reply of a run and returns once it is saved. Any member with the room
 * open may call it; each reply is handed out once however many people call.
 */
export const runNextTurn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ runId: id }).parse(d))
  .handler(async ({ data, context }) => {
    const roomId = await rooms.runRoomId(data.runId);
    await rooms.requireMember(roomId, context.userId);
    // While a Sequential run waits for an incoming agent, the request stays open for a while so
    // the next agent starts the moment that agent posts.
    return { state: await advanceRun(data.runId, { holdMs: EXTERNAL_TURN_HOLD_MS }) };
  });

/** Called when a room is opened: clears agent runs that died without finishing. */
export const openRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(async ({ data, context }) => {
    await rooms.requireMember(data.roomId, context.userId);
    await failStaleRuns(data.roomId);
    return { ok: true };
  });

export const updateRoomSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        roomId: id,
        name: z.string().trim().min(1).max(80).optional(),
        turnMode: z.enum(["mentioned", "parallel", "sequential", "auto"]).optional(),
        maxAutoTurns: z.number().int().min(1).max(5).optional(),
        icon: z.string().max(200).nullable().optional(),
        // null = Automatic; leaving it out keeps the saved choice.
        autoOrchestratorAgentId: id.nullable().optional(),
        spontaneousReactions: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
      })
      .parse(d),
  )
  .handler(({ data, context }) =>
    rooms.updateRoomSettings(context.userId, data.roomId, {
      name: data.name,
      turnMode: data.turnMode,
      maxAutoTurns: data.maxAutoTurns,
      icon: data.icon,
      autoOrchestratorAgentId: data.autoOrchestratorAgentId,
      spontaneousReactions: data.spontaneousReactions,
    }),
  );

export const stopRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ runId: id }).parse(d))
  .handler(({ data, context }) => rooms.stopRun(context.userId, data.runId));

export const listRoomTokens = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ roomId: id }).parse(d))
  .handler(({ data, context }) => tokens.listRoomTokens(context.userId, data.roomId));

export const createRoomToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        roomId: id,
        agentName: z.string().trim().min(1).max(60),
        role,
        webhookUrl: webhookUrl.optional(),
        webhookSecret: webhookSecret.optional(),
        webhookTrigger: webhookTrigger.optional(),
        avatar: avatar.optional(),
        appearance: z.string().max(2000).nullable().optional(),
        isMuse: z.boolean().optional(), incomingKind: z.enum(["grokbot", "muse", "other"]).optional(),
        museEmail: museEmail.optional(),
      })
      .parse(d),
  )
  .handler(({ data, context }) => tokens.createRoomToken(context.userId, data));

export const updateRoomTokenWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({ tokenId: id, webhookUrl, webhookSecret: webhookSecret.optional(), webhookTrigger, avatar: avatar.optional(), appearance: z.string().max(2000).nullable().optional(), isMuse: z.boolean().optional(), incomingKind: z.enum(["grokbot", "muse", "other"]).optional(), museEmail: museEmail.optional() })
      .parse(d),
  )
  .handler(({ data, context }) =>
    tokens.updateRoomTokenWebhook(context.userId, data.tokenId, {
      webhookUrl: data.webhookUrl,
      webhookSecret: data.webhookSecret,
      webhookTrigger: data.webhookTrigger,
      avatar: data.avatar,
      appearance: data.appearance,
      isMuse: data.isMuse,
      museEmail: data.museEmail,
      incomingKind: data.incomingKind,
    }),
  );

export const revokeRoomToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ tokenId: id }).parse(d))
  .handler(({ data, context }) => tokens.revokeRoomToken(context.userId, data.tokenId));

export const testRoomTokenWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ tokenId: id }).parse(d))
  .handler(({ data, context }) => tokens.testRoomTokenWebhook(context.userId, data.tokenId));
