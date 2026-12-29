import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { effectiveAppearance } from "./appearance";
import type { RecognitionCandidate } from "./recognition";
import { requireMember } from "./rooms.server";

/**
 * Agents seated in the room that have a non-empty appearance.
 * Saved agents use agents.appearance; room-specific incoming agents use room_members.appearance.
 */
export async function loadRecognitionCandidates(roomId: string): Promise<RecognitionCandidate[]> {
  const { data: members } = await supabaseAdmin
    .from("room_members")
    .select("id, display_name, kind, enabled, agent_id, appearance")
    .eq("room_id", roomId)
    .neq("kind", "user");
  const seated = (members ?? []).filter((m) => m.enabled !== false);
  const agentIds = [
    ...new Set(seated.map((m) => m.agent_id).filter((id): id is string => Boolean(id))),
  ];
  const agents = agentIds.length
    ? ((await supabaseAdmin.from("agents").select("id, mcp_url, appearance").in("id", agentIds))
        .data ?? [])
    : [];
  const byId = new Map(agents.map((a) => [a.id, a]));
  const out: RecognitionCandidate[] = [];
  for (const member of seated) {
    const agent = member.agent_id ? byId.get(member.agent_id) : undefined;
    const appearance = agent
      ? effectiveAppearance(agent.appearance, agent.mcp_url)
      : effectiveAppearance(member.appearance, null);
    if (!appearance) continue;
    const name = member.display_name?.trim();
    if (!name) continue;
    out.push({ memberId: member.id, name, appearance });
  }
  return out;
}

export async function recognitionCandidatesForUser(
  userId: string,
  roomId: string,
): Promise<RecognitionCandidate[]> {
  await requireMember(roomId, userId);
  return loadRecognitionCandidates(roomId);
}
