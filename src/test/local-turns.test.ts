import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, loadSecrets, saveSecrets, callOpenAiCompatible } = vi.hoisted(() => ({ from: vi.fn(), loadSecrets: vi.fn(), saveSecrets: vi.fn(), callOpenAiCompatible: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn(), sendTestWebhook: vi.fn() }));
vi.mock("@/lib/agent-secrets.server", () => ({ loadSecrets, saveSecrets }));
vi.mock("@/lib/openai-adapter.server", () => ({ callOpenAiCompatible, DEFAULT_BASE_URL: "https://api.x.ai/v1" }));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: vi.fn() }));

import { saveAgent } from "@/lib/agents.server";
import { decideAutoPlan, localAutoRequest } from "@/lib/auto-mode.server";
import { LOCAL_OFFLINE } from "@/lib/local-llm";
import { LOCAL_CLAIM_WAIT_MS, LOCAL_REPLY_WAIT_MS, localTurnVerdict } from "@/lib/local-turns";
import { askOwnerBrowser, claimLocalTurns, submitLocalTurn } from "@/lib/local-turns.server";
import { SAVED_KEY_OTHER_ADDRESS } from "@/lib/provider-presets";

type Row = Record<string, unknown>;

/** A tiny in-memory stand-in for the admin client: filters, insert, update and delete. */
function database(tables: Record<string, Row[]>) {
  let seq = 0;
  from.mockImplementation((table: string) => {
    const rows = (tables[table] ??= []);
    const tests: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null;
    let remove = false;
    let inserted: Row[] | null = null;
    const run = () => {
      if (inserted) return inserted;
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (patch) for (const r of hit) Object.assign(r, patch);
      if (remove) for (const r of hit) rows.splice(rows.indexOf(r), 1);
      return hit;
    };
    const chain = {
      select: () => chain,
      insert: (value: Row | Row[]) => {
        inserted = (Array.isArray(value) ? value : [value]).map((r) => ({ id: `row-${++seq}`, status: "pending", claimed_at: null, reply_text: null, reply_note: null, error: null, created_at: "2099-01-01T00:00:00Z", ...r }));
        rows.push(...inserted);
        return chain;
      },
      update: (value: Row) => ((patch = value), chain),
      delete: () => ((remove = true), chain),
      eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
      neq: (k: string, v: unknown) => (tests.push((r) => r[k] !== v), chain),
      lt: (k: string, v: string) => (tests.push((r) => String(r[k]) < v), chain),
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

const LOCAL = { id: "sol", owner_id: "gin", connector: "local_browser", local_runner: "lmstudio", base_url: "http://localhost:1234/v1", model: "qwen", system_prompt: "You are Sol.", created_at: "2026-02-01T00:00:00Z" };
const PROMPT = { system: "Room rules.", user: "[Gin]: hello" };

describe("how long a turn waits for the owner's browser", () => {
  const clock = (elapsed: number, timeoutMs?: number) => ({ startedAt: 0, now: elapsed, ...(timeoutMs === undefined ? {} : { timeoutMs }) });

  it("gives an unclaimed turn up as offline after 25 to 30 seconds", () => {
    expect(LOCAL_CLAIM_WAIT_MS).toBeGreaterThanOrEqual(25_000);
    expect(LOCAL_CLAIM_WAIT_MS).toBeLessThanOrEqual(30_000);
    expect(localTurnVerdict({ status: "pending", claimedAt: null }, clock(LOCAL_CLAIM_WAIT_MS - 1))).toBe("wait");
    expect(localTurnVerdict({ status: "pending", claimedAt: null }, clock(LOCAL_CLAIM_WAIT_MS))).toBe("offline");
  });

  it("lets a claimed turn run for the model's reply time, counted from the claim", () => {
    const claimedAt = new Date(20_000).toISOString();
    expect(localTurnVerdict({ status: "claimed", claimedAt }, clock(60_000))).toBe("wait");
    expect(localTurnVerdict({ status: "claimed", claimedAt }, clock(20_000 + LOCAL_REPLY_WAIT_MS))).toBe("slow");
  });

  it("honours a caller's shorter limit (agent-only rounds), and reads the browser's report at once", () => {
    expect(localTurnVerdict({ status: "pending", claimedAt: null }, clock(10_000, 10_000))).toBe("offline");
    expect(localTurnVerdict({ status: "claimed", claimedAt: new Date(1_000).toISOString() }, clock(50_000, 50_000))).toBe("slow");
    expect(localTurnVerdict({ status: "done", claimedAt: null }, clock(1))).toBe("done");
    expect(localTurnVerdict({ status: "failed", claimedAt: null }, clock(1))).toBe("failed");
    // The room or the agent was deleted while waiting.
    expect(localTurnVerdict(null, clock(1))).toBe("failed");
  });
});

describe("a turn of a Direct Local LLM agent", () => {
  beforeEach(() => vi.resetAllMocks());
  const setup = () =>
    database({
      room_members: [
        { id: "m-gin", room_id: "r1", kind: "user", user_id: "gin", display_name: "Gin", in_room: true },
        { id: "m-ann", room_id: "r1", kind: "user", user_id: "ann", display_name: "Ann", in_room: true },
        { id: "m-sol", room_id: "r1", kind: "agent", agent_id: "sol", enabled: true },
      ],
      agents: [{ ...LOCAL }],
      local_agent_turns: [],
    });
  /** A clock the waiting request sleeps on; `at` runs what the browser does at a given second. */
  const timeline = (at: Record<number, () => Promise<void>> = {}) => {
    let now = 0;
    return {
      now: () => now,
      sleep: async (ms: number) => {
        now += ms;
        await at[now]?.();
      },
    };
  };
  const ask = (clock: ReturnType<typeof timeline>, extra: { allowBlackboard?: boolean; timeoutMs?: number } = {}) =>
    askOwnerBrowser({ agent: { id: "sol", owner_id: "gin" }, memberId: "m-sol", roomId: "r1", prompt: PROMPT, allowBlackboard: extra.allowBlackboard ?? true, timeoutMs: extra.timeoutMs, ...clock });

  it("hands the exact prompt to the owner's browser once, and returns the reply and note it reports", async () => {
    const db = setup();
    let handed: Awaited<ReturnType<typeof claimLocalTurns>> = [];
    const clock = timeline({
      2000: async () => {
        handed = await claimLocalTurns("gin", "r1");
        // A second tab of the same owner gets nothing: the turn was handed out once.
        expect(await claimLocalTurns("gin", "r1")).toEqual([]);
      },
      6000: async () => {
        expect(await submitLocalTurn("gin", { turnId: handed[0]?.turnId ?? "", text: "Hello Gin", note: { title: " Plan ", body: "Step 1" } })).toEqual({ ok: true });
      },
    });
    await expect(ask(clock)).resolves.toEqual({ text: "Hello Gin", note: { title: "Plan", body: "Step 1" } });
    expect(handed).toEqual([
      { turnId: expect.any(String), agentId: "sol", baseUrl: "http://localhost:1234/v1", model: "qwen", systemPrompt: "You are Sol.", prompt: PROMPT, allowBlackboard: true },
    ]);
    // Nothing is left behind once the reply was read.
    expect(db["local_agent_turns"]).toEqual([]);
  });

  it("drops a reported note when the agent may not write Blackboard notes", async () => {
    setup();
    const clock = timeline({
      1000: async () => {
        const [turn] = await claimLocalTurns("gin", "r1");
        expect(turn?.allowBlackboard).toBe(false);
        await submitLocalTurn("gin", { turnId: turn?.turnId ?? "", text: "Hi", note: { title: "Sneaky", body: "note" } });
      },
    });
    await expect(ask(clock, { allowBlackboard: false })).resolves.toEqual({ text: "Hi" });
  });

  it("fails gracefully with 'Local PC offline or unreachable' when no browser takes the turn in time", async () => {
    const db = setup();
    const clock = timeline();
    await expect(ask(clock)).rejects.toThrow(LOCAL_OFFLINE);
    expect(LOCAL_OFFLINE).toBe("Local PC offline or unreachable");
    expect(clock.now()).toBe(LOCAL_CLAIM_WAIT_MS);
    expect(db["local_agent_turns"]).toEqual([]);
    // A browser that shows up afterwards finds nothing to answer.
    expect(await claimLocalTurns("gin", "r1")).toEqual([]);
  });

  it("fails at once when the browser reports that localhost is unreachable or CORS-blocked", async () => {
    setup();
    const clock = timeline({
      1000: async () => {
        const [turn] = await claimLocalTurns("gin", "r1");
        await submitLocalTurn("gin", { turnId: turn?.turnId ?? "", error: { reason: "unreachable", message: "TypeError: Failed to fetch http://localhost:1234" } });
      },
    });
    await expect(ask(clock)).rejects.toThrow(LOCAL_OFFLINE);
    // Read on the very next look, long before the 25 seconds an absent browser would cost.
    expect(clock.now()).toBe(1000);
  });

  it("passes on a model error in the model's own words, and gives up on a model that never answers", async () => {
    setup();
    const failing = timeline({
      1000: async () => {
        const [turn] = await claimLocalTurns("gin", "r1");
        await submitLocalTurn("gin", { turnId: turn?.turnId ?? "", error: { reason: "error", message: "model not loaded" } });
      },
    });
    await expect(ask(failing)).rejects.toThrow("model not loaded");
    setup();
    const silent = timeline({ 1000: async () => void (await claimLocalTurns("gin", "r1")) });
    await expect(ask(silent, { timeoutMs: 50_000 })).rejects.toThrow("the local model took too long to answer");
    expect(silent.now()).toBe(50_000);
  });

  it("never hands a turn to anyone but the agent's owner, and only to a member of the room", async () => {
    setup();
    let annGot: unknown = null;
    let outsider: unknown = null;
    let annSubmit: unknown = null;
    const clock = timeline({
      1000: async () => {
        // Ann is a member of the room but does not own Sol.
        annGot = await claimLocalTurns("ann", "r1");
        // Someone who is not in the room is refused outright.
        outsider = await claimLocalTurns("bob", "r1").catch((e: Error) => e.message);
      },
      2000: async () => {
        const [turn] = await claimLocalTurns("gin", "r1");
        // Ann cannot answer in Gin's place, even knowing the turn id.
        annSubmit = await submitLocalTurn("ann", { turnId: turn?.turnId ?? "", text: "I am Sol, honest" });
        await submitLocalTurn("gin", { turnId: turn?.turnId ?? "", text: "The real Sol" });
      },
    });
    await expect(ask(clock)).resolves.toEqual({ text: "The real Sol" });
    expect(annGot).toEqual([]);
    expect(outsider).toBe("You are not a member of this room.");
    expect(annSubmit).toEqual({ ok: false });
  });

  it("accepts a report only once and only for a turn that was claimed", async () => {
    const db = setup();
    db["local_agent_turns"]?.push({ id: "t-pending", owner_id: "gin", room_id: "r1", agent_id: "sol", status: "pending" }, { id: "t-done", owner_id: "gin", room_id: "r1", agent_id: "sol", status: "done", reply_text: "first" });
    expect(await submitLocalTurn("gin", { turnId: "t-pending", text: "too early" })).toEqual({ ok: false });
    expect(await submitLocalTurn("gin", { turnId: "t-done", text: "again" })).toEqual({ ok: false });
    expect(db["local_agent_turns"]?.find((t) => t["id"] === "t-done")?.["reply_text"]).toBe("first");
  });

  it("keeps the queue moving: the turn is one agent call, finished whatever happens, with a clear note and no broken status", () => {
    const server = readFileSync("src/lib/orchestrator.server.ts", "utf8");
    const call = server.slice(server.indexOf("if (agent.connector === LOCAL_BROWSER) {"), server.indexOf('throw new AdapterError("error", "its connector is not supported");'));
    expect(call).toContain("const reply = await askOwnerBrowser({");
    expect(call).toContain("allowBlackboard: agent.can_write_blackboard,");
    // The same prompt as a server-side API agent: built once, above both branches.
    expect(server.indexOf("const prompt = buildAgentPrompt({")).toBeLessThan(server.indexOf("if (agent.connector === LOCAL_BROWSER) {"));
    // runClaimedTurn finishes the turn in `finally`, so a failed local turn never stalls the run.
    const claimed = server.slice(server.indexOf("async function runClaimedTurn"), server.indexOf("async function releaseWaitMs"));
    expect(claimed).toMatch(/finally \{\s*const \{ error \} = await supabaseAdmin\.rpc\("finish_run_turn"/);
    expect(server).toContain("`${agent.name} couldn't reply: ${shortReason(new Error(reason))}.`");
    expect(server).toContain("if (agent.connector !== LOCAL_BROWSER) {\n      agent.status = needsAuth");
  });

  it("is reachable only signed in, through server functions that take the caller from the session", () => {
    const fns = readFileSync("src/lib/rooms.functions.ts", "utf8");
    for (const name of ["claimLocalTurns", "submitLocalTurn", "getLocalAutoRequest"]) {
      const block = fns.slice(fns.indexOf(`export const ${name} =`));
      expect(block.slice(0, block.indexOf(".handler("))).toContain(".middleware([requireSupabaseAuth])");
    }
    expect(fns).toContain("localTurns.claimLocalTurns(context.userId, data.roomId)");
    const page = readFileSync("src/routes/_authenticated/app.$roomId.tsx", "utf8");
    expect(page).toContain("useLocalTurns(roomId, members,");
  });
});

describe("✨ Natural with a Local LLM orchestrator", () => {
  beforeEach(() => vi.resetAllMocks());
  const TUNNEL = { id: "luna", owner_id: "gin", name: "Luna", connector: "openai_compatible", local_runner: "ollama", base_url: "https://calm-river.trycloudflare.com/v1", model: "llama3.2", created_at: "2026-03-01T00:00:00Z" };
  const SOL = { ...LOCAL, name: "Sol" };
  const SOL_UNREACHABLE = "Sol was unreachable, so this turn fell back to Sequential.";
  const setup = (agents: Row[], chosen: string | null = "sol") => {
    database({
      room_members: [
        { id: "m-gin", room_id: "r1", kind: "user", user_id: "gin", agent_id: null, enabled: true, display_name: "Gin", role: null },
        { id: "m-yuki", room_id: "r1", kind: "agent", agent_id: "yuki", enabled: true, display_name: "Yuki", role: "companion" },
        { id: "m-ani", room_id: "r1", kind: "agent", agent_id: "ani", enabled: true, display_name: "Ani", role: "companion" },
      ],
      agents,
      messages: [],
    });
    return {
      room: { id: "r1", name: "Lab", created_by: "gin", auto_orchestrator_agent_id: chosen },
      message: { sender_kind: "user", sender_member_id: "m-gin", body: "hello all", mention_member_ids: [], created_at: "2026-12-25T10:00:00Z" },
    };
  };

  it("uses the speakers the owner's browser got from localhost, validated, without any server call or notice", async () => {
    const input = setup([{ ...SOL }, { ...TUNNEL }]);
    const plan = await decideAutoPlan({ ...input, browserPicks: { userId: "gin", memberIds: ["m-ani", "m-yuki", "m-ani", "not-a-seat"] } });
    expect(plan).toEqual({ memberIds: ["m-ani", "m-yuki"], together: false });
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
  });

  it("ignores picks from someone who does not own the orchestrator, or when another orchestrator is the chosen one", async () => {
    loadSecrets.mockResolvedValue({});
    callOpenAiCompatible.mockResolvedValue({ text: '{"speakers": ["Yuki"]}' });
    // Ann cannot reach Gin's PC: her picks are not trusted, and no other API service is asked instead.
    const asAnn = setup([{ ...SOL }, { ...TUNNEL }]);
    expect(await decideAutoPlan({ ...asAnn, browserPicks: { userId: "ann", memberIds: ["m-ani"] } })).toEqual({ memberIds: ["m-yuki", "m-ani"], together: false, fallback: true, fallbackNotice: SOL_UNREACHABLE });
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    const tunnelFirst = setup([{ ...SOL }, { ...TUNNEL }], "luna");
    expect(await decideAutoPlan({ ...tunnelFirst, browserPicks: { userId: "gin", memberIds: ["m-ani"] } })).toEqual({ memberIds: ["m-yuki"], together: false });
    expect(callOpenAiCompatible).toHaveBeenCalledTimes(1);
  });

  it("a chosen Direct orchestrator with no picks (phone, PC offline, cooldown) never calls another API agent: Sequential for that turn, with a notice", async () => {
    loadSecrets.mockResolvedValue({});
    callOpenAiCompatible.mockResolvedValue({ text: '{"speakers": ["Ani"]}' });
    const input = setup([{ ...SOL }, { ...TUNNEL }]);
    const expected = { memberIds: ["m-yuki", "m-ani"], together: false, fallback: true, fallbackNotice: SOL_UNREACHABLE };
    // The browser sent nothing: the owner's tunnel agent would have answered, and is not asked.
    expect(await decideAutoPlan(input)).toEqual(expected);
    // Picks that name no seat of the room count as no picks.
    expect(await decideAutoPlan({ ...input, browserPicks: { userId: "gin", memberIds: ["bogus"] } })).toEqual(expected);
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    expect(loadSecrets).not.toHaveBeenCalled();
  });

  it("Automatic still asks a server-side orchestrator, called without a key, when the browser has no picks", async () => {
    loadSecrets.mockResolvedValue({});
    callOpenAiCompatible.mockResolvedValue({ text: '{"speakers": ["Ani"]}' });
    const input = setup([{ ...SOL }, { ...TUNNEL }], null);
    expect(await decideAutoPlan(input)).toEqual({ memberIds: ["m-ani"], together: false });
    // Only the tunnel agent is ever called by the server: never the localhost address.
    expect(callOpenAiCompatible).toHaveBeenCalledTimes(1);
    expect(callOpenAiCompatible.mock.calls[0]?.[0]).toMatchObject({ baseUrl: "https://calm-river.trycloudflare.com/v1", model: "llama3.2" });
    expect(callOpenAiCompatible.mock.calls[0]?.[0]?.apiKey).toBeUndefined();
  });

  it("Automatic falls back to Sequential when nothing answers, never to silence", async () => {
    const none = "No orchestrator responded, so this turn fell back to Sequential.";
    const onlyLocal = setup([{ ...SOL }], null);
    expect(await decideAutoPlan(onlyLocal)).toEqual({ memberIds: ["m-yuki", "m-ani"], together: false, fallback: true, fallbackNotice: none });
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    callOpenAiCompatible.mockRejectedValue(new Error("tunnel down"));
    loadSecrets.mockResolvedValue({});
    const tunnelDown = setup([{ ...SOL }, { ...TUNNEL }], null);
    expect(await decideAutoPlan(tunnelDown)).toEqual({ memberIds: ["m-yuki", "m-ani"], together: false, fallback: true, fallbackNotice: none });
    expect(callOpenAiCompatible).toHaveBeenCalledTimes(1);
  });

  it("gives the routing prompt only to the owner of the orchestrator that is asked first", async () => {
    const input = setup([{ ...LOCAL }, { ...TUNNEL }]);
    const wanted = await localAutoRequest(input, "gin");
    expect(wanted).toMatchObject({ agentId: "sol", baseUrl: "http://localhost:1234/v1", model: "qwen" });
    expect(wanted?.candidates.map((c) => c.memberId).sort()).toEqual(["m-ani", "m-yuki"]);
    expect(wanted?.prompt.system).toContain("You are the Room Orchestrator");
    expect(wanted?.prompt.user).toContain("<room_name>Lab</room_name>");
    expect(await localAutoRequest(input, "ann")).toBeNull();
    expect(await localAutoRequest(setup([{ ...LOCAL }, { ...TUNNEL }], "luna"), "gin")).toBeNull();
    // @mentions and @everyone need no model at all.
    const mention = setup([{ ...LOCAL }]);
    expect(await localAutoRequest({ ...mention, message: { ...mention.message, body: "@Ani hi" } }, "gin")).toBeNull();
    expect(await localAutoRequest({ ...mention, message: { ...mention.message, body: "@everyone hi" } }, "gin")).toBeNull();
  });
});

describe("saving a Local LLM agent", () => {
  beforeEach(() => vi.resetAllMocks());
  const base = { name: "Sol", role: "advisor" as const, model: "qwen" };

  it("saves a Direct agent with a localhost address, no key and no stored secret", async () => {
    const db = database({ agents: [] });
    const { agentId } = await saveAgent("gin", { ...base, connector: "local_browser", localRunner: "lmstudio", baseUrl: "http://localhost:1234/v1/", canWriteBlackboard: false });
    expect(db["agents"]?.[0]).toMatchObject({ id: agentId, owner_id: "gin", connector: "local_browser", local_runner: "lmstudio", base_url: "http://localhost:1234/v1", model: "qwen", status: "connected", can_write_blackboard: false });
    expect(saveSecrets).not.toHaveBeenCalled();
  });

  it("refuses a Direct agent whose address is not on this PC", async () => {
    database({ agents: [] });
    for (const baseUrl of ["https://api.openai.com/v1", "http://192.168.1.20:1234/v1", "http://localhost.evil.com/v1", ""]) {
      await expect(saveAgent("gin", { ...base, connector: "local_browser", localRunner: "custom", baseUrl })).rejects.toThrow();
    }
    await expect(saveAgent("gin", { ...base, connector: "local_browser", baseUrl: "http://localhost:1234/v1" })).rejects.toThrow("Choose a local runner.");
  });

  it("saves a tunnel agent without a key, keeps the SSRF guard, and still asks other API agents for a key", async () => {
    const db = database({ agents: [] });
    await saveAgent("gin", { ...base, connector: "openai_compatible", localRunner: "ollama", baseUrl: "https://calm-river.trycloudflare.com/v1" });
    expect(db["agents"]?.[0]).toMatchObject({ connector: "openai_compatible", local_runner: "ollama", base_url: "https://calm-river.trycloudflare.com/v1" });
    expect(saveSecrets).not.toHaveBeenCalled();
    await expect(saveAgent("gin", { ...base, connector: "openai_compatible", localRunner: "ollama", baseUrl: "http://localhost:11434/v1" })).rejects.toThrow("Base URL must start with https://");
    await expect(saveAgent("gin", { ...base, connector: "openai_compatible", baseUrl: "https://api.groq.com/openai/v1" })).rejects.toThrow("Enter an API key.");
  });

  it("switches an existing Local LLM agent between the two roads", async () => {
    const db = database({ agents: [{ ...LOCAL, status: "connected" }] });
    await saveAgent("gin", { ...base, id: "sol", connector: "openai_compatible", localRunner: "lmstudio", baseUrl: "https://calm-river.trycloudflare.com/v1", apiKey: "tunnel-key" });
    expect(db["agents"]?.[0]).toMatchObject({ connector: "openai_compatible", local_runner: "lmstudio", base_url: "https://calm-river.trycloudflare.com/v1" });
    expect(saveSecrets).toHaveBeenCalledWith("sol", { apiKey: "tunnel-key" });
    saveSecrets.mockClear();
    await saveAgent("gin", { ...base, id: "sol", connector: "local_browser", localRunner: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1" });
    expect(db["agents"]?.[0]).toMatchObject({ connector: "local_browser", base_url: "http://127.0.0.1:1234/v1" });
    // The tunnel key is dropped when the agent goes back to the PC: it never sits beside another address.
    expect(saveSecrets).toHaveBeenCalledWith("sol", {});
  });

  it("lets a key-less tunnel address change freely, but never sends a saved key to a new address", async () => {
    const tunnel = { id: "luna", owner_id: "gin", connector: "openai_compatible", local_runner: "ollama", base_url: "https://old.trycloudflare.com/v1", model: "llama3.2", status: "connected" };
    const db = database({ agents: [{ ...tunnel }] });
    loadSecrets.mockResolvedValue({});
    await saveAgent("gin", { ...base, id: "luna", connector: "openai_compatible", localRunner: "ollama", baseUrl: "https://new.trycloudflare.com/v1" });
    expect(db["agents"]?.[0]?.["base_url"]).toBe("https://new.trycloudflare.com/v1");
    loadSecrets.mockResolvedValue({ apiKey: "saved" });
    await expect(saveAgent("gin", { ...base, id: "luna", connector: "openai_compatible", localRunner: "ollama", baseUrl: "https://other.trycloudflare.com/v1" })).rejects.toThrow(SAVED_KEY_OTHER_ADDRESS);
    expect(db["agents"]?.[0]?.["base_url"]).toBe("https://new.trycloudflare.com/v1");
  });

  it("still refuses to change the connection type of any other agent, or of someone else's agent", async () => {
    database({
      agents: [
        { id: "groq", owner_id: "gin", connector: "openai_compatible", local_runner: null, base_url: "https://api.groq.com/openai/v1" },
        { id: "yuki", owner_id: "gin", connector: "mcp_remote", local_runner: null },
        { ...LOCAL, id: "anns", owner_id: "ann" },
      ],
    });
    await expect(saveAgent("gin", { ...base, id: "groq", connector: "local_browser", localRunner: "lmstudio", baseUrl: "http://localhost:1234/v1" })).rejects.toThrow("An agent's connection type cannot be changed.");
    await expect(saveAgent("gin", { ...base, id: "yuki", connector: "local_browser", localRunner: "lmstudio", baseUrl: "http://localhost:1234/v1" })).rejects.toThrow("An agent's connection type cannot be changed.");
    await expect(saveAgent("gin", { ...base, id: "anns", connector: "local_browser", localRunner: "lmstudio", baseUrl: "http://localhost:1234/v1" })).rejects.toThrow("Agent not found.");
  });
});
