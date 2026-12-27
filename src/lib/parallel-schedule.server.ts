// Parallel rooms: the release schedule drawn once per triggering message and read by every
// path that reaches an agent (run turns, webhooks, wait_for_messages). Rules: src/lib/turns.ts.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { drawParallelSchedule, parseReleaseDelays, type ReleaseDelays } from "./turns";

/** How often a held-back turn or webhook checks whether the run was stopped. */
const HOLD_CHECK_MS = 2_000;

/**
 * Draws the schedule for a message about to be saved, so it is stored with the message itself
 * and no reader ever sees the message without it. Null in every room that is not Parallel.
 */
export async function drawReleaseSchedule(roomId: string, message: { senderKind: string; senderMemberId: string | null }): Promise<ReleaseDelays | null> {
  const [{ data: room }, { data: members }] = await Promise.all([
    supabaseAdmin.from("rooms").select("turn_mode, room_type").eq("id", roomId).maybeSingle(),
    supabaseAdmin.from("room_members").select("id, kind, enabled").eq("room_id", roomId),
  ]);
  if (!room) return null;
  return drawParallelSchedule(room, message, members ?? []);
}

export interface ReleaseSchedule {
  delays: ReleaseDelays;
  /** The time the delays count from: the triggering message's. */
  createdAt: string;
  triggerMessageId: string;
}

/**
 * The schedule a saved message is delivered by, or null when it has none (no wait).
 * - Its own, stored when it was saved.
 * - A reply produced by a Parallel run follows the schedule of the message that started the run,
 *   so an agent never hears a reply before its own release for that message.
 * - A triggering message saved without one (a path that did not draw it) gets it now; the
 *   conditional update lets exactly one draw win, and everyone reads the stored result.
 */
export async function releaseScheduleFor(
  message: { id: string; sender_kind: string; sender_member_id: string | null; human_only: boolean; run_id: string | null; created_at: string; release_delays_ms: unknown },
  room: { id: string; turn_mode: string; room_type: string },
): Promise<ReleaseSchedule | null> {
  if (room.turn_mode !== "parallel" || room.room_type === "agent_only") return null;
  const own = parseReleaseDelays(message.release_delays_ms);
  if (own) return { delays: own, createdAt: message.created_at, triggerMessageId: message.id };
  if (message.run_id) {
    const { data: run } = await supabaseAdmin.from("room_runs").select("trigger_message_id, turn_mode").eq("id", message.run_id).maybeSingle();
    if (!run || run.turn_mode !== "parallel") return null;
    const { data: trigger } = await supabaseAdmin.from("messages").select("id, created_at, release_delays_ms").eq("id", run.trigger_message_id).maybeSingle();
    const delays = parseReleaseDelays(trigger?.release_delays_ms);
    return trigger && delays ? { delays, createdAt: trigger.created_at, triggerMessageId: trigger.id } : null;
  }
  const { data: members } = await supabaseAdmin.from("room_members").select("id, kind, enabled").eq("room_id", room.id);
  const drawn = drawParallelSchedule(room, { senderKind: message.sender_kind, senderMemberId: message.sender_member_id, humanOnly: message.human_only }, members ?? []);
  if (!drawn) return null;
  await supabaseAdmin.from("messages").update({ release_delays_ms: drawn }).eq("id", message.id).is("release_delays_ms", null);
  const { data: stored } = await supabaseAdmin.from("messages").select("release_delays_ms").eq("id", message.id).maybeSingle();
  const delays = parseReleaseDelays(stored?.release_delays_ms);
  return delays ? { delays, createdAt: message.created_at, triggerMessageId: message.id } : null;
}

/** True when the replies to this message were stopped (someone pressed Stop on its run). */
export async function repliesStopped(triggerMessageId: string): Promise<boolean> {
  const { data } = await supabaseAdmin.from("room_runs").select("cancel_requested, status").eq("trigger_message_id", triggerMessageId).maybeSingle();
  return Boolean(data && (data.cancel_requested || data.status === "stopped"));
}

/**
 * Waits `waitMs`, checking every couple of seconds whether the work was stopped meanwhile.
 * True when the wait ran out and the caller may go ahead; false when it was stopped.
 */
export async function holdUntilRelease(waitMs: number, stopped: () => Promise<boolean>): Promise<boolean> {
  let left = waitMs;
  while (left > 0) {
    const step = Math.min(left, HOLD_CHECK_MS);
    await new Promise<void>((resolve) => setTimeout(resolve, step));
    left -= step;
    if (await stopped()) return false;
  }
  return true;
}
