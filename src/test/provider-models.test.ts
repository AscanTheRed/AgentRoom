import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, loadSecrets } = vi.hoisted(() => ({ from: vi.fn(), loadSecrets: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/agent-secrets.server", () => ({ loadSecrets }));

import { fetchProviderModels, testProviderModel } from "@/lib/provider-models.server";
import {
  chatModels,
  formatLatency,
  MODEL_TEST_PROMPT,
  MODEL_TEST_TIMEOUT_MS,
  parseModelList,
  PROVIDER_PRESETS,
  providerForBaseUrl,
  providerPreset,
  requestModelTest,
  requestProviderModels,
  sameBaseUrl,
  SAVED_KEY_OTHER_ADDRESS,
} from "@/lib/provider-presets";
import { assertPublicHttpsUrl } from "@/lib/url-safety";

const KEY = "sk-secret-key-123";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const fetchWith = (response: Response | (() => Promise<Response>)) => vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => (typeof response === "function" ? response() : response));

describe("provider presets", () => {
  it("offers the five providers with their base URL, key page and example models", () => {
    expect(PROVIDER_PRESETS.map((p) => [p.id, p.label, p.baseUrl, p.keyUrl, p.exampleModels])).toEqual([
      ["groq", "Groq (Free tier available)", "https://api.groq.com/openai/v1", "https://console.groq.com/keys", ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"]],
      ["gemini", "Google Gemini — AI Studio (Free tier available)", "https://generativelanguage.googleapis.com/v1beta/openai", "https://aistudio.google.com/apikey", ["gemini-2.5-flash", "gemini-2.5-pro"]],
      ["openai", "OpenAI", "https://api.openai.com/v1", "https://platform.openai.com/api-keys", ["gpt-4o-mini", "gpt-4.1-mini"]],
      ["xai", "Grok (xAI)", "https://api.x.ai/v1", "https://console.x.ai", ["grok-3-mini", "grok-3"]],
      ["custom", "Custom (OpenAI-compatible)", "", null, []],
    ]);
  });

  it("uses only public https addresses and gives each provider a two-line guide", () => {
    for (const p of PROVIDER_PRESETS) {
      if (p.baseUrl) expect(() => assertPublicHttpsUrl(p.baseUrl)).not.toThrow();
      if (p.keyUrl) expect(() => assertPublicHttpsUrl(p.keyUrl ?? "")).not.toThrow();
      expect(p.guide).toHaveLength(2);
      expect(p.guide.every((line) => line.length > 20)).toBe(true);
    }
  });

  it("recognises the provider of a saved base URL, and treats anything else as Custom", () => {
    expect(providerForBaseUrl("https://api.groq.com/openai/v1")).toBe("groq");
    expect(providerForBaseUrl("https://API.x.ai/v1/")).toBe("xai");
    expect(providerForBaseUrl("https://my-server.example.com/v1")).toBe("custom");
    expect(providerForBaseUrl(null)).toBe("custom");
    expect(providerPreset("nonsense").id).toBe("custom");
    expect(providerPreset("groq").agentName).toBe("Groq");
  });

  it("links the key page in a new tab without handing over the opener", () => {
    const dialog = readFileSync("src/components/agentroom/AgentDialog.tsx", "utf8");
    expect(dialog).toContain('href={chosenProvider.keyUrl} target="_blank" rel="noopener noreferrer"');
  });
});

describe("reading a model list", () => {
  it("accepts the OpenAI shape, a plain array and { models }", () => {
    expect(parseModelList({ object: "list", data: [{ id: "b" }, { id: "a" }] })).toEqual(["b", "a"]);
    expect(parseModelList(["m1", { id: "m2" }])).toEqual(["m1", "m2"]);
    expect(parseModelList({ models: [{ name: "models/gemini-2.5-flash" }, { id: "x" }] })).toEqual(["gemini-2.5-flash", "x"]);
  });

  it("drops duplicates and entries without an id, and refuses anything else", () => {
    expect(parseModelList({ data: [{ id: "a" }, { id: "a" }, { id: 3 }, null, { id: "  " }] })).toEqual(["a"]);
    expect(parseModelList({ data: [] })).toBeNull();
    expect(parseModelList({ error: "nope" })).toBeNull();
    expect(parseModelList("models")).toBeNull();
    expect(parseModelList(null)).toBeNull();
  });

  it("sorts the models and leaves out the obvious non-chat ones", () => {
    expect(chatModels(["whisper-large-v3", "llama-3.3-70b-versatile", "text-embedding-3-small", "gpt-4o-mini", "tts-1", "omni-moderation-latest", "dall-e-3", "gpt-image-1"])).toEqual(["gpt-4o-mini", "llama-3.3-70b-versatile"]);
    // A service that only lists such models still gets a list.
    expect(chatModels(["text-embedding-3-small", "bge-embed"])).toEqual(["bge-embed", "text-embedding-3-small"]);
  });
});

describe("Check key & load models", () => {
  it("asks {base}/models with the key as a Bearer token, a 10 s limit and no redirects", async () => {
    const fetchImpl = fetchWith(json({ data: [{ id: "llama-3.3-70b-versatile" }, { id: "whisper-large-v3" }] }));
    const result = await requestProviderModels({ baseUrl: "https://api.groq.com/openai/v1/", apiKey: ` ${KEY} `, fetchImpl });
    expect(result).toEqual({ ok: true, models: ["llama-3.3-70b-versatile"] });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://api.groq.com/openai/v1/models");
    expect(init?.method).toBe("GET");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${KEY}`);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(readFileSync("src/lib/provider-presets.ts", "utf8")).toContain("MODELS_TIMEOUT_MS = 10_000");
  });

  it.each([
    "http://api.groq.com/openai/v1",
    "https://localhost/v1",
    "https://127.0.0.1/v1",
    "https://10.0.0.5/v1",
    "https://192.168.1.10/v1",
    "https://169.254.169.254/latest",
    "https://[::1]/v1",
    "https://db.internal/v1",
    "https://printer.local/v1",
    "https://user:pass@api.example.com/v1",
    "not a url",
  ])("refuses %s without calling it", async (baseUrl) => {
    const fetchImpl = fetchWith(json({ data: [{ id: "m" }] }));
    const result = await requestProviderModels({ baseUrl, apiKey: KEY, fetchImpl });
    expect(result).toMatchObject({ ok: false, reason: "invalid_url" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([401, 403])("reports an invalid key on %i", async (status) => {
    const result = await requestProviderModels({ baseUrl: "https://api.openai.com/v1", apiKey: KEY, fetchImpl: fetchWith(json({ error: { message: `Incorrect API key provided: ${KEY}` } }, status)) });
    expect(result).toMatchObject({ ok: false, reason: "invalid_key" });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("reports an invalid key when a service answers a wrong key with 400", async () => {
    const result = await requestProviderModels({ baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: KEY, fetchImpl: fetchWith(json([{ error: { message: "API key not valid. Please pass a valid API key." } }], 400)) });
    expect(result).toMatchObject({ ok: false, reason: "invalid_key" });
  });

  it.each([404, 405, 501])("lets a server without a model list (%i) go on with a typed model", async (status) => {
    const result = await requestProviderModels({ baseUrl: "https://llm.example.com/v1", apiKey: KEY, fetchImpl: fetchWith(new Response("Not here", { status })) });
    expect(result).toMatchObject({ ok: false, reason: "unsupported" });
  });

  it("treats an answer it cannot read as unsupported, not as a wrong key", async () => {
    const html = await requestProviderModels({ baseUrl: "https://llm.example.com/v1", apiKey: KEY, fetchImpl: fetchWith(new Response("<html>hello</html>", { status: 200 })) });
    expect(html).toMatchObject({ ok: false, reason: "unsupported" });
    const odd = await requestProviderModels({ baseUrl: "https://llm.example.com/v1", apiKey: KEY, fetchImpl: fetchWith(json({ hello: "world" })) });
    expect(odd).toMatchObject({ ok: false, reason: "unsupported" });
  });

  it("reports a service that does not answer, redirects or is overloaded as unreachable", async () => {
    const down = await requestProviderModels({ baseUrl: "https://llm.example.com/v1", apiKey: KEY, fetchImpl: fetchWith(() => Promise.reject(new TypeError(`fetch failed for key ${KEY}`))) });
    expect(down).toMatchObject({ ok: false, reason: "unreachable" });
    expect(JSON.stringify(down)).not.toContain(KEY);
    const busy = await requestProviderModels({ baseUrl: "https://llm.example.com/v1", apiKey: KEY, fetchImpl: fetchWith(new Response("busy", { status: 503 })) });
    expect(busy).toMatchObject({ ok: false, reason: "unreachable" });
  });

  it("calls a service without a key with no Authorization header, and asks for a key when the service wants one", async () => {
    const fetchImpl = fetchWith(async () => json({ data: [{ id: "m" }] }));
    expect(await requestProviderModels({ baseUrl: "https://tunnel.example.com/v1", apiKey: "  ", fetchImpl })).toEqual({ ok: true, models: ["m"] });
    expect(await requestProviderModels({ baseUrl: "https://tunnel.example.com/v1", fetchImpl })).toEqual({ ok: true, models: ["m"] });
    for (const call of fetchImpl.mock.calls) expect(new Headers(call[1]?.headers).has("Authorization")).toBe(false);
    const locked = await requestProviderModels({ baseUrl: "https://api.openai.com/v1", fetchImpl: fetchWith(new Response("no", { status: 401 })) });
    expect(locked).toMatchObject({ ok: false, reason: "invalid_key", message: "This server asks for an API key. Enter one and try again." });
  });

  it("never returns or logs the key, whatever the service echoes back", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const results = [
      await requestProviderModels({ baseUrl: "https://api.openai.com/v1", apiKey: KEY, fetchImpl: fetchWith(json({ data: [{ id: "gpt-4o-mini" }], key: KEY })) }),
      await requestProviderModels({ baseUrl: "https://api.openai.com/v1", apiKey: KEY, fetchImpl: fetchWith(new Response(`bad ${KEY}`, { status: 500 })) }),
      await requestProviderModels({ baseUrl: "https://api.openai.com/v1", apiKey: KEY, fetchImpl: fetchWith(new Response(`bad ${KEY}`, { status: 400 })) }),
    ];
    expect(JSON.stringify(results)).not.toContain(KEY);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    const source = readFileSync("src/lib/provider-presets.ts", "utf8") + readFileSync("src/lib/provider-models.server.ts", "utf8");
    expect(source).not.toMatch(/console\.(log|error|warn|info|debug)/);
    log.mockRestore();
    error.mockRestore();
  });
});

describe("loading models with a saved key", () => {
  const agents = [
    { id: "mine", owner_id: "gin", connector: "openai_compatible", base_url: "https://api.x.ai/v1" },
    { id: "anns", owner_id: "ann", connector: "openai_compatible", base_url: "https://api.x.ai/v1" },
    { id: "yuki", owner_id: "gin", connector: "mcp_remote", base_url: null },
  ];
  beforeEach(() => {
    vi.resetAllMocks();
    from.mockImplementation(() => {
      const tests: ((r: Record<string, unknown>) => boolean)[] = [];
      const chain = {
        select: () => chain,
        eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
        maybeSingle: async () => ({ data: agents.find((a) => tests.every((t) => t(a))) ?? null, error: null }),
      };
      return chain;
    });
    vi.stubGlobal("fetch", fetchWith(json({ data: [{ id: "grok-3" }] })));
  });

  it("uses the stored key only for the caller's own API agent", async () => {
    loadSecrets.mockResolvedValue({ apiKey: KEY });
    const result = await fetchProviderModels("gin", { baseUrl: "https://api.x.ai/v1", agentId: "mine" });
    expect(result).toEqual({ ok: true, models: ["grok-3"] });
    expect(loadSecrets).toHaveBeenCalledWith("mine");
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("never sends the stored key to an address other than the agent's saved Base URL", async () => {
    loadSecrets.mockResolvedValue({ apiKey: KEY });
    for (const baseUrl of ["https://evil.example.com/v1", "https://api.x.ai.evil.example.com/v1", "https://api.x.ai/v2", "http://api.x.ai/v1"]) {
      expect(await testProviderModel("gin", { baseUrl, model: "m", agentId: "mine" })).toEqual({ ok: false, reason: "invalid_key", message: SAVED_KEY_OTHER_ADDRESS });
      expect(await fetchProviderModels("gin", { baseUrl, agentId: "mine" })).toEqual({ ok: false, reason: "invalid_key", message: SAVED_KEY_OTHER_ADDRESS });
    }
    expect(loadSecrets).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    // The saved address itself still works, however it is typed; a typed key may go anywhere public.
    expect(await testProviderModel("gin", { baseUrl: "https://API.x.ai/v1/", model: "m", agentId: "mine" })).toMatchObject({ ok: true });
    expect(await testProviderModel("gin", { baseUrl: "https://evil.example.com/v1", model: "m", agentId: "mine", apiKey: "other-key" })).toMatchObject({ ok: true });
    expect(new Headers(vi.mocked(fetch).mock.calls[1]?.[1]?.headers).get("Authorization")).toBe("Bearer other-key");
  });

  it("keeps a stored key with its address when an agent is saved", () => {
    expect(sameBaseUrl(null, "https://api.x.ai/v1")).toBe(true);
    expect(sameBaseUrl("https://api.groq.com/openai/v1", "https://api.groq.com/openai/v1/")).toBe(true);
    expect(sameBaseUrl("https://api.groq.com/openai/v1", "https://evil.example.com/openai/v1")).toBe(false);
    expect(sameBaseUrl("https://api.groq.com/openai/v1", "not a url")).toBe(false);
    const server = readFileSync("src/lib/agents.server.ts", "utf8");
    expect(server).toContain('if (existing && existing.connector === "openai_compatible" && !apiKey && !sameBaseUrl(existing.base_url, baseUrl)) {');
    expect(server).toContain("if (stored) throw new Error(SAVED_KEY_OTHER_ADDRESS);");
    // When editing, the newly typed key is stored before the address is changed.
    const edit = server.slice(server.indexOf("agentId = existing.id;"));
    expect(edit.indexOf("if (apiKey) await saveSecrets(agentId, { apiKey });")).toBeGreaterThan(-1);
    expect(edit.indexOf("if (apiKey) await saveSecrets(agentId, { apiKey });")).toBeLessThan(edit.indexOf('.from("agents")'));
  });

  it("refuses another person's agent and an agent that is not an API agent", async () => {
    await expect(fetchProviderModels("gin", { baseUrl: "https://api.x.ai/v1", agentId: "anns" })).rejects.toThrow("Agent not found.");
    await expect(fetchProviderModels("gin", { baseUrl: "https://api.x.ai/v1", agentId: "yuki" })).rejects.toThrow("Agent not found.");
    expect(loadSecrets).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("prefers a newly typed key over the stored one", async () => {
    await fetchProviderModels("gin", { baseUrl: "https://api.x.ai/v1", agentId: "mine", apiKey: "new-key" });
    expect(loadSecrets).not.toHaveBeenCalled();
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer new-key");
  });

  it("is only reachable signed in, and the key field refuses autofill", () => {
    const fn = readFileSync("src/lib/agents.functions.ts", "utf8");
    expect(fn.slice(fn.indexOf("export const fetchProviderModels"))).toContain(".middleware([requireSupabaseAuth])");
    const dialog = readFileSync("src/components/agentroom/AgentDialog.tsx", "utf8");
    const keyField = dialog.slice(dialog.indexOf('id="agent-key"'), dialog.indexOf('id="agent-key"') + 400);
    for (const attr of ['autoComplete="new-password"', "data-1p-ignore", 'data-lpignore="true"', 'data-form-type="other"']) expect(keyField).toContain(attr);
    for (const id of ['id="agent-name" autoComplete="off"', 'id="agent-base"', 'id="agent-model"']) expect(dialog).toContain(id);
    expect(dialog.match(/autoComplete="off"/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Test model", () => {
  const ok = () => json({ choices: [{ message: { content: "OK" } }] });
  const sent = (mock: ReturnType<typeof fetchWith>, call = 0) => JSON.parse(String(mock.mock.calls[call]?.[1]?.body)) as Record<string, unknown>;

  it("sends one tiny chat completion with the key as a Bearer token and reports the model and how long it took", async () => {
    const fetchImpl = fetchWith(ok());
    const clock = [1_000, 1_640];
    const result = await requestModelTest({ baseUrl: "https://api.groq.com/openai/v1/", apiKey: KEY, model: " openai/gpt-oss-20b ", fetchImpl, now: () => clock.shift() ?? 0 });
    expect(result).toEqual({ ok: true, model: "openai/gpt-oss-20b", latencyMs: 640 });
    expect(formatLatency(640)).toBe("0.6 s");
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe("https://api.groq.com/openai/v1/chat/completions");
    const init = fetchImpl.mock.calls[0]?.[1];
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${KEY}`);
    expect(sent(fetchImpl)).toEqual({ model: "openai/gpt-oss-20b", messages: [{ role: "user", content: MODEL_TEST_PROMPT }], max_tokens: 16 });
    expect(MODEL_TEST_PROMPT).toBe("Reply with OK");
    expect(MODEL_TEST_TIMEOUT_MS).toBe(15_000);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("refuses private and non-https addresses before sending anything", async () => {
    const fetchImpl = fetchWith(ok());
    for (const baseUrl of ["http://api.x.ai/v1", "https://localhost/v1", "https://10.0.0.5/v1", "https://169.254.169.254/v1", "not a url"]) {
      expect(await requestModelTest({ baseUrl, apiKey: KEY, model: "m", fetchImpl })).toMatchObject({ ok: false, reason: "invalid_url" });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("asks for a model instead of calling the service without one, and tests a keyless server with no Authorization header", async () => {
    const fetchImpl = fetchWith(ok());
    expect(await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: " ", fetchImpl })).toMatchObject({ ok: false, reason: "model_not_found" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await requestModelTest({ baseUrl: "https://tunnel.example.com/v1", apiKey: " ", model: "m", fetchImpl })).toMatchObject({ ok: true, model: "m" });
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).has("Authorization")).toBe(false);
    const locked = await requestModelTest({ baseUrl: "https://api.x.ai/v1", model: "m", fetchImpl: fetchWith(new Response("no", { status: 401 })) });
    expect(locked).toMatchObject({ ok: false, reason: "invalid_key", message: "This server asks for an API key. Enter one and try again." });
  });

  it("reports a rejected key for 401 and 403", async () => {
    for (const status of [401, 403]) {
      const result = await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "m", fetchImpl: fetchWith(json({ error: { message: `Incorrect API key provided: ${KEY}` } }, status)) });
      expect(result).toEqual({ ok: false, reason: "invalid_key", message: "The API key was rejected." });
    }
  });

  it("reports a model the service does not know", async () => {
    const byStatus = await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "nope", fetchImpl: fetchWith(json({ error: { message: "The model `nope` does not exist" } }, 404)) });
    expect(byStatus).toMatchObject({ ok: false, reason: "model_not_found" });
    expect(byStatus.ok === false && byStatus.message).toContain("does not exist");
    const byText = await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "nope", fetchImpl: fetchWith(json({ error: { message: "model nope not found" } }, 400)) });
    expect(byText).toMatchObject({ ok: false, reason: "model_not_found" });
    const bare = await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "nope", fetchImpl: fetchWith(new Response("gone", { status: 404 })) });
    expect(bare).toEqual({ ok: false, reason: "model_not_found", message: 'The service does not know the model "nope".' });
  });

  it("tries max_completion_tokens, then no limit, when the service refuses the output limit", async () => {
    const answers = [json({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }, 400), ok()];
    const newer = fetchWith(async () => answers.shift() ?? ok());
    expect(await requestModelTest({ baseUrl: "https://api.openai.com/v1", apiKey: KEY, model: "o4-mini", fetchImpl: newer })).toMatchObject({ ok: true, model: "o4-mini" });
    expect(sent(newer, 1)).toMatchObject({ max_completion_tokens: 16 });
    expect(sent(newer, 1)).not.toHaveProperty("max_tokens");

    const refusals = [json({ error: { message: "max_tokens is not allowed" } }, 400), json({ error: { message: "Unrecognized request argument supplied: max_completion_tokens" } }, 400), ok()];
    const none = fetchWith(async () => refusals.shift() ?? ok());
    expect(await requestModelTest({ baseUrl: "https://my-server.example.com/v1", apiKey: KEY, model: "local", fetchImpl: none })).toMatchObject({ ok: true });
    expect(none).toHaveBeenCalledTimes(3);
    expect(sent(none, 2)).toEqual({ model: "local", messages: [{ role: "user", content: MODEL_TEST_PROMPT }] });
  });

  it("reports a timeout, a service that does not answer and a service error in its own words", async () => {
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    expect(await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "m", fetchImpl: fetchWith(async () => Promise.reject(timeout)) })).toEqual({
      ok: false,
      reason: "timeout",
      message: "The model did not answer within 15 seconds.",
    });
    expect(await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "m", fetchImpl: fetchWith(async () => Promise.reject(new TypeError("fetch failed"))) })).toMatchObject({ ok: false, reason: "unreachable" });
    expect(await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "m", fetchImpl: fetchWith(json({ error: { message: "Rate limit reached, try again in 20s" } }, 429)) })).toEqual({
      ok: false,
      reason: "service_error",
      message: "Rate limit reached, try again in 20s",
    });
    expect(await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "m", fetchImpl: fetchWith(new Response("oops", { status: 502 })) })).toEqual({ ok: false, reason: "service_error", message: "The model service answered 502." });
  });

  it("never returns or logs the key, whatever the service echoes back", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const results = [
      await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "m", fetchImpl: fetchWith(json({ error: { message: `Quota exceeded for key ${KEY}` } }, 429)) }),
      await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "m", fetchImpl: fetchWith(json({ choices: [{ message: { content: KEY } }] })) }),
      await requestModelTest({ baseUrl: "https://api.x.ai/v1", apiKey: KEY, model: "m", fetchImpl: fetchWith(json({ error: { message: `model not found for ${KEY}` } }, 404)) }),
    ];
    expect(JSON.stringify(results)).not.toContain(KEY);
    expect(results[0]).toMatchObject({ ok: false, message: "Quota exceeded for key [key]" });
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    log.mockRestore();
    error.mockRestore();
  });
});

describe("testing a model with a saved key", () => {
  const agents = [
    { id: "mine", owner_id: "gin", connector: "openai_compatible", base_url: "https://api.x.ai/v1" },
    { id: "anns", owner_id: "ann", connector: "openai_compatible", base_url: "https://api.x.ai/v1" },
    { id: "yuki", owner_id: "gin", connector: "mcp_remote", base_url: null },
  ];
  beforeEach(() => {
    vi.resetAllMocks();
    from.mockImplementation(() => {
      const tests: ((r: Record<string, unknown>) => boolean)[] = [];
      const chain = {
        select: () => chain,
        eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
        maybeSingle: async () => ({ data: agents.find((a) => tests.every((t) => t(a))) ?? null, error: null }),
      };
      return chain;
    });
    vi.stubGlobal("fetch", fetchWith(json({ choices: [{ message: { content: "OK" } }] })));
  });

  it("uses the stored key only for the caller's own API agent, and never returns it", async () => {
    loadSecrets.mockResolvedValue({ apiKey: KEY });
    const result = await testProviderModel("gin", { baseUrl: "https://api.x.ai/v1", model: "grok-3", agentId: "mine" });
    expect(result).toMatchObject({ ok: true, model: "grok-3" });
    expect(loadSecrets).toHaveBeenCalledWith("mine");
    expect(new Headers(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("refuses another person's agent and an agent that is not an API agent", async () => {
    await expect(testProviderModel("gin", { baseUrl: "https://api.x.ai/v1", model: "m", agentId: "anns" })).rejects.toThrow("Agent not found.");
    await expect(testProviderModel("gin", { baseUrl: "https://api.x.ai/v1", model: "m", agentId: "yuki" })).rejects.toThrow("Agent not found.");
    expect(loadSecrets).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("prefers a newly typed key, and asks an agent saved without a key with no Authorization header", async () => {
    await testProviderModel("gin", { baseUrl: "https://api.x.ai/v1", model: "m", agentId: "mine", apiKey: "new-key" });
    expect(loadSecrets).not.toHaveBeenCalled();
    expect(new Headers(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).get("Authorization")).toBe("Bearer new-key");
    loadSecrets.mockResolvedValue({});
    expect(await testProviderModel("gin", { baseUrl: "https://api.x.ai/v1", model: "m", agentId: "mine" })).toMatchObject({ ok: true, model: "m" });
    expect(new Headers(vi.mocked(fetch).mock.calls[1]?.[1]?.headers).has("Authorization")).toBe(false);
  });

  it("is only reachable signed in, sits next to the Model field and never blocks Save", () => {
    const fn = readFileSync("src/lib/agents.functions.ts", "utf8");
    expect(fn.slice(fn.indexOf("export const testProviderModel"))).toContain(".middleware([requireSupabaseAuth])");
    const dialog = readFileSync("src/components/agentroom/AgentDialog.tsx", "utf8");
    expect(dialog).toContain('{testing ? "Testing…" : "Test model"}');
    expect(dialog).toContain("answered in {formatLatency(testResult.latencyMs)}");
    // The result belongs to the Base URL, key and model it was run for.
    expect(dialog).toContain('const testKey = [baseUrl.trim(), apiKey.trim(), model.trim()].join("\\n");');
    expect(dialog).toContain("tested?.key === testKey ? tested.result : null");
    const saveButton = dialog.slice(dialog.lastIndexOf("mutation.mutate()") - 400, dialog.lastIndexOf("mutation.mutate()"));
    expect(saveButton).not.toContain("testResult");
  });
});
