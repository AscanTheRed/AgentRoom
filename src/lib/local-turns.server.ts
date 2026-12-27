// "Direct from this browser" Local LLM agents: the server never calls localhost. A turn is parked
// in local_agent_turns (no client grants) and the request that runs the turn waits for the
// owner's open room to claim it, ask the model on that PC and report back. From the run's point
// of view this is one slow agent call, so every turn mode, Stop and the queue work unchanged.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { AdapterError } from "./adapter-error";
import { LOCAL_BROWSER, LOCAL_OFFLINE, type LocalTurn, type LocalTurnReport } from "./local-llm";
import { localTurnVerdict, LOCAL_POLL_MS } from "./local-turns";
import { cleanNote, type AdapterReply } from "./openai-chat";
import { requireMember } from "./rooms.server";
import type { AgentPrompt } from "./turns";

const TURN_FIELDS = "id, status, reply_text, reply_note, error, created_at, claimed_at";
const STALE_ROW_MS = 10 * 60_000;
const MAX_CLAIMS = 5;

async function discard(turnId: string): Promise<void> {
  await supabaseAdmin.from("local_agent_turns").delete().eq("id", turnId);
}

/**
 * Parks one turn for the agent owner's browser and waits for its answer. Throws an AdapterError
 * ("Local PC offline or unreachable") when no browser of the owner takes the turn in time or the
 * browser reports that localhost cannot be reached, so the run simply moves on to the next agent.
 */
export async function askOwnerBrowser(input: {
  agent: { id: string; owner_id: string };
  memberId: string;
  roomId: string;
  prompt: AgentPrompt;
  allowBlackboard: boolean;
  /** A shorter overall limit (agent-only rounds). */
  timeoutMs?: number | undefined;
  cancelled?: (() => Promise<boolean>) | undefined;
  /** Injected in tests. */
  sleep?: ((ms: number) => Promise<void>) | undefined;
  now?: (() => number) | undefined;
}): Promise<AdapterReply> {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // Turns left behind by a request that died are cleared before a new one is parked.
  await supabaseAdmin.from("local_agent_turns").delete().eq("member_id", input.memberId).lt("created_at", new Date(now() - STALE_ROW_MS).toISOString());
  const { data: row, error } = await supabaseAdmin
    .from("local_agent_turns")
    .insert({
      room_id: input.roomId,
      member_id: input.memberId,
      agent_id: input.agent.id,
      owner_id: input.agent.owner_id,
      prompt: { system: input.prompt.system, user: input.prompt.user, allowBlackboard: input.allowBlackboard },
    })
    .select("id")
    .single();
  if (error || !row) throw new AdapterError("error", LOCAL_OFFLINE);
  const started = now();
  let polls = 0;
  try {
    for (;;) {
      await sleep(LOCAL_POLL_MS);
      polls += 1;
      // Stop, or a run that is over: nobody is waiting for this reply any more.
      if (input.cancelled && polls % 3 === 0 && (await input.cancelled())) throw new AdapterError("error", "the turn was cancelled");
      const { data: turn } = await supabaseAdmin.from("local_agent_turns").select(TURN_FIELDS).eq("id", row.id).maybeSingle();
      const verdict = localTurnVerdict(turn ? { status: turn.status, claimedAt: turn.claimed_at } : null, { startedAt: started, now: now(), timeoutMs: input.timeoutMs });
      if (verdict === "wait") continue;
      if (verdict === "offline") {
        // Only an unclaimed turn is given up: a browser that took it this very moment keeps it.
        const { data: gone } = await supabaseAdmin.from("local_agent_turns").delete().eq("id", row.id).eq("status", "pending").select("id");
        if (turn && (!gone || gone.length === 0)) continue;
        throw new AdapterError("error", LOCAL_OFFLINE);
      }
      if (verdict === "slow") throw new AdapterError("error", "the local model took too long to answer");
      if (verdict === "failed" || !turn) throw new AdapterError("error", (turn?.error ?? "").trim().slice(0, 200) || LOCAL_OFFLINE);
      const text = (turn.reply_text ?? "").trim();
      if (!text) throw new AdapterError("error", "the model returned an empty reply");
      const saved = typeof turn.reply_note === "object" && turn.reply_note !== null && !Array.isArray(turn.reply_note) ? turn.reply_note : null;
      const note = input.allowBlackboard && saved ? cleanNote(saved["title"], saved["body"]) : undefined;
      return note ? { text, note } : { text };
    }
  } finally {
    await discard(row.id).catch(() => undefined);
  }
}

/**
 * The pending turns of this person's own Local LLM agents in a room they are a member of, each
 * handed out once (compare-and-swap from "pending" to "claimed"), with the exact prompt a
 * server-side agent would get. Nobody else can ever be given another person's turn.
 */
export async function claimLocalTurns(userId: string, roomId: string): Promise<LocalTurn[]> {
  await requireMember(roomId, userId);
  const { data: pending } = await supabaseAdmin
    .from("local_agent_turns")
    .select("id, agent_id, prompt")
    .eq("owner_id", userId)
    .eq("room_id", roomId)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(MAX_CLAIMS);
  if (!pending || pending.length === 0) return [];
  const { data: agents } = await supabaseAdmin
    .from("agents")
    .select("id, base_url, model, system_prompt")
    .eq("owner_id", userId)
    .eq("connector", LOCAL_BROWSER)
    .in("id", pending.map((t) => t.agent_id));
  const byId = new Map((agents ?? []).map((a) => [a.id, a]));
  const turns: LocalTurn[] = [];
  for (const turn of pending) {
    const agent = byId.get(turn.agent_id);
    const prompt = typeof turn.prompt === "object" && turn.prompt !== null && !Array.isArray(turn.prompt) ? turn.prompt : null;
    const system = prompt?.["system"];
    const user = prompt?.["user"];
    const usable = agent && agent.base_url && agent.model && typeof system === "string" && typeof user === "string";
    const { data: claimed } = await supabaseAdmin
      .from("local_agent_turns")
      .update(usable ? { status: "claimed", claimed_at: new Date().toISOString() } : { status: "failed", error: "this agent is no longer set up to run on its owner's PC" })
      .eq("id", turn.id)
      .eq("status", "pending")
      .select("id");
    if (!usable || !claimed || claimed.length === 0) continue; // another tab took it
    turns.push({
      turnId: turn.id,
      agentId: agent.id,
      baseUrl: agent.base_url ?? "",
      model: agent.model ?? "",
      systemPrompt: agent.system_prompt,
      prompt: { system, user },
      allowBlackboard: prompt?.["allowBlackboard"] === true,
    });
  }
  return turns;
}

/**
 * The browser's report for a turn it claimed: the reply, or why there is none. Accepted once, and
 * only from the owner the turn was parked for; the waiting request writes the message itself.
 */
export async function submitLocalTurn(userId: string, report: LocalTurnReport): Promise<{ ok: boolean }> {
  const patch =
    "error" in report
      ? { status: "failed", error: report.error.reason === "unreachable" ? LOCAL_OFFLINE : report.error.message.replace(/\s+/g, " ").trim().slice(0, 200) || LOCAL_OFFLINE }
      : { status: "done", reply_text: report.text.slice(0, 20000), reply_note: (cleanNote(report.note?.title, report.note?.body) ?? null) as Json };
  const { data } = await supabaseAdmin.from("local_agent_turns").update(patch).eq("id", report.turnId).eq("owner_id", userId).eq("status", "claimed").select("id");
  return { ok: Boolean(data && data.length > 0) };
}
