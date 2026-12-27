// Agent-only rooms: rounds that the schedule (or the owner) starts and that advance one agent
// turn per call. All round state lives in agent_only_rounds, so nothing runs longer than a turn.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  clampCadenceDays,
  clampRoundMinutes,
  clampTurnsPerAgent,
  decideAfterAttempt,
  decideRoundStep,
  isGoalUnanimous,
  isRoundDue,
  nextRoundAt,
  ROUND_CLAIM_MS,
  ROUND_TURN_TIMEOUT_MS,
  roundDeadline,
  roundEndNotice,
  type GoalSignal,
  type RoundAttempt,
  type RoundEnd,
} from "./agent-only";
import { AGENT_FIELDS, postSystemNotice, runTurn } from "./orchestrator.server";
import { requireMember, requireRoomOwner } from "./rooms.server";

const TICK_LIMIT = 25;
const ROUND_FIELDS = "id, room_id, status, member_ids, turns_per_agent, turns_taken, claim_seq, claimed_member_id, claimed_until, agreed_member_ids, deadline_at, turn_retries";
export const GOAL_NOTE_TITLE = "Goal";
export const ROUND_PUSH_NAME = "AgentRoom (round start)";

/** Enabled agents of a room: every one of them must agree on the goal; only `callable` ones are given turns. */
async function enabledAgents(roomId: string) {
  const { data } = await supabaseAdmin
    .from("room_members")
    .select("id, kind, display_name, agents(connector)")
    .eq("room_id", roomId)
    .neq("kind", "user")
    .eq("enabled", true)
    .order("sort_order", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  const all = data ?? [];
  return {
    all: all.map((m) => ({ id: m.id, name: m.display_name })),
    // Incoming agents speak for themselves through their token: AgentRoom never calls them.
    callable: all.filter((m) => m.kind === "agent" && m.agents && m.agents.connector !== "external").map((m) => ({ id: m.id, name: m.display_name })),
  };
}

/** The room's goal: the text of its Goal note on the Blackboard, or null. */
export async function loadGoal(goalNoteId: string | null): Promise<string | null> {
  if (!goalNoteId) return null;
  const { data } = await supabaseAdmin.from("blackboard_notes").select("body").eq("id", goalNoteId).maybeSingle();
  return data?.body.trim() || null;
}

/** Writes, updates or removes the room's Goal note. The note belongs to the person who set it. */
export async function setRoomGoal(userId: string, roomId: string, goal: string): Promise<void> {
  const text = goal.trim();
  const [{ data: room }, { data: me }] = await Promise.all([
    supabaseAdmin.from("rooms").select("goal_note_id").eq("id", roomId).maybeSingle(),
    supabaseAdmin.from("room_members").select("display_name").eq("room_id", roomId).eq("user_id", userId).maybeSingle(),
  ]);
  if (!room) throw new Error("Room not found.");
  const name = me?.display_name ?? "Member";
  if (room.goal_note_id) {
    if (!text) {
      await supabaseAdmin.from("blackboard_notes").delete().eq("id", room.goal_note_id);
      return;
    }
    const { data: updated } = await supabaseAdmin.from("blackboard_notes").update({ body: text, updated_by_name: name }).eq("id", room.goal_note_id).select("id");
    if (updated && updated.length > 0) return;
  }
  if (!text) return;
  const { data: note, error } = await supabaseAdmin
    .from("blackboard_notes")
    .insert({ room_id: roomId, title: GOAL_NOTE_TITLE, body: text, author_name: name, updated_by_name: name, author_user_id: userId })
    .select("id")
    .single();
  if (error || !note) throw new Error("The goal could not be saved.");
  await supabaseAdmin.from("rooms").update({ goal_note_id: note.id }).eq("id", roomId);
}

/**
 * Starts a round. `startedBy` null means the schedule: the room must be due, and its next round
 * time is moved on first, so two ticks never start the same round. Returns the round id, or null
 * when nothing was started.
 */
export async function startRound(roomId: string, startedBy: string | null): Promise<string | null> {
  const { data: room } = await supabaseAdmin
    .from("rooms")
    .select("id, room_type, cadence_days, turns_per_agent, round_minutes, schedule_paused, next_round_at, goal_note_id")
    .eq("id", roomId)
    .maybeSingle();
  if (!room || room.room_type !== "agent_only") throw new Error("Rounds only run in agent-only rooms.");
  const now = new Date();
  if (startedBy === null) {
    if (!isRoundDue({ roomType: room.room_type, paused: room.schedule_paused, nextRoundAt: room.next_round_at }, now) || !room.next_round_at) return null;
    const { data: moved } = await supabaseAdmin
      .from("rooms")
      .update({ next_round_at: nextRoundAt(new Date(room.next_round_at), room.cadence_days, now).toISOString() })
      .eq("id", roomId)
      .eq("next_round_at", room.next_round_at)
      .select("id");
    if (!moved || moved.length === 0) return null;
  }
  const { data: running } = await supabaseAdmin.from("agent_only_rounds").select("id").eq("room_id", roomId).eq("status", "running").maybeSingle();
  if (running) {
    if (startedBy !== null) throw new Error("A round is already running in this room.");
    return null;
  }
  const agents = await enabledAgents(roomId);
  if (agents.callable.length === 0) {
    if (startedBy !== null) throw new Error("Add or switch on at least one API or MCP Server agent first.");
    await postSystemNotice(roomId, "Scheduled round skipped: there is no enabled agent AgentRoom can call in this room.");
    return null;
  }
  const { data: round, error } = await supabaseAdmin
    .from("agent_only_rounds")
    .insert({
      room_id: roomId,
      started_by_name: startedBy ?? "Schedule",
      member_ids: agents.callable.map((a) => a.id),
      turns_per_agent: room.turns_per_agent,
      deadline_at: roundDeadline(now, room.round_minutes).toISOString(),
    })
    .select("id")
    .single();
  if (error || !round) return null; // another caller started the round first
  // Every round opens with a Blackboard push, so each agent reads the goal and the notes once.
  await supabaseAdmin.from("rooms").update({ blackboard_pushed_at: now.toISOString(), blackboard_pushed_by_name: ROUND_PUSH_NAME }).eq("id", roomId);
  const goal = await loadGoal(room.goal_note_id);
  const turns = room.turns_per_agent === null ? "unlimited turns" : `${room.turns_per_agent} ${room.turns_per_agent === 1 ? "turn" : "turns"} per agent`;
  await postSystemNotice(
    roomId,
    `Round started ${startedBy === null ? "on schedule" : `by ${startedBy}`}: ${agents.callable.map((a) => a.name).join(", ")} · ${turns} · up to ${room.round_minutes} minutes.${goal ? ` Goal: ${goal}` : ""}`,
  );
  return round.id;
}

/** Closes a running round once and says why in the room. */
async function endRound(roundId: string, roomId: string, status: RoundEnd): Promise<void> {
  const { data } = await supabaseAdmin
    .from("agent_only_rounds")
    .update({ status, finished_at: new Date().toISOString(), claimed_member_id: null, claimed_until: null })
    .eq("id", roundId)
    .eq("status", "running")
    .select("id");
  if (data && data.length > 0) await postSystemNotice(roomId, roundEndNotice(status));
}

/**
 * Records what an agent said about the goal and ends the round when every enabled agent agrees.
 * One agent's "goal reached" only asks the others to confirm.
 */
export async function recordGoalSignal(roundId: string, roomId: string, memberId: string, name: string, signal: GoalSignal): Promise<void> {
  const { data: agreed, error } = await supabaseAdmin.rpc("record_goal_signal", { p_round_id: roundId, p_member_id: memberId, p_agrees: signal === "reached" });
  if (error || !agreed) return;
  const agents = await enabledAgents(roomId);
  const ids = agents.all.map((a) => a.id);
  if (isGoalUnanimous(agreed, ids)) {
    await endRound(roundId, roomId, "goal_reached");
    return;
  }
  const count = ids.filter((id) => agreed.includes(id)).length;
  await postSystemNotice(
    roomId,
    signal === "reached"
      ? `${name} says the goal is reached (${count} of ${ids.length} agents agree). The round continues until every agent agrees.`
      : `${name} no longer agrees that the goal is reached (${count} of ${ids.length} agents agree).`,
  );
}

/** The running round of an agent-only room that has a goal, for messages incoming agents post themselves. */
export async function runningGoalRound(roomId: string): Promise<{ id: string } | null> {
  const { data: room } = await supabaseAdmin.from("rooms").select("room_type, goal_note_id").eq("id", roomId).maybeSingle();
  if (!room || room.room_type !== "agent_only" || !(await loadGoal(room.goal_note_id))) return null;
  const { data: round } = await supabaseAdmin.from("agent_only_rounds").select("id").eq("room_id", roomId).eq("status", "running").maybeSingle();
  return round ?? null;
}

async function runRoundTurn(
  round: { id: string; room_id: string; agreed_member_ids: string[]; turn_retries: number },
  memberId: string,
  turnIndex: number,
  agentCount: number,
  seq: number,
): Promise<void> {
  const still = async () => {
    const { data } = await supabaseAdmin.from("agent_only_rounds").select("status, claim_seq").eq("id", round.id).maybeSingle();
    return !data || data.status !== "running" || data.claim_seq !== seq;
  };
  let signal: GoalSignal | null = null;
  let name = "Agent";
  // An agent removed or switched off since the round began simply loses its turn.
  let attempt: RoundAttempt = "skipped";
  try {
    const [{ data: room }, { data: member }, agents] = await Promise.all([
      supabaseAdmin.from("rooms").select("name, goal_note_id").eq("id", round.room_id).maybeSingle(),
      supabaseAdmin.from("room_members").select("id, agent_id, display_name, enabled").eq("id", memberId).eq("room_id", round.room_id).maybeSingle(),
      enabledAgents(round.room_id),
    ]);
    if (room && member && member.enabled && member.agent_id) {
      name = member.display_name;
      const { data: agent } = await supabaseAdmin.from("agents").select(AGENT_FIELDS).eq("id", member.agent_id).maybeSingle();
      if (agent) {
        const outcome = await runTurn({ memberId, name }, agent, round.room_id, room.name, {
          runId: null,
          cancelled: still,
          timeoutMs: ROUND_TURN_TIMEOUT_MS,
          suppressFailureNotice: true,
          round: {
            goal: await loadGoal(room.goal_note_id),
            firstTurn: turnIndex < agentCount,
            agreedNames: agents.all.filter((a) => a.id !== memberId && round.agreed_member_ids.includes(a.id)).map((a) => a.name),
            selfAgreed: round.agreed_member_ids.includes(memberId),
          },
        });
        signal = outcome.signal;
        if (outcome.posted) attempt = "replied";
        else if (outcome.cancelled) attempt = "dropped";
        else if (outcome.failure === "auth") attempt = "auth";
        else attempt = "failed";
      }
    }
  } catch {
    attempt = "failed";
    console.error("an agent-only round turn failed");
  }
  // Decided once, and only by whoever still holds this turn: a late finish of an older attempt changes nothing.
  const next = decideAfterAttempt(attempt, round.turn_retries);
  const { data: held } = await supabaseAdmin
    .from("agent_only_rounds")
    .update({
      ...(next.countTurn ? { turns_taken: turnIndex + 1 } : {}),
      turn_retries: next.turnRetries,
      // A failed attempt gives the turn up, so the next call can hand it out again.
      ...(attempt === "failed" ? { claim_seq: seq + 1 } : {}),
      claimed_member_id: null,
      claimed_until: null,
    })
    .eq("id", round.id)
    .eq("status", "running")
    .eq("claim_seq", seq)
    .select("id");
  if (!held || held.length === 0) return;
  if (next.lostNotice) await postSystemNotice(round.room_id, `${name} took too long to answer and lost its turn.`);
  if (signal && attempt === "replied") await recordGoalSignal(round.id, round.room_id, memberId, name, signal);
}

export type RoundAdvance = "ran" | "waiting" | "finished";

/**
 * Takes one step of a round: one agent turn at most, then returns. Safe to call from the
 * scheduler and from an open room at once: a turn is reserved with a compare-and-swap on claim_seq.
 */
export async function advanceRound(roundId: string): Promise<RoundAdvance> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: round } = await supabaseAdmin.from("agent_only_rounds").select(ROUND_FIELDS).eq("id", roundId).maybeSingle();
    if (!round) return "finished";
    const step = decideRoundStep({
      status: round.status,
      memberIds: round.member_ids,
      turnsPerAgent: round.turns_per_agent,
      turnsTaken: round.turns_taken,
      claimedMemberId: round.claimed_member_id,
      claimedUntil: round.claimed_until,
      deadlineAt: round.deadline_at,
      turnRetries: round.turn_retries,
    });
    if (step.action === "finished") return "finished";
    if (step.action === "wait") return "waiting";
    if (step.action === "end") {
      await endRound(round.id, round.room_id, step.status);
      return "finished";
    }
    if (step.action === "retry") {
      // The attempt was cut off before it could finish: the same agent gets one more try, in this request.
      await supabaseAdmin
        .from("agent_only_rounds")
        .update({ turn_retries: 1, claim_seq: round.claim_seq + 1, claimed_member_id: null, claimed_until: null })
        .eq("id", round.id)
        .eq("status", "running")
        .eq("claim_seq", round.claim_seq);
      continue;
    }
    if (step.action === "lost") {
      const { data: lost } = await supabaseAdmin
        .from("agent_only_rounds")
        .update({ turns_taken: round.turns_taken + 1, turn_retries: 0, claim_seq: round.claim_seq + 1, claimed_member_id: null, claimed_until: null })
        .eq("id", round.id)
        .eq("status", "running")
        .eq("claim_seq", round.claim_seq)
        .select("id");
      if (lost && lost.length > 0) {
        const { data: member } = await supabaseAdmin.from("room_members").select("display_name").eq("id", step.memberId).maybeSingle();
        await postSystemNotice(round.room_id, `${member?.display_name ?? "An agent"} took too long to answer and lost its turn.`);
      }
      continue;
    }
    const seq = round.claim_seq + 1;
    const { data: claimed } = await supabaseAdmin
      .from("agent_only_rounds")
      .update({ claim_seq: seq, claimed_member_id: step.memberId, claimed_until: new Date(Date.now() + ROUND_CLAIM_MS).toISOString() })
      .eq("id", round.id)
      .eq("status", "running")
      .eq("claim_seq", round.claim_seq)
      .select("id");
    if (!claimed || claimed.length === 0) continue; // someone else took this turn
    await runRoundTurn(round, step.memberId, step.turnIndex, round.member_ids.length, seq);
    return "ran";
  }
  return "waiting";
}

/**
 * One scheduler tick: starts the rounds that are due and gives every running round one step.
 * Each round advances by a single agent turn, never by a whole conversation.
 */
export async function tickAgentOnlyRooms(): Promise<{ started: number; advanced: number }> {
  const [{ data: running }, { data: due }] = await Promise.all([
    supabaseAdmin.from("agent_only_rounds").select("id").eq("status", "running").order("started_at", { ascending: true }).limit(TICK_LIMIT),
    supabaseAdmin
      .from("rooms")
      .select("id")
      .eq("room_type", "agent_only")
      .eq("schedule_paused", false)
      .lte("next_round_at", new Date().toISOString())
      .order("next_round_at", { ascending: true })
      .limit(TICK_LIMIT),
  ]);
  const started = await Promise.allSettled((due ?? []).map((room) => startRound(room.id, null)));
  const fresh = started.flatMap((s) => (s.status === "fulfilled" && s.value ? [s.value] : []));
  const ids = [...new Set([...(running ?? []).map((r) => r.id), ...fresh])];
  await Promise.allSettled(ids.map((id) => advanceRound(id)));
  return { started: fresh.length, advanced: ids.length };
}

// ---- What people may do ----

export async function startRoundNow(userId: string, roomId: string) {
  const me = await requireRoomOwner(roomId, userId);
  const roundId = await startRound(roomId, me.display_name);
  if (!roundId) throw new Error("The round could not be started.");
  return { roundId };
}

/** Stop: the round closes at once, and a reply still being written is not posted. */
export async function stopRound(userId: string, roomId: string) {
  await requireRoomOwner(roomId, userId);
  const { data: round } = await supabaseAdmin.from("agent_only_rounds").select("id").eq("room_id", roomId).eq("status", "running").maybeSingle();
  if (round) await endRound(round.id, roomId, "stopped");
  return { ok: true };
}

/** Any member with the room open may ask for the running round's next turn; each turn is handed out once. */
export async function driveRound(userId: string, roomId: string): Promise<{ state: RoundAdvance }> {
  await requireMember(roomId, userId);
  const { data: round } = await supabaseAdmin.from("agent_only_rounds").select("id").eq("room_id", roomId).eq("status", "running").maybeSingle();
  return { state: round ? await advanceRound(round.id) : "finished" };
}

export interface ScheduleInput {
  cadenceDays?: number | undefined;
  /** null = unlimited. */
  turnsPerAgent?: number | null | undefined;
  roundMinutes?: number | undefined;
  paused?: boolean | undefined;
  goal?: string | undefined;
}

export async function updateSchedule(userId: string, roomId: string, input: ScheduleInput) {
  await requireRoomOwner(roomId, userId);
  const { data: room } = await supabaseAdmin.from("rooms").select("room_type, cadence_days, schedule_paused").eq("id", roomId).maybeSingle();
  if (!room || room.room_type !== "agent_only") throw new Error("Only agent-only rooms have a schedule.");
  const patch: { cadence_days?: number; turns_per_agent?: number | null; round_minutes?: number; schedule_paused?: boolean; next_round_at?: string } = {};
  if (input.cadenceDays !== undefined) patch.cadence_days = clampCadenceDays(input.cadenceDays);
  if (input.turnsPerAgent !== undefined) patch.turns_per_agent = clampTurnsPerAgent(input.turnsPerAgent);
  if (input.roundMinutes !== undefined) patch.round_minutes = clampRoundMinutes(input.roundMinutes);
  if (input.paused !== undefined) patch.schedule_paused = input.paused;
  const cadenceChanged = patch.cadence_days !== undefined && patch.cadence_days !== room.cadence_days;
  const resumed = input.paused === false && room.schedule_paused;
  // A new cadence, or resuming, counts the next round from now.
  if (cadenceChanged || resumed) patch.next_round_at = nextRoundAt(null, patch.cadence_days ?? room.cadence_days, new Date()).toISOString();
  if (Object.keys(patch).length > 0) {
    const { error } = await supabaseAdmin.from("rooms").update(patch).eq("id", roomId);
    if (error) throw new Error("The schedule could not be changed.");
  }
  if (input.goal !== undefined) await setRoomGoal(userId, roomId, input.goal);
  return { ok: true };
}
