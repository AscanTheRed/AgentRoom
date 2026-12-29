// The Room Orchestrator of a Natural ("auto") room: asks an API agent of the room, or a saved API agent of
// the room's owner, which agents reply to a person's message, and in what order. Rules and fallback live in ./auto-mode.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadSecrets } from "./agent-secrets.server";
import { formatMessageWithImage } from "./vision";
import { recognitionSentence } from "./image-recognition";
import { messagesForAgent, restrictedAudience } from "./image-audience";
import { loadAudienceContext } from "./image-audience.server";
import {
  AUTO_CONTEXT_MESSAGES,
  AUTO_MAX_ATTEMPTS,
  AUTO_MIN_ATTEMPT_MS,
  AUTO_TIMEOUT_MS,
  ORCHESTRATOR_CONNECTORS,
  browserOrchestrator,
  buildAutoPrompt,
  orchestratorAgents,
  orchestratorsToAsk,
  parseAutoDecision,
  planAskEveryone,
  planAutoDecision,
  prioritizeRecognized,
  type AutoPlan,
  serverOrchestrators,
  type AutoCandidate,
  type AutoMessage,
  type OrchestratorAgent,
} from "./auto-mode";
import type { LocalAutoRequest } from "./local-llm";
import { callOpenAiCompatible, DEFAULT_BASE_URL } from "./openai-adapter.server";
import { sequentialFallbackNotice } from "./notices";
import { extractMentions, mentionsEveryone } from "./turns";

export interface AutoDecisionInput {
  room: { id: string; name: string; created_by: string; auto_orchestrator_agent_id?: string | null };
  message: { id?: string; sender_kind: string; sender_member_id: string | null; body: string; mention_member_ids: string[]; created_at: string };
  /** When given, only these seats may be chosen: the ones that can take a planned turn for this message. */
  onlyMemberIds?: ReadonlySet<string>;
  /**
   * What the sender's own browser got from the Local LLM orchestrator on their PC. Used only when
   * that agent really is the orchestrator asked first and belongs to this person; otherwise ignored.
   */
  browserPicks?: { userId: string; memberIds: string[] } | undefined;
}

interface ApiAgent extends OrchestratorAgent {
  name: string;
  base_url: string | null;
}
const AGENT_FIELDS = "id, owner_id, name, connector, base_url, model, created_at";

/** A plan, with the line people are shown when this turn fell back to Sequential. */
export interface AutoDecision extends AutoPlan {
  fallbackNotice?: string;
}

/**
 * The orchestrator's picks, or null when no usable model answered with valid JSON in time. The
 * models are tried in the order given, within one shared time limit. One saved without an API key
 * (a local model behind a tunnel) is called without an Authorization header, never skipped.
 */
async function askOrchestrator(apiAgents: ApiAgent[], roomName: string, candidates: AutoCandidate[], messages: AutoMessage[]): Promise<string[] | null> {
  const deadline = Date.now() + AUTO_TIMEOUT_MS;
  let attempts = 0;
  for (const agent of apiAgents) {
    const left = deadline - Date.now();
    if (!agent.model || attempts >= AUTO_MAX_ATTEMPTS || left < AUTO_MIN_ATTEMPT_MS) continue;
    try {
      const secrets = await loadSecrets(agent.id);
      attempts += 1;
      const reply = await callOpenAiCompatible({
        baseUrl: agent.base_url || DEFAULT_BASE_URL,
        model: agent.model,
        apiKey: secrets.apiKey,
        // Neutral: the agent's own persona plays no part in choosing who speaks.
        systemPrompt: null,
        prompt: buildAutoPrompt({ roomName, candidates, messages }),
        allowBlackboard: false,
        timeoutMs: left,
      });
      const picks = parseAutoDecision(reply.text, candidates);
      if (picks) return picks;
    } catch {
      // This model failed: the next one in the list is tried, else this turn falls back to Sequential.
    }
  }
  return null;
}

interface AutoContext {
  candidates: AutoCandidate[];
  history: AutoMessage[];
  mentionedIds: string[];
  /** Agents recognized in this message's image who may be chosen. Empty when none. For a restricted image, only recognized agents inside its audience. */
  recognizedIds: string[];
  /** The models asked for this message: only the owner's chosen one, or the Automatic order. */
  orchestrators: ApiAgent[];
  /** Whether the room has a chosen orchestrator: then nobody else is ever asked. */
  explicit: boolean;
}

/**
 * Everything a decision needs. `plan` is set when no model is asked at all: an agent's message,
 * nobody to choose from, @everyone or explicit @mentions.
 */
async function loadAutoContext(input: AutoDecisionInput): Promise<{ plan: AutoPlan } | { context: AutoContext }> {
  const nobody: AutoPlan = { memberIds: [], together: false };
  const { room, message } = input;
  if (message.sender_kind !== "user") return { plan: nobody };
  const { data: members } = await supabaseAdmin
    .from("room_members")
    .select("id, agent_id, display_name, role, kind")
    .eq("room_id", room.id)
    .eq("enabled", true)
    .neq("kind", "user")
    // The saved room order: @everyone and @mentions answer in it.
    .order("sort_order", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  const seats = members ?? [];
  const others = seats.filter((m) => m.id !== message.sender_member_id && (input.onlyMemberIds === undefined || input.onlyMemberIds.has(m.id)));
  if (others.length === 0) return { plan: nobody };
  const base: AutoCandidate[] = others.map((m) => ({ memberId: m.id, name: m.display_name, role: m.role }));
  // @everyone: all of them, in room order, no model asked.
  if (mentionsEveryone(message.body)) return { plan: planAskEveryone(base) };
  const mentionedIds = [...message.mention_member_ids, ...extractMentions(message.body, others)];
  // @mentioned agents are the whole answer: the model is not asked.
  if (base.some((c) => mentionedIds.includes(c.memberId))) return { plan: planAutoDecision({ candidates: base, mentionedIds, senderKind: message.sender_kind, llm: null }) };

  const { data: recent } = await supabaseAdmin
    .from("messages")
    .select("id, sender_name, sender_kind, sender_member_id, body, image_description, image_audience_member_ids, image_recognized_member_ids, mention_member_ids")
    .eq("room_id", room.id)
    .neq("sender_kind", "system")
    .eq("human_only", false)
    .lte("created_at", message.created_at)
    .order("created_at", { ascending: false })
    .limit(AUTO_CONTEXT_MESSAGES);
  const audienceCtx = await loadAudienceContext(room.id);
  const history = messagesForAgent([...(recent ?? [])].reverse(), null, audienceCtx);
  // How much each agent has said lately: the orchestrator favors the quieter ones.
  const spoken = new Map<string, number>();
  for (const m of history) {
    if (m.sender_member_id) spoken.set(m.sender_member_id, (spoken.get(m.sender_member_id) ?? 0) + 1);
  }
  const candidates: AutoCandidate[] = base.map((c) => ({ ...c, recentMessages: spoken.get(c.memberId) ?? 0 }));
  const agentIds = seats.flatMap((m) => (m.agent_id ? [m.agent_id] : []));
  const [{ data: agentRows }, { data: saved }] = await Promise.all([
    agentIds.length === 0 ? Promise.resolve({ data: [] as ApiAgent[] }) : supabaseAdmin.from("agents").select(AGENT_FIELDS).in("id", agentIds),
    // The owner's saved API and Local LLM agents stand in when the room has none (or its own fails).
    // They only decide: they are not members, never speak and are never added to the room.
    supabaseAdmin.from("agents").select(AGENT_FIELDS).eq("owner_id", room.created_by).in("connector", ORCHESTRATOR_CONNECTORS).order("created_at", { ascending: true }),
  ]);
  const agents = new Map((agentRows ?? []).map((a) => [a.id, a]));
  const inRoom = seats.flatMap((m) => {
    const agent = m.agent_id ? agents.get(m.agent_id) : undefined;
    return agent ? [agent] : [];
  });
  // A chosen orchestrator is the only one asked; without a choice this is the Automatic order.
  const asked = orchestratorsToAsk(orchestratorAgents(inRoom, saved ?? [], room.created_by), room.auto_orchestrator_agent_id);
  const triggerRow = message.id ? (recent ?? []).find((row) => row.id === message.id) : (recent ?? [])[0];
  const allowed = new Set(candidates.map((c) => c.memberId));
  let recognizedIds: string[] = [];
  if (triggerRow?.image_description?.trim() && Array.isArray(triggerRow.image_recognized_member_ids)) {
    const audience = restrictedAudience(triggerRow, audienceCtx);
    recognizedIds = triggerRow.image_recognized_member_ids.filter((id) => allowed.has(id) && (audience === null || audience.includes(id)));
  }
  return {
    context: {
      candidates,
      history: history.map((m) => ({
        senderName: m.sender_name,
        senderKind: m.sender_kind,
        body: formatMessageWithImage({
          senderName: m.sender_name,
          body: m.body,
          imageDescription: m.image_description,
          includeInstruction: false,
          style: "body",
          // Shared view: names, never "You". Restricted images already have their description removed.
          recognitionSentence: recognitionSentence(m, null, audienceCtx.members),
        }),
      })),
      mentionedIds,
      recognizedIds,
      orchestrators: asked.agents,
      explicit: asked.explicit,
    },
  };
}

/**
 * The members chosen to reply to a saved message in a Natural ("auto") room, in speaking order;
 * they reply one after the other (`together` is always false).
 * Only a person's message is answered: an agent's or incoming agent's message gets nobody and
 * never reaches the model. @everyone and explicit @mentions are answered without the model;
 * anything else is ONE call to the Room Orchestrator.
 * A room with a chosen orchestrator asks only that agent, never another model in its place.
 * A Local LLM orchestrator ("Direct from this browser") is asked by its owner's browser, which
 * hands its picks in as `browserPicks`; the server never calls it.
 * When nobody gives a usable answer (the chosen one failed or is gone, or every Automatic one
 * failed), the plan is a Sequential fallback for this turn, with the notice people are shown.
 */
export async function decideAutoPlan(input: AutoDecisionInput): Promise<AutoDecision> {
  const loaded = await loadAutoContext(input);
  if ("plan" in loaded) return loaded.plan;
  const { candidates, history, mentionedIds, recognizedIds, orchestrators, explicit } = loaded.context;
  const known = new Set(candidates.map((c) => c.memberId));
  // Picks from a browser count only when that person's own Local LLM agent is the one asked first.
  const trusted = input.browserPicks && browserOrchestrator(orchestrators, input.browserPicks.userId) ? input.browserPicks.memberIds.filter((id) => known.has(id)) : [];
  const llm = trusted.length > 0 ? [...new Set(trusted)] : await askOrchestrator(serverOrchestrators(orchestrators), input.room.name, candidates, history);
  const plan = planAutoDecision({ candidates, mentionedIds, senderKind: input.message.sender_kind, llm });
  if (!plan.fallback && plan.memberIds.length > 0 && recognizedIds.length > 0 && mentionedIds.length === 0) {
    return { ...plan, memberIds: prioritizeRecognized(plan.memberIds, recognizedIds, new Set(candidates.map((c) => c.memberId))) };
  }
  if (!plan.fallback) return plan;
  console.warn("room orchestrator unavailable, Sequential fallback for this turn", input.room.id);
  return { ...plan, fallbackNotice: sequentialFallbackNotice({ explicit, name: orchestrators[0]?.name ?? null }) };
}

/**
 * What this person's browser needs to ask the Local LLM orchestrator on their own PC, or null
 * when the server decides: no model is needed, or the orchestrator asked first is not a Local LLM
 * agent ("Direct from this browser") that this person owns.
 */
export async function localAutoRequest(input: AutoDecisionInput, userId: string): Promise<LocalAutoRequest | null> {
  const loaded = await loadAutoContext(input);
  if ("plan" in loaded) return null;
  const { candidates, history, orchestrators } = loaded.context;
  const local = browserOrchestrator(orchestrators, userId);
  if (!local || !local.model || !local.base_url) return null;
  return { agentId: local.id, baseUrl: local.base_url, model: local.model, prompt: buildAutoPrompt({ roomName: input.room.name, candidates, messages: history }), candidates };
}

/** The members chosen to reply, in speaking order (see decideAutoPlan). */
export async function decideAutoReplies(input: AutoDecisionInput): Promise<string[]> {
  return (await decideAutoPlan(input)).memberIds;
}
