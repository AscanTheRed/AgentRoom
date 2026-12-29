// The Summary button. Only API agents (connector openai_compatible) are ever asked: a remote MCP
// companion keeps its own memory, and a summary request must never end up in it.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { AdapterError } from "./adapter-error";
import { loadSecrets } from "./agent-secrets.server";
import { callOpenAiCompatible } from "./openai-adapter.server";
import { DEFAULT_BASE_URL } from "./orchestrator.server";
import { isRoomOwner } from "./permissions";
import { requireMember } from "./rooms.server";
import { buildRoomSummaryPrompt, pickSummaryAgent, type SummaryResult } from "./summary";
import { formatMessageWithImage } from "./vision";
import { recognitionSentence } from "./image-recognition";
import { messagesForAgent } from "./image-audience";
import { loadAudienceContext } from "./image-audience.server";

const ROOM_MESSAGE_LIMIT = 400;
const AGENT_FIELDS = "id, name, connector, base_url, model";

interface ApiAgent {
  id: string;
  name: string;
  connector: string;
  base_url: string | null;
  model: string | null;
}

const NO_AGENT: SummaryResult = { ok: false, reason: "no_api_agent", detail: "No API agent is available to write the summary." };

const NO_ROOM_AGENT: SummaryResult = {
  ok: false,
  reason: "no_room_api_agent",
  detail: "This room has no API agent to write the summary. Only the room owner's own API agents can step in, so its content is never sent to a service the owner did not choose.",
};

async function ask(agent: ApiAgent | null, prompt: { system: string; user: string }): Promise<SummaryResult> {
  if (!agent) return NO_AGENT;
  const secrets = await loadSecrets(agent.id);
  // No saved key is fine for a server that needs none (a local model behind a tunnel): the call then carries no Authorization header.
  if (!agent.model) return { ok: false, reason: "failed", detail: `${agent.name} has no model saved.` };
  try {
    const reply = await callOpenAiCompatible({
      baseUrl: agent.base_url || DEFAULT_BASE_URL,
      model: agent.model,
      apiKey: secrets.apiKey,
      // The agent's own persona is left out: a summary must be neutral.
      systemPrompt: null,
      prompt,
      allowBlackboard: false,
    });
    return { ok: true, summary: reply.text, agentName: agent.name };
  } catch (error) {
    return { ok: false, reason: "failed", detail: `${agent.name} could not write the summary: ${error instanceof AdapterError ? error.message : "something went wrong"}.` };
  }
}

async function ownApiAgents(userId: string): Promise<ApiAgent[]> {
  const { data } = await supabaseAdmin.from("agents").select(AGENT_FIELDS).eq("owner_id", userId).eq("connector", "openai_compatible").order("created_at", { ascending: true });
  return data ?? [];
}

export async function summarizeRoom(userId: string, roomId: string): Promise<SummaryResult> {
  await requireMember(roomId, userId);
  const [{ data: room }, { data: seats }, { data: recent }, { data: notes }, own] = await Promise.all([
    supabaseAdmin.from("rooms").select("name, created_by").eq("id", roomId).maybeSingle(),
    supabaseAdmin.from("room_members").select("agent_id").eq("room_id", roomId).eq("kind", "agent").eq("enabled", true).order("created_at", { ascending: true }),
    supabaseAdmin
      .from("messages")
      .select("sender_name, sender_kind, body, image_description, image_audience_member_ids, image_recognized_member_ids, mention_member_ids")
      .eq("room_id", roomId)
      .neq("sender_kind", "system")
      .eq("human_only", false)
      .order("created_at", { ascending: false })
      .limit(ROOM_MESSAGE_LIMIT),
    supabaseAdmin.from("blackboard_notes").select("title, body, author_name").eq("room_id", roomId).order("updated_at", { ascending: false }).limit(50),
    ownApiAgents(userId),
  ]);
  if (!room) throw new Error("Room not found.");
  const agentIds = (seats ?? []).flatMap((s) => (s.agent_id ? [s.agent_id] : []));
  const { data: inRoom } =
    agentIds.length === 0 ? { data: [] as ApiAgent[] } : await supabaseAdmin.from("agents").select(AGENT_FIELDS).in("id", agentIds).eq("connector", "openai_compatible");
  const summaryAudience = await loadAudienceContext(roomId);
  const prompt = buildRoomSummaryPrompt({
    roomName: room.name,
    messages: messagesForAgent([...(recent ?? [])].reverse(), null, summaryAudience).map((m) => ({
      senderName: m.sender_name,
      senderKind: m.sender_kind,
      body: formatMessageWithImage({
        senderName: m.sender_name,
        body: m.body,
        imageDescription: m.image_description,
        includeInstruction: false,
        style: "body",
        recognitionSentence: recognitionSentence(m, null, summaryAudience.members),
      }),
    })),
    notes: (notes ?? []).map((n) => ({ title: n.title, body: n.body, authorName: n.author_name })),
  });
  // Room content goes only to an API agent already sitting in the room, or to the owner's own.
  const isOwner = isRoomOwner(room, userId);
  const agent = pickSummaryAgent(inRoom ?? [], own, isOwner);
  if (!agent && !isOwner) return NO_ROOM_AGENT;
  return ask(agent, prompt);
}
