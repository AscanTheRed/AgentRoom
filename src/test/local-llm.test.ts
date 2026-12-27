import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { orchestratorOptions } from "@/components/agentroom/AutoOrchestratorSelect";
import { connectorLabel } from "@/components/agentroom/bits";
import { AGENT_TYPES, DEFAULT_START, startingPreset } from "@/lib/agent-presets";
import { autoModeAvailable, browserOrchestrator, canBeAutoOrchestrator, isOrchestratorConnector, orchestratorAgents, orchestratorsToAsk, serverOrchestrators, type OrchestratorAgent } from "@/lib/auto-mode";
import {
  answerLocalTurn,
  assertLoopbackUrl,
  callLocalModel,
  connectorForRoad,
  isLoopbackUrl,
  isTunnelUrl,
  LOCAL_DIRECT_NOTE,
  LOCAL_OFFLINE,
  LOCAL_RUNNERS,
  LOCAL_UNREACHABLE_HELP,
  localPort,
  localRunner,
  normalizeLoopbackUrl,
  pickLocalSpeakers,
  roadForConnector,
  tunnelCommand,
  withV1,
  type LocalTurn,
} from "@/lib/local-llm";
import { callOpenAiCompatible } from "@/lib/openai-adapter.server";
import { chatHeaders } from "@/lib/openai-chat";
import { requestModelTest, requestProviderModels } from "@/lib/provider-presets";
import { assertPublicHttpsUrl } from "@/lib/url-safety";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const fetchWith = (response: () => Response | Promise<Response>) => vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response());
const refused = () => fetchWith(() => Promise.reject(new TypeError("Failed to fetch")));
const PROMPT = { system: "Room rules.", user: "[Gin]: hello" };
afterEach(() => vi.unstubAllGlobals());

describe("Local LLM runner presets", () => {
  it("offers LM Studio, Ollama, Atomic Chat and Custom with their address, port and setup tip", () => {
    expect(LOCAL_RUNNERS.map((r) => [r.id, r.label, r.baseUrl, r.port, r.tip])).toEqual([
      ["lmstudio", "LM Studio", "http://localhost:1234/v1", 1234, "In LM Studio: Developer → Server Settings → Enable CORS (for Direct mode)."],
      ["ollama", "Ollama", "http://localhost:11434/v1", 11434, "Set OLLAMA_ORIGINS=* (or http://localhost:3000) and restart Ollama (for Direct mode)."],
      ["atomic", "Atomic Chat", "http://localhost:1337/v1", 1337, "In Atomic Chat: Settings → Local API Server → pick Default Model → Start Server (port 1337)."],
      ["custom", "Custom", "", 8080, "Use any OpenAI-compatible local server and enable CORS for Direct mode."],
    ]);
    expect(localRunner("custom").placeholder).toBe("http://localhost:8080/v1");
    expect(localRunner("nonsense").id).toBe("custom");
    for (const r of LOCAL_RUNNERS) if (r.baseUrl) expect(isLoopbackUrl(r.baseUrl)).toBe(true);
  });

  it("is the 4th agent type card, with its own copy, next to the three existing ones", () => {
    expect(AGENT_TYPES.map((t) => t.title)).toEqual(["API", "MCP Server", "Incoming agent", "Local LLM"]);
    expect(AGENT_TYPES[3]).toMatchObject({ tab: "local", text: "Run a model on your own PC with LM Studio, Ollama, Atomic Chat, or any OpenAI-compatible local server." });
    expect(startingPreset("local", DEFAULT_START.local)).toMatchObject({ tab: "local" });
    expect(connectorLabel("local_browser")).toBe("Local LLM");
    // A Local LLM agent keeps its name on the tunnel road, where it is stored as an API agent.
    expect(connectorLabel("openai_compatible", "ollama")).toBe("Local LLM");
    expect(connectorLabel("openai_compatible", null)).toBe("API");
  });

  it("tailors the tunnel command to the runner's port", () => {
    expect(tunnelCommand(localRunner("lmstudio").port)).toBe("cloudflared tunnel --url http://localhost:1234");
    expect(tunnelCommand(localPort("http://localhost:11434/v1", 8080))).toBe("cloudflared tunnel --url http://localhost:11434");
    expect(tunnelCommand(localPort("http://127.0.0.1:1337/v1", 8080))).toBe("cloudflared tunnel --url http://localhost:1337");
    expect(tunnelCommand(localPort("http://localhost:9000/v1", 8080))).toBe("cloudflared tunnel --url http://localhost:9000");
    expect(localPort("not a url", 8080)).toBe(8080);
    expect(localPort("https://evil.example.com:7000/v1", 8080)).toBe(8080);
  });

  it("maps the two roads to their stored connector", () => {
    expect(connectorForRoad("direct")).toBe("local_browser");
    expect(connectorForRoad("tunnel")).toBe("openai_compatible");
    expect(roadForConnector("local_browser")).toBe("direct");
    expect(roadForConnector("openai_compatible")).toBe("tunnel");
  });
});

describe("localhost address validation (Direct from this browser)", () => {
  it.each(["http://localhost:1234/v1", "http://127.0.0.1:11434/v1", "http://[::1]:1337/v1", "https://localhost:8443/v1", "http://LOCALHOST:8080/v1", "http://127.9.9.9:1/v1"])("accepts %s", (url) => {
    expect(() => assertLoopbackUrl(url)).not.toThrow();
  });

  it.each([
    "http://192.168.1.10:1234/v1",
    "http://10.0.0.5:1234/v1",
    "http://localhost.evil.com/v1",
    "http://127.0.0.1.evil.com/v1",
    "http://evil.com/localhost",
    "http://user:pass@localhost:1234/v1",
    "http://localhost@evil.com/v1",
    "https://api.openai.com/v1",
    "ftp://localhost/v1",
    "file:///etc/passwd",
    "localhost:1234",
    "",
  ])("rejects %s", (url) => {
    expect(() => assertLoopbackUrl(url)).toThrow();
    expect(isLoopbackUrl(url)).toBe(false);
  });

  it("saves a tidy address and adds /v1 only when no path was typed", () => {
    expect(normalizeLoopbackUrl(" http://localhost:1234/v1/ ")).toBe("http://localhost:1234/v1");
    expect(withV1("http://localhost:1234")).toBe("http://localhost:1234/v1");
    expect(withV1("https://calm-river.trycloudflare.com/")).toBe("https://calm-river.trycloudflare.com/v1");
    expect(withV1("https://calm-river.trycloudflare.com/v1/")).toBe("https://calm-river.trycloudflare.com/v1");
    expect(withV1("https://host.example.com/api/openai")).toBe("https://host.example.com/api/openai");
    expect(withV1("not a url")).toBe("not a url");
    expect(withV1("  ")).toBe("");
  });

  it("never lets the server-side rule accept a localhost address, and never lets a tunnel be one", () => {
    for (const url of ["http://localhost:1234/v1", "https://localhost:1234/v1", "https://127.0.0.1/v1", "https://[::1]/v1"]) {
      expect(() => assertPublicHttpsUrl(url)).toThrow();
      expect(isTunnelUrl(url)).toBe(false);
    }
    expect(isTunnelUrl("https://calm-river.trycloudflare.com/v1")).toBe(true);
    expect(isTunnelUrl("http://calm-river.trycloudflare.com/v1")).toBe(false);
  });
});

describe("road 1: direct from this browser", () => {
  it("loads the model list from localhost with the loopback rule and no Authorization header when no key is set", async () => {
    const fetchImpl = fetchWith(() => json({ data: [{ id: "qwen2.5-7b" }, { id: "llama3.2" }] }));
    const result = await requestProviderModels({ baseUrl: "http://localhost:1234/v1", urlRule: assertLoopbackUrl, unreachableMessage: LOCAL_UNREACHABLE_HELP, fetchImpl });
    expect(result).toEqual({ ok: true, models: ["llama3.2", "qwen2.5-7b"] });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe("http://localhost:1234/v1/models");
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).has("Authorization")).toBe(false);
  });

  it("sends an optional key as a Bearer token", async () => {
    const fetchImpl = fetchWith(() => json({ data: [{ id: "m" }] }));
    await requestProviderModels({ baseUrl: "http://localhost:1234/v1", apiKey: "lm-studio", urlRule: assertLoopbackUrl, fetchImpl });
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe("Bearer lm-studio");
  });

  it("explains what to do when the server is not running or CORS is off, and refuses any other address", async () => {
    const models = await requestProviderModels({ baseUrl: "http://localhost:1234/v1", urlRule: assertLoopbackUrl, unreachableMessage: LOCAL_UNREACHABLE_HELP, fetchImpl: refused() });
    expect(models).toEqual({ ok: false, reason: "unreachable", message: LOCAL_UNREACHABLE_HELP });
    expect(LOCAL_UNREACHABLE_HELP).toMatch(/running/);
    expect(LOCAL_UNREACHABLE_HELP).toMatch(/CORS/);
    const test = await requestModelTest({ baseUrl: "http://localhost:1234/v1", model: "m", urlRule: assertLoopbackUrl, unreachableMessage: LOCAL_UNREACHABLE_HELP, fetchImpl: refused() });
    expect(test).toEqual({ ok: false, reason: "unreachable", message: LOCAL_UNREACHABLE_HELP });
    const fetchImpl = fetchWith(() => json({}));
    expect(await requestProviderModels({ baseUrl: "http://192.168.0.2:1234/v1", urlRule: assertLoopbackUrl, fetchImpl })).toMatchObject({ ok: false, reason: "invalid_url" });
    expect(await requestModelTest({ baseUrl: "https://evil.example.com/v1", model: "m", urlRule: assertLoopbackUrl, fetchImpl })).toMatchObject({ ok: false, reason: "invalid_url" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("tests a model with one tiny chat completion on localhost", async () => {
    const fetchImpl = fetchWith(() => json({ choices: [{ message: { content: "OK" } }] }));
    expect(await requestModelTest({ baseUrl: "http://localhost:11434/v1", model: "llama3.2", urlRule: assertLoopbackUrl, fetchImpl })).toMatchObject({ ok: true, model: "llama3.2" });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe("http://localhost:11434/v1/chat/completions");
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).has("Authorization")).toBe(false);
  });

  it("shows the always-visible note and runs both checks in the browser, never through the server", () => {
    expect(LOCAL_DIRECT_NOTE).toBe("Active while AgentRoom is open on the PC running the model.");
    const dialog = readFileSync("src/components/agentroom/AgentDialog.tsx", "utf8");
    expect(dialog).toContain("? requestProviderModels({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), urlRule: assertLoopbackUrl, unreachableMessage: LOCAL_UNREACHABLE_HELP })");
    expect(dialog).toContain("? await requestModelTest({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: model.trim(), urlRule: assertLoopbackUrl, unreachableMessage: LOCAL_UNREACHABLE_HELP })");
    expect(dialog).toContain('{check.isPending ? "Testing…" : "Test & load models"}');
    const step = readFileSync("src/components/agentroom/LocalLlmConnection.tsx", "utf8");
    expect(step).toContain("{LOCAL_DIRECT_NOTE}");
    expect(step).toContain("Direct from this browser");
    expect(step).toContain("Via HTTPS tunnel / API");
  });

  it("is never fetched by the server: no server module asks a loopback address", () => {
    for (const file of ["orchestrator.server.ts", "local-turns.server.ts", "auto-mode.server.ts", "agents.server.ts", "provider-models.server.ts", "summary.server.ts", "openai-adapter.server.ts"]) {
      const source = readFileSync(`src/lib/${file}`, "utf8");
      expect(source).not.toMatch(/callLocalModel|pickLocalSpeakers|answerLocalTurn|assertLoopbackUrl/);
    }
    // Every server-side model call still passes the public https rule.
    expect(readFileSync("src/lib/openai-adapter.server.ts", "utf8")).toContain('assertPublicHttpsUrl(input.baseUrl, "Base URL")');
    expect(readFileSync("src/lib/provider-models.server.ts", "utf8")).not.toContain("urlRule");
  });
});

describe("road 2: via https tunnel, API key optional", () => {
  it("omits the Authorization header for an empty key instead of sending 'Bearer '", () => {
    expect(chatHeaders("")).toEqual({ "Content-Type": "application/json" });
    expect(chatHeaders("   ")).toEqual({ "Content-Type": "application/json" });
    expect(chatHeaders(undefined)).toEqual({ "Content-Type": "application/json" });
    expect(chatHeaders(null)).toEqual({ "Content-Type": "application/json" });
    expect(chatHeaders(" sk-1 ")).toEqual({ "Content-Type": "application/json", Authorization: "Bearer sk-1" });
  });

  it("calls a keyless tunnel from the server with no Authorization header, and still sends a saved key", async () => {
    const fetchMock = fetchWith(() => json({ choices: [{ message: { content: "Hi from the tunnel" } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const base = { baseUrl: "https://calm-river.trycloudflare.com/v1", model: "llama3.2", systemPrompt: null, prompt: PROMPT, allowBlackboard: false };
    for (const apiKey of [undefined, "", "  ", null]) {
      await expect(callOpenAiCompatible({ ...base, apiKey })).resolves.toEqual({ text: "Hi from the tunnel" });
    }
    for (const call of fetchMock.mock.calls) expect(new Headers(call[1]?.headers).has("Authorization")).toBe(false);
    await callOpenAiCompatible({ ...base, apiKey: "sk-live" });
    expect(new Headers(fetchMock.mock.calls.at(-1)?.[1]?.headers).get("Authorization")).toBe("Bearer sk-live");
  });

  it("keeps the SSRF guard: the server refuses localhost and private addresses even without a key", async () => {
    const fetchMock = fetchWith(() => json({}));
    vi.stubGlobal("fetch", fetchMock);
    for (const baseUrl of ["http://localhost:1234/v1", "https://localhost:1234/v1", "https://127.0.0.1/v1", "https://192.168.1.4/v1", "https://[::1]/v1"]) {
      await expect(callOpenAiCompatible({ baseUrl, model: "m", systemPrompt: null, prompt: PROMPT, allowBlackboard: false })).rejects.toThrow();
      expect(await requestProviderModels({ baseUrl })).toMatchObject({ ok: false, reason: "invalid_url" });
      expect(await requestModelTest({ baseUrl, model: "m" })).toMatchObject({ ok: false, reason: "invalid_url" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no longer skips or refuses an agent without a stored key anywhere on the server", () => {
    expect(readFileSync("src/lib/auto-mode.server.ts", "utf8")).not.toContain("if (!secrets.apiKey) continue;");
    expect(readFileSync("src/lib/orchestrator.server.ts", "utf8")).not.toContain("it has no API key");
    expect(readFileSync("src/lib/summary.server.ts", "utf8")).not.toContain("!secrets.apiKey");
    const save = readFileSync("src/lib/agents.server.ts", "utf8");
    expect(save).toContain('if (!existing && !apiKey && !localRunner) throw new Error("Enter an API key.");');
  });
});

describe("the browser answers a turn of its owner's Local LLM agent", () => {
  const turn: LocalTurn = { turnId: "t1", agentId: "a1", baseUrl: "http://localhost:1234/v1", model: "qwen", systemPrompt: "You are Sol.", prompt: PROMPT, allowBlackboard: true };

  it("posts the same prompt to localhost, with the owner's instructions and the Blackboard tool", async () => {
    const fetchImpl = fetchWith(() => json({ choices: [{ message: { content: "Hello Gin" } }] }));
    expect(await answerLocalTurn(turn, { fetchImpl })).toEqual({ turnId: "t1", text: "Hello Gin" });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe("http://localhost:1234/v1/chat/completions");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    const body = JSON.parse(String(init?.body)) as { model: string; messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] };
    expect(body.model).toBe("qwen");
    expect(body.messages[0]?.content).toContain("Room rules.");
    expect(body.messages[0]?.content).toContain("<owner_instructions>\nYou are Sol.\n</owner_instructions>");
    expect(body.messages[1]).toEqual({ role: "user", content: "[Gin]: hello" });
    expect(body.tools?.[0]?.function.name).toBe("write_blackboard");
  });

  it("reports a write_blackboard note only when the agent may write notes", async () => {
    const withNote = () => json({ choices: [{ message: { content: "Saved it.", tool_calls: [{ function: { name: "write_blackboard", arguments: JSON.stringify({ title: " Plan ", body: "Step 1" }) } }] } }] });
    expect(await answerLocalTurn(turn, { fetchImpl: fetchWith(withNote) })).toEqual({ turnId: "t1", text: "Saved it.", note: { title: "Plan", body: "Step 1" } });
    const quiet = fetchWith(withNote);
    expect(await answerLocalTurn({ ...turn, allowBlackboard: false }, { fetchImpl: quiet })).toEqual({ turnId: "t1", text: "Saved it." });
    expect(JSON.parse(String(quiet.mock.calls[0]?.[1]?.body))).not.toHaveProperty("tools");
  });

  it("reports an unreachable or CORS-blocked localhost, a slow model and a model error instead of throwing", async () => {
    expect(await answerLocalTurn(turn, { fetchImpl: refused() })).toEqual({ turnId: "t1", error: { reason: "unreachable", message: LOCAL_OFFLINE } });
    const slow = fetchWith(() => Promise.reject(Object.assign(new Error("timed out"), { name: "TimeoutError" })));
    expect(await answerLocalTurn(turn, { fetchImpl: slow, timeoutMs: 5000 })).toMatchObject({ error: { reason: "timeout" } });
    const broken = fetchWith(() => json({ error: { message: "model not loaded" } }, 500));
    expect(await answerLocalTurn(turn, { fetchImpl: broken })).toEqual({ turnId: "t1", error: { reason: "error", message: "model not loaded" } });
    expect(await answerLocalTurn(turn, { fetchImpl: fetchWith(() => json({ choices: [{ message: { content: "  " } }] })) })).toMatchObject({ error: { reason: "error" } });
  });

  it("refuses to call anything that is not on this PC", async () => {
    const fetchImpl = fetchWith(() => json({}));
    expect(await callLocalModel({ baseUrl: "https://evil.example.com/v1", model: "m", systemPrompt: null, prompt: PROMPT, allowBlackboard: false, fetchImpl })).toMatchObject({ ok: false, reason: "error" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("Room Orchestrator eligibility with Local LLM agents", () => {
  const agent = (id: string, owner_id: string, connector: string, model: string | null = "m", created_at = "2026-01-01T00:00:00Z"): OrchestratorAgent => ({ id, owner_id, connector, model, created_at });
  const local = agent("local", "gin", "local_browser", "qwen", "2026-02-01T00:00:00Z");
  const tunnel = agent("tunnel", "gin", "openai_compatible", "llama3.2", "2026-03-01T00:00:00Z");

  it("lets a Direct agent and a key-less tunnel agent satisfy ✨ Natural and be saved as the orchestrator", () => {
    expect(isOrchestratorConnector("local_browser")).toBe(true);
    expect(isOrchestratorConnector("openai_compatible")).toBe(true);
    expect(isOrchestratorConnector("mcp_remote")).toBe(false);
    expect(isOrchestratorConnector("external")).toBe(false);
    expect(canBeAutoOrchestrator(local, "gin", [])).toBe(true);
    expect(canBeAutoOrchestrator(tunnel, "gin", [])).toBe(true);
    // Another person's Local LLM agent only when it sits in the room; never without a model.
    expect(canBeAutoOrchestrator(agent("anns", "ann", "local_browser"), "gin", [])).toBe(false);
    expect(canBeAutoOrchestrator(agent("anns", "ann", "local_browser"), "gin", ["anns"])).toBe(true);
    expect(canBeAutoOrchestrator(agent("empty", "gin", "local_browser", null), "gin", [])).toBe(false);
    expect(autoModeAvailable(false, true)).toBe(true);
  });

  it("lists both kinds in the Natural orchestrator picker, and nothing that cannot orchestrate", () => {
    const options = orchestratorOptions([
      { id: "local", name: "Sol", connector: "local_browser", model: "qwen" },
      { id: "tunnel", name: "Luna", connector: "openai_compatible", model: "llama3.2" },
      { id: "yuki", name: "Yuki", connector: "mcp_remote", model: null },
      { id: "grok", name: "Grok Bot", connector: "external", model: null },
      { id: "empty", name: "Empty", connector: "local_browser", model: null },
    ]);
    expect(options).toEqual([
      { id: "local", name: "Sol", model: "qwen" },
      { id: "tunnel", name: "Luna", model: "llama3.2" },
    ]);
    expect(readFileSync("src/components/agentroom/RoomSettingsDialog.tsx", "utf8")).toContain("options={orchestratorOptions(owner ? (ownAgents ?? []) : [])}");
  });

  it("includes them in the Automatic order, and a chosen one is the only one asked", () => {
    const usable = orchestratorAgents([], [tunnel, local, agent("yuki", "gin", "mcp_remote")], "gin");
    expect(usable.map((a) => a.id)).toEqual(["local", "tunnel"]);
    expect(orchestratorsToAsk(usable, "tunnel")).toEqual({ explicit: true, agents: [tunnel] });
    expect(orchestratorsToAsk(usable, "local")).toEqual({ explicit: true, agents: [local] });
    expect(orchestratorsToAsk(usable, null)).toEqual({ explicit: false, agents: [local, tunnel] });
  });

  it("asks a Direct orchestrator only from its owner's browser, and only when it is the one asked first", () => {
    expect(browserOrchestrator([local, tunnel], "gin")).toBe(local);
    expect(browserOrchestrator([local, tunnel], "ann")).toBeNull();
    expect(browserOrchestrator([tunnel, local], "gin")).toBeNull();
    expect(browserOrchestrator([], "gin")).toBeNull();
    // The server only ever calls the ones it can reach.
    expect(serverOrchestrators([local, tunnel]).map((a) => a.id)).toEqual(["tunnel"]);
    expect(serverOrchestrators([local])).toEqual([]);
  });

  it("is also allowed by the database guard", () => {
    const sql = readFileSync("drizzle/migrations/0029_local_llm_agents.sql", "utf8");
    expect(sql).toContain("a.connector IN ('openai_compatible', 'local_browser')");
    expect(sql).toContain("'external'::text, 'local_browser'::text");
    expect(sql).toContain("REVOKE ALL ON public.local_agent_turns FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("ALTER TABLE public.local_agent_turns ENABLE ROW LEVEL SECURITY;");
    expect(sql).not.toMatch(/CREATE POLICY/);
  });
});

describe("the browser asks its Local LLM orchestrator who replies", () => {
  const request = {
    agentId: "local",
    baseUrl: "http://localhost:1234/v1",
    model: "qwen",
    prompt: { system: "Pick speakers.", user: "<agents>- Yuki\n- Ani</agents>" },
    candidates: [
      { memberId: "m-yuki", name: "Yuki", role: "companion" },
      { memberId: "m-ani", name: "Ani", role: "companion" },
    ],
  };

  it("returns the chosen member ids in the model's order, with a neutral prompt and no tools", async () => {
    const fetchImpl = fetchWith(() => json({ choices: [{ message: { content: '{"speakers": ["Ani", "Yuki"]}' } }] }));
    expect(await pickLocalSpeakers(request, { fetchImpl })).toEqual(["m-ani", "m-yuki"]);
    const body = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as { messages: { content: string }[] };
    expect(body.messages[0]?.content).toBe("Pick speakers.");
    expect(body).not.toHaveProperty("tools");
  });

  it("gives null, so the server decides, when localhost is unreachable, slow or answers with anything but the JSON", async () => {
    expect(await pickLocalSpeakers(request, { fetchImpl: refused() })).toBeNull();
    expect(await pickLocalSpeakers(request, { fetchImpl: fetchWith(() => Promise.reject(Object.assign(new Error("slow"), { name: "TimeoutError" }))) })).toBeNull();
    expect(await pickLocalSpeakers(request, { fetchImpl: fetchWith(() => json({ choices: [{ message: { content: "I think Ani should answer." } }] })) })).toBeNull();
    expect(await pickLocalSpeakers(request, { fetchImpl: fetchWith(() => json({ choices: [{ message: { content: '{"speakers": ["Nobody"]}' } }] })) })).toBeNull();
    expect(await pickLocalSpeakers(request, { fetchImpl: fetchWith(() => json({ error: { message: "boom" } }, 500)) })).toBeNull();
  });

  it("hands the picks to the planner before the run is planned, and waits at most about 9 seconds", () => {
    const hook = readFileSync("src/hooks/use-local-llm.ts", "utf8");
    expect(hook).toContain('if (state.current.turnMode !== "auto" || !state.current.hasLocal');
    const page = readFileSync("src/routes/_authenticated/app.$roomId.tsx", "utf8");
    expect(page).toContain(".then((autoPicks) => orchestrate({ data: { roomId, messageId, ...(autoPicks ? { autoPicks } : {}) } }))");
    expect(readFileSync("src/lib/local-llm.ts", "utf8")).toContain("export const LOCAL_AUTO_TIMEOUT_MS = 9_000;");
  });
});
