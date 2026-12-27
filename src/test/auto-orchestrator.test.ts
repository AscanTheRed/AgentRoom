import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, loadSecrets, callOpenAiCompatible } = vi.hoisted(() => ({ from: vi.fn(), loadSecrets: vi.fn(), callOpenAiCompatible: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn() }));
vi.mock("@/lib/agent-secrets.server", () => ({ loadSecrets }));
vi.mock("@/lib/openai-adapter.server", () => ({ callOpenAiCompatible, DEFAULT_BASE_URL: "https://api.x.ai/v1" }));

import { AUTO_ORCHESTRATOR_INVALID, canBeAutoOrchestrator, orchestratorAgents, orchestratorLabel, orchestratorsToAsk, type OrchestratorAgent } from "@/lib/auto-mode";
import { decideAutoPlan, decideAutoReplies } from "@/lib/auto-mode.server";
import { sequentialFallbackNotice } from "@/lib/notices";
import { updateRoomSettings } from "@/lib/rooms.server";

type Row = Record<string, unknown>;

/** A tiny in-memory stand-in for the admin client: filters, order, insert and update. */
function database(tables: Record<string, Row[]>) {
  from.mockImplementation((table: string) => {
    const rows = (tables[table] ??= []);
    const tests: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null;
    const run = () => {
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (patch) for (const r of hit) Object.assign(r, patch);
      return hit;
    };
    const chain = {
      select: () => chain,
      insert: (value: Row | Row[]) => (rows.push(...(Array.isArray(value) ? value : [value])), chain),
      update: (value: Row) => ((patch = value), chain),
      eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
      neq: (k: string, v: unknown) => (tests.push((r) => r[k] !== v), chain),
      lte: () => chain,
      in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), chain),
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: run(), error: null }),
    };
    return chain;
  });
  return tables;
}

const api = (id: string, owner_id: string, created_at: string, extra: Row = {}): Row => ({ id, owner_id, name: id.toUpperCase(), connector: "openai_compatible", model: `${id}-model`, base_url: `https://${id}.example.com/v1`, created_at, ...extra });
const AGENTS = (): Row[] => [
  api("old", "gin", "2026-01-01T00:00:00Z"),
  api("groq", "gin", "2026-03-01T00:00:00Z"),
  api("anns", "ann", "2026-02-01T00:00:00Z"),
  api("seated", "ann", "2026-02-02T00:00:00Z"),
  { id: "yuki", owner_id: "gin", connector: "mcp_remote", model: null, base_url: null, created_at: "2026-01-02T00:00:00Z" },
  { id: "nomodel", owner_id: "gin", connector: "openai_compatible", model: null, base_url: null, created_at: "2026-01-03T00:00:00Z" },
];
const SEATS = (): Row[] => [
  { id: "m-gin", room_id: "r1", kind: "user", user_id: "gin", agent_id: null, enabled: true, display_name: "Gin", role: null },
  { id: "m-yuki", room_id: "r1", kind: "agent", agent_id: "yuki", enabled: true, display_name: "Yuki", role: "companion" },
  { id: "m-ani", room_id: "r1", kind: "agent", agent_id: "ani", enabled: true, display_name: "Ani", role: "companion" },
];

describe("who may be chosen as the Auto orchestrator", () => {
  const agent = (id: string, owner_id: string, connector = "openai_compatible", model: string | null = "m"): OrchestratorAgent => ({ id, owner_id, connector, model, created_at: "2026-01-01T00:00:00Z" });

  it("allows the room owner's own API agent, even when it is not in the room", () => {
    expect(canBeAutoOrchestrator(agent("groq", "gin"), "gin", [])).toBe(true);
  });

  it("rejects another person's API agent unless it sits in the room", () => {
    expect(canBeAutoOrchestrator(agent("anns", "ann"), "gin", [])).toBe(false);
    expect(canBeAutoOrchestrator(agent("anns", "ann"), "gin", ["anns"])).toBe(true);
  });

  it("rejects agents that are not API agents or have no model, and a missing agent", () => {
    expect(canBeAutoOrchestrator(agent("yuki", "gin", "mcp_remote"), "gin", ["yuki"])).toBe(false);
    expect(canBeAutoOrchestrator(agent("romeo", "gin", "external"), "gin", [])).toBe(false);
    expect(canBeAutoOrchestrator(agent("empty", "gin", "openai_compatible", null), "gin", [])).toBe(false);
    expect(canBeAutoOrchestrator(null, "gin", [])).toBe(false);
  });

  it("asks only the chosen agent, never the Automatic ones behind it", () => {
    const usable = orchestratorAgents([agent("inroom", "ann")], [agent("a", "gin"), agent("b", "gin")], "gin");
    expect(usable.map((a) => a.id)).toEqual(["inroom", "a", "b"]);
    expect(orchestratorsToAsk(usable, "b")).toEqual({ explicit: true, agents: [agent("b", "gin")] });
  });

  it("uses the Automatic order when nothing is chosen, and asks nobody when the choice is deleted or not allowed", () => {
    const usable = orchestratorAgents([], [agent("a", "gin"), agent("anns", "ann")], "gin");
    expect(orchestratorsToAsk(usable, null)).toEqual({ explicit: false, agents: [agent("a", "gin")] });
    expect(orchestratorsToAsk(usable, undefined)).toEqual({ explicit: false, agents: [agent("a", "gin")] });
    expect(orchestratorsToAsk(usable, "deleted")).toEqual({ explicit: true, agents: [] });
    // Another person's agent never enters the list: nobody is asked, and nobody else stands in.
    expect(orchestratorsToAsk(usable, "anns")).toEqual({ explicit: true, agents: [] });
  });

  it("words the fallback notice for a named, a missing and an Automatic orchestrator, without em-dashes", () => {
    expect(sequentialFallbackNotice({ explicit: true, name: "Sol" })).toBe("Sol was unreachable, so this turn fell back to Sequential.");
    expect(sequentialFallbackNotice({ explicit: true, name: null })).toBe("The room orchestrator was unavailable, so this turn fell back to Sequential.");
    expect(sequentialFallbackNotice({ explicit: true, name: "  " })).toBe("The room orchestrator was unavailable, so this turn fell back to Sequential.");
    expect(sequentialFallbackNotice({ explicit: false, name: "Sol" })).toBe("No orchestrator responded, so this turn fell back to Sequential.");
    for (const explicit of [true, false]) expect(sequentialFallbackNotice({ explicit, name: "Sol" })).not.toContain("\u2014");
  });

  it("labels an option as Agent Name (model)", () => {
    expect(orchestratorLabel({ id: "1", name: "GROQ", model: "llama-3.3-70b-versatile" })).toBe("GROQ (llama-3.3-70b-versatile)");
  });
});

describe("saving the Auto orchestrator", () => {
  beforeEach(() => vi.resetAllMocks());
  const setup = () => database({ rooms: [{ id: "r1", name: "Lab", created_by: "gin", turn_mode: "auto", auto_orchestrator_agent_id: null }], room_members: [...SEATS(), { id: "m-ann", room_id: "r1", kind: "user", user_id: "ann", agent_id: null, enabled: true }, { id: "m-seated", room_id: "r1", kind: "agent", agent_id: "seated", enabled: true }], agents: AGENTS(), messages: [] });
  const saved = (db: Record<string, Row[]>) => db["rooms"]?.[0]?.["auto_orchestrator_agent_id"];

  it("saves the owner's own API agent, and null returns to Automatic", async () => {
    const db = setup();
    await expect(updateRoomSettings("gin", "r1", { autoOrchestratorAgentId: "groq" })).resolves.toEqual({ ok: true });
    expect(saved(db)).toBe("groq");
    await expect(updateRoomSettings("gin", "r1", { autoOrchestratorAgentId: null })).resolves.toEqual({ ok: true });
    expect(saved(db)).toBeNull();
    // Choosing an orchestrator is not a turn-mode change: no notice is written and nobody joins the room.
    expect(db["messages"]).toHaveLength(0);
    expect(db["room_members"]).toHaveLength(5);
  });

  it("accepts an API agent sitting in the room", async () => {
    const db = setup();
    await expect(updateRoomSettings("gin", "r1", { autoOrchestratorAgentId: "seated" })).resolves.toEqual({ ok: true });
    expect(saved(db)).toBe("seated");
  });

  it("rejects another person's agent, a non-API agent, one without a model and an unknown id", async () => {
    const db = setup();
    for (const id of ["anns", "yuki", "nomodel", "missing"]) {
      await expect(updateRoomSettings("gin", "r1", { autoOrchestratorAgentId: id })).rejects.toThrow(AUTO_ORCHESTRATOR_INVALID);
    }
    expect(saved(db)).toBeNull();
  });

  it("lets only the room owner change it", async () => {
    const db = setup();
    await expect(updateRoomSettings("ann", "r1", { autoOrchestratorAgentId: "seated" })).rejects.toThrow("Only the room owner");
    expect(saved(db)).toBeNull();
  });

  it("leaves the saved choice alone when another setting changes", async () => {
    const db = setup();
    await updateRoomSettings("gin", "r1", { autoOrchestratorAgentId: "groq" });
    await updateRoomSettings("gin", "r1", { maxAutoTurns: 3 });
    expect(saved(db)).toBe("groq");
  });

  it("is stored with a link that clears itself when the agent is deleted, and the browser cannot write it", () => {
    const migration = readFileSync("drizzle/migrations/0023_room_auto_orchestrator.sql", "utf8");
    expect(migration).toContain("ADD COLUMN auto_orchestrator_agent_id uuid REFERENCES public.agents(id) ON DELETE SET NULL");
    expect(migration).toContain("REVOKE INSERT (auto_orchestrator_agent_id), UPDATE (auto_orchestrator_agent_id) ON public.rooms FROM anon, authenticated;");
    expect(migration).not.toMatch(/GRANT /);
    const fn = readFileSync("src/lib/rooms.functions.ts", "utf8");
    expect(fn).toContain("autoOrchestratorAgentId: id.nullable().optional()");
  });
});

describe("the Room Orchestrator in an Auto room", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    loadSecrets.mockResolvedValue({ apiKey: "key" });
    callOpenAiCompatible.mockResolvedValue({ text: '{"reply": ["Yuki"]}' });
  });
  const message = { sender_kind: "user", sender_member_id: "m-gin", body: "Hello", mention_member_ids: [] as string[], created_at: "2026-06-01T00:00:00Z" };
  const decide = (chosen: string | null | undefined, agents = AGENTS()) => {
    database({ room_members: SEATS(), agents, messages: [] });
    return decideAutoReplies({ room: { id: "r1", name: "Lab", created_by: "gin", ...(chosen === undefined ? {} : { auto_orchestrator_agent_id: chosen }) }, message });
  };
  const plan = (chosen: string | null, agents = AGENTS()) => {
    database({ room_members: SEATS(), agents, messages: [] });
    return decideAutoPlan({ room: { id: "r1", name: "Lab", created_by: "gin", auto_orchestrator_agent_id: chosen }, message });
  };
  const asked = () => callOpenAiCompatible.mock.calls.map((call) => (call[0] as { model: string }).model);
  const SEQUENTIAL = { memberIds: ["m-yuki", "m-ani"], together: false, fallback: true };

  it("asks only the chosen agent, and a working one leaves no fallback notice", async () => {
    await expect(plan("groq")).resolves.toEqual({ memberIds: ["m-yuki"], together: false });
    expect(asked()).toEqual(["groq-model"]);
  });

  it("uses the Automatic order when nothing is chosen", async () => {
    await decide(null);
    expect(asked()).toEqual(["old-model"]);
    callOpenAiCompatible.mockClear();
    await decide(undefined);
    expect(asked()).toEqual(["old-model"]);
  });

  it("falls back to Sequential, asking nobody, when the chosen agent was deleted or is another person's", async () => {
    const unavailable = "The room orchestrator was unavailable, so this turn fell back to Sequential.";
    await expect(plan("groq", AGENTS().filter((a) => a["id"] !== "groq"))).resolves.toEqual({ ...SEQUENTIAL, fallbackNotice: unavailable });
    await expect(plan("anns")).resolves.toEqual({ ...SEQUENTIAL, fallbackNotice: unavailable });
    // A chosen agent that lost its model is no longer eligible either.
    await expect(plan("nomodel")).resolves.toEqual({ ...SEQUENTIAL, fallbackNotice: unavailable });
    expect(asked()).toEqual([]);
  });

  it("never asks another API agent when the chosen one fails: that turn falls back to Sequential with its name in the notice", async () => {
    const unreachable = "GROQ was unreachable, so this turn fell back to Sequential.";
    callOpenAiCompatible.mockRejectedValue(new Error("down"));
    await expect(plan("groq")).resolves.toEqual({ ...SEQUENTIAL, fallbackNotice: unreachable });
    // Only the chosen service was called: the owner's older API agent is never tried in its place.
    expect(asked()).toEqual(["groq-model"]);
    // An answer that is not the expected JSON, or names nobody in the room, counts the same.
    for (const text of ["I think Yuki should go", '{"speakers": []}', '{"speakers": ["Nobody"]}']) {
      callOpenAiCompatible.mockReset();
      callOpenAiCompatible.mockResolvedValue({ text });
      await expect(plan("groq")).resolves.toEqual({ ...SEQUENTIAL, fallbackNotice: unreachable });
      expect(asked()).toEqual(["groq-model"]);
    }
  });

  it("asks a chosen agent saved without a key, with no key to send", async () => {
    loadSecrets.mockImplementation(async (id: string) => (id === "groq" ? {} : { apiKey: "key" }));
    callOpenAiCompatible.mockResolvedValue({ text: '{"reply": ["Ani"]}' });
    await expect(plan("groq")).resolves.toEqual({ memberIds: ["m-ani"], together: false });
    // No stored key (a local model behind a tunnel): still asked, with no key to send.
    expect(asked()).toEqual(["groq-model"]);
    expect(callOpenAiCompatible.mock.calls[0]?.[0]?.apiKey).toBeUndefined();
  });

  it("Automatic: tries the next orchestrator when one fails, and only when all fail falls back to Sequential", async () => {
    callOpenAiCompatible.mockRejectedValueOnce(new Error("down")).mockResolvedValue({ text: '{"reply": ["Ani"]}' });
    await expect(plan(null)).resolves.toEqual({ memberIds: ["m-ani"], together: false });
    expect(asked()).toEqual(["old-model", "groq-model"]);
    callOpenAiCompatible.mockReset();
    callOpenAiCompatible.mockRejectedValue(new Error("down"));
    await expect(plan(null)).resolves.toEqual({ ...SEQUENTIAL, fallbackNotice: "No orchestrator responded, so this turn fell back to Sequential." });
    expect(asked()).toEqual(["old-model", "groq-model"]);
    // A room with nobody to ask at all gets the same turn and the same notice.
    callOpenAiCompatible.mockReset();
    await expect(plan(null, [])).resolves.toEqual({ ...SEQUENTIAL, fallbackNotice: "No orchestrator responded, so this turn fell back to Sequential." });
    expect(asked()).toEqual([]);
  });

  it("asks once for an ordered sequence, telling the model how much each agent said lately", async () => {
    callOpenAiCompatible.mockResolvedValue({ text: '{"speakers": ["Ani", "Yuki", "Ani"]}' });
    const said = (id: string, sender_member_id: string, sender_kind = "agent"): Row => ({ id, room_id: "r1", sender_kind, sender_member_id, sender_name: sender_member_id, body: "…", human_only: false });
    database({ room_members: SEATS(), agents: AGENTS(), messages: [said("1", "m-gin", "user"), said("2", "m-yuki"), said("3", "m-yuki")] });
    await expect(decideAutoReplies({ room: { id: "r1", name: "Lab", created_by: "gin" }, message })).resolves.toEqual(["m-ani", "m-yuki"]);
    expect(callOpenAiCompatible).toHaveBeenCalledTimes(1);
    const prompt = (callOpenAiCompatible.mock.calls[0]?.[0] as { prompt: { system: string; user: string } }).prompt;
    const lines = prompt.user.match(/<agents>\n([\s\S]*?)\n<\/agents>/)?.[1]?.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines).toEqual(expect.arrayContaining(["- Yuki (companion) [recent messages: 2]", "- Ani (companion) [recent messages: 0]"]));
    expect(prompt.system).toContain('{"speakers": ["AgentA", "AgentB"]}');
  });

  it("answers with every agent in room order when no model answers: a person is never left in silence", async () => {
    callOpenAiCompatible.mockRejectedValue(new Error("down"));
    const said = (id: string, sender_member_id: string): Row => ({ id, room_id: "r1", sender_kind: "agent", sender_member_id, sender_name: sender_member_id, body: "…", human_only: false });
    database({ room_members: SEATS(), agents: AGENTS(), messages: [said("1", "m-yuki"), said("2", "m-yuki")] });
    // Who spoke least no longer matters: room order.
    await expect(decideAutoReplies({ room: { id: "r1", name: "Lab", created_by: "gin" }, message })).resolves.toEqual(["m-yuki", "m-ani"]);
    callOpenAiCompatible.mockResolvedValue({ text: '{"action": "wait"}' });
    await expect(decide(null)).resolves.toEqual(["m-yuki", "m-ani"]);
  });

  it("never asks the model for an agent's or incoming agent's message, @everyone or explicit @mentions", async () => {
    database({ room_members: SEATS(), agents: AGENTS(), messages: [] });
    const room = { id: "r1", name: "Lab", created_by: "gin" };
    for (const sender_kind of ["agent", "external"]) {
      await expect(decideAutoReplies({ room, message: { ...message, sender_kind, sender_member_id: "m-yuki", body: "@Ani and @everyone, thoughts?", mention_member_ids: ["m-ani"] } })).resolves.toEqual([]);
    }
    await expect(decideAutoReplies({ room, message: { ...message, body: "@everyone hello" } })).resolves.toEqual(["m-yuki", "m-ani"]);
    await expect(decideAutoReplies({ room, message: { ...message, body: "@Ani you first" } })).resolves.toEqual(["m-ani"]);
    await expect(decideAutoReplies({ room, message: { ...message, mention_member_ids: ["m-ani", "m-yuki"] } })).resolves.toEqual(["m-yuki", "m-ani"]);
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    // Only seats that can take a turn are ever chosen, not even by @everyone or a mention.
    await expect(decideAutoReplies({ room, message: { ...message, body: "@everyone hello" }, onlyMemberIds: new Set(["m-ani"]) })).resolves.toEqual(["m-ani"]);
    await expect(decideAutoReplies({ room, message: { ...message, body: "@Yuki hello" }, onlyMemberIds: new Set<string>() })).resolves.toEqual([]);
    // No orchestrator involved, so never a fallback or a notice, even in a room whose chosen one is gone.
    const gone = { ...room, auto_orchestrator_agent_id: "deleted" };
    await expect(decideAutoPlan({ room: gone, message: { ...message, body: "@everyone hello" } })).resolves.toEqual({ memberIds: ["m-yuki", "m-ani"], together: false });
    await expect(decideAutoPlan({ room: gone, message: { ...message, body: "@Ani you first" } })).resolves.toEqual({ memberIds: ["m-ani"], together: false });
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
  });

  it("reads the room's choice when the replies are planned", () => {
    expect(readFileSync("src/lib/orchestrator.server.ts", "utf8")).toContain("room_type, created_by, auto_orchestrator_agent_id");
    expect(readFileSync("src/lib/webhooks.server.ts", "utf8")).toContain("max_auto_turns, created_by, auto_orchestrator_agent_id");
    expect(readFileSync("src/lib/auto-mode.server.ts", "utf8")).toContain("orchestratorsToAsk(orchestratorAgents(inRoom, saved ?? [], room.created_by), room.auto_orchestrator_agent_id)");
    expect(readFileSync("src/lib/auto-mode.server.ts", "utf8")).toContain('const AGENT_FIELDS = "id, owner_id, name, connector, base_url, model, created_at";');
  });
});
