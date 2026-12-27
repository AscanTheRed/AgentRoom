// Applies a room-type switch decided by the pure rules in room-type.ts. Each switch is one
// conditional update, so two people entering or leaving at once convert the room only once.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { AgentOnlyPatch, EnterPlan } from "./room-type";

/** Agent-only → human: the schedule stops and a running round is closed. Saved settings stay. */
export async function switchToHuman(roomId: string, plan: EnterPlan): Promise<boolean> {
  if (!plan.becomesHuman || !plan.roomPatch) return false;
  const { data } = await supabaseAdmin.from("rooms").update(plan.roomPatch).eq("id", roomId).eq("room_type", "agent_only").select("id");
  if (!data || data.length === 0) return false;
  if (plan.stopRound) {
    await supabaseAdmin
      .from("agent_only_rounds")
      .update({ status: "stopped", finished_at: new Date().toISOString(), claimed_member_id: null, claimed_until: null })
      .eq("room_id", roomId)
      .eq("status", "running");
  }
  return true;
}

/** Human → agent-only: the schedule starts counting from now and replies still being produced are dropped. */
export async function switchToAgentOnly(roomId: string, patch: AgentOnlyPatch): Promise<boolean> {
  const { data } = await supabaseAdmin.from("rooms").update(patch).eq("id", roomId).eq("room_type", "human").select("id");
  if (!data || data.length === 0) return false;
  await supabaseAdmin
    .from("room_runs")
    .update({ status: "stopped", cancel_requested: true, active_member_ids: [], finished_at: new Date().toISOString() })
    .eq("room_id", roomId)
    .eq("status", "running");
  return true;
}
