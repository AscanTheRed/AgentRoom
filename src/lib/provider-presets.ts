// Model services offered in the API agent wizard, and the pure rules for reading a service's
// model list. No I/O apart from the injected fetch: covered by src/test/provider-models.test.ts.
import { assertPublicHttpsUrl } from "./url-safety";

/** A model service the SERVER may call: a public https address. A browser asking its own PC passes the loopback rule instead. */
export type BaseUrlRule = (raw: string, label: string) => URL;
const NEEDS_KEY = "This server asks for an API key. Enter one and try again.";
function authHeader(apiKey: string): Record<string, string> {
  // Without a key no Authorization header is sent at all (a local model behind a tunnel needs none).
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

export type ProviderId = "groq" | "gemini" | "openai" | "xai" | "custom";

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  /** Empty for Custom: the person enters their own https endpoint. */
  baseUrl: string;
  /** The page where a key is created; null for Custom. */
  keyUrl: string | null;
  keyPageName: string;
  /** Two short lines for a normal user: how to get a key. */
  guide: [string, string];
  exampleModels: string[];
  /** The agent name suggested for a new agent. */
  agentName: string;
  keyPlaceholder: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "groq",
    label: "Groq (Free tier available)",
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    keyPageName: "Groq console",
    guide: ["Sign in to the Groq console (a free account is enough) and choose Create API Key.", "Copy the key right away, it is shown only once, and paste it in the next step."],
    exampleModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    agentName: "Groq",
    keyPlaceholder: "gsk_…",
  },
  {
    id: "gemini",
    label: "Google Gemini — AI Studio (Free tier available)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "https://aistudio.google.com/apikey",
    keyPageName: "Google AI Studio",
    guide: ["Sign in to Google AI Studio with your Google account and choose Create API key.", "Copy the key and paste it in the next step."],
    exampleModels: ["gemini-2.5-flash", "gemini-2.5-pro"],
    agentName: "Gemini",
    keyPlaceholder: "AIza…",
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    keyPageName: "OpenAI platform",
    guide: ["Sign in to the OpenAI platform and choose Create new secret key. OpenAI asks for billing details before a key works.", "Copy the key right away, it is shown only once, and paste it in the next step."],
    exampleModels: ["gpt-4o-mini", "gpt-4.1-mini"],
    agentName: "OpenAI",
    keyPlaceholder: "sk-…",
  },
  {
    id: "xai",
    label: "Grok (xAI)",
    baseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai",
    keyPageName: "xAI console",
    guide: ["Sign in to the xAI console, open API keys and create a key.", "Copy the key and paste it in the next step."],
    exampleModels: ["grok-3-mini", "grok-3"],
    agentName: "Grok",
    keyPlaceholder: "xai-…",
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    baseUrl: "",
    keyUrl: null,
    keyPageName: "",
    guide: ["Use any OpenAI-compatible server: you enter its https address yourself in the next step.", "Create the API key in that service's own dashboard and paste it in the next step."],
    exampleModels: [],
    agentName: "",
    keyPlaceholder: "API key",
  },
];

export const DEFAULT_PROVIDER: ProviderId = "groq";

export function providerPreset(id: string): ProviderPreset {
  const found = PROVIDER_PRESETS.find((p) => p.id === id) ?? PROVIDER_PRESETS.find((p) => p.id === "custom");
  if (!found) throw new Error("No provider presets.");
  return found;
}

function comparable(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, "");
}

/** The provider a saved base URL belongs to; anything unknown is Custom. */
export function providerForBaseUrl(baseUrl: string | null | undefined): ProviderId {
  const wanted = comparable(baseUrl ?? "");
  if (!wanted) return "custom";
  return PROVIDER_PRESETS.find((p) => p.baseUrl !== "" && comparable(p.baseUrl) === wanted)?.id ?? "custom";
}

/** Shown when a saved key is asked to travel to an address other than the one it was saved for. */
export const SAVED_KEY_OTHER_ADDRESS = "The saved API key is only used with this agent's saved Base URL. Enter the API key again to use a different Base URL.";

/**
 * Whether `wanted` is the address an agent's key was saved for (a missing saved address is the
 * default service). A stored key is only ever sent there: a key for another address must be typed.
 */
export function sameBaseUrl(saved: string | null | undefined, wanted: string): boolean {
  try {
    const clean = (value: string) => assertPublicHttpsUrl(value, "Base URL").toString().replace(/\/+$/, "");
    return clean(saved?.trim() || "https://api.x.ai/v1") === clean(wanted.trim());
  } catch {
    return false;
  }
}

export type ProviderModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; reason: "invalid_key" | "unsupported" | "unreachable" | "invalid_url"; message: string };

export const MODELS_TIMEOUT_MS = 10_000;
const MAX_MODELS = 500;
const NON_CHAT = /(embed|whisper|tts|audio|speech|transcri|moderation|dall-e|image|imagen|veo|rerank|guard)/i;

function modelId(entry: unknown): string | null {
  const raw =
    typeof entry === "string"
      ? entry
      : typeof entry === "object" && entry !== null
        ? ((entry as Record<string, unknown>)["id"] ?? (entry as Record<string, unknown>)["name"])
        : null;
  if (typeof raw !== "string") return null;
  // Google lists "models/gemini-…"; the chat endpoint takes the bare name.
  const id = raw.trim().replace(/^models\//, "");
  return id.length > 0 && id.length <= 120 ? id : null;
}

/**
 * The model ids in a service's answer: the OpenAI shape `{ data: [{ id }] }`, a plain array, or
 * `{ models: [...] }`. null when the answer is none of these or names no model.
 */
export function parseModelList(body: unknown): string[] | null {
  const record = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  const list = Array.isArray(body) ? body : Array.isArray(record?.["data"]) ? record["data"] : Array.isArray(record?.["models"]) ? record["models"] : null;
  if (!list) return null;
  const ids = [...new Set((list as unknown[]).flatMap((entry) => modelId(entry) ?? []))];
  return ids.length > 0 ? ids : null;
}

/** Sorted by name, without the obvious non-chat models (embeddings, audio, moderation, images) unless nothing else is left. */
export function chatModels(ids: readonly string[]): string[] {
  const sorted = [...ids].sort((a, b) => a.localeCompare(b));
  const chat = sorted.filter((id) => !NON_CHAT.test(id));
  return (chat.length > 0 ? chat : sorted).slice(0, MAX_MODELS);
}

/**
 * Asks a model service for its model list. The key travels only in the Authorization header: it is
 * never part of the result or of any message, and nothing here logs.
 */
export async function requestProviderModels(input: {
  baseUrl: string;
  /** Optional: left out or empty, the request carries no Authorization header. */
  apiKey?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  /** Which addresses are allowed; the public https rule unless the caller is a browser asking its own PC. */
  urlRule?: BaseUrlRule | undefined;
  /** Said when the service cannot be reached at all. */
  unreachableMessage?: string | undefined;
}): Promise<ProviderModelsResult> {
  let base: string;
  try {
    base = (input.urlRule ?? assertPublicHttpsUrl)(input.baseUrl, "Base URL").toString().replace(/\/+$/, "");
  } catch (error) {
    return { ok: false, reason: "invalid_url", message: error instanceof Error ? error.message : "Base URL is not a valid address." };
  }
  const apiKey = (input.apiKey ?? "").trim();
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(`${base}/models`, {
      method: "GET",
      headers: { ...authHeader(apiKey), Accept: "application/json" },
      // A redirect could point at a private address: it is refused, never followed.
      redirect: "error",
      signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "unreachable", message: input.unreachableMessage ?? "The service did not answer. Check the Base URL and try again." };
  }
  const invalidKey: ProviderModelsResult = { ok: false, reason: "invalid_key", message: apiKey ? "The service did not accept this API key. Check that it was copied completely and is still active." : NEEDS_KEY };
  if (response.status === 401 || response.status === 403) return invalidKey;
  const unsupported: ProviderModelsResult = { ok: false, reason: "unsupported", message: "This service does not offer a model list. You can type the model ID yourself." };
  if (!response.ok) {
    if (response.status === 400) {
      // Some services (Google) answer a wrong key with 400 instead of 401.
      const text = await response.text().catch(() => "");
      if (/api[\s_-]?key/i.test(text)) return invalidKey;
    }
    if (response.status === 429 || response.status >= 500) {
      if (response.status === 501) return unsupported;
      return { ok: false, reason: "unreachable", message: `The service is not available right now (status ${response.status}). Try again in a moment.` };
    }
    return unsupported;
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return unsupported;
  }
  const ids = parseModelList(body);
  return ids ? { ok: true, models: chatModels(ids) } : unsupported;
}

// ---- "Test model": one tiny chat completion ----

export type ModelTestResult =
  | { ok: true; model: string; latencyMs: number }
  | { ok: false; reason: "invalid_key" | "model_not_found" | "timeout" | "unreachable" | "invalid_url" | "service_error"; message: string };

export const MODEL_TEST_TIMEOUT_MS = 15_000;
export const MODEL_TEST_PROMPT = "Reply with OK";
export const MODEL_TEST_MAX_TOKENS = 16;
const TEST_ERROR_LIMIT = 200;

/** How the output limit is sent: the classic name, the newer one some models require, or not at all. */
const TOKEN_LIMITS: Record<string, number>[] = [{ max_tokens: MODEL_TEST_MAX_TOKENS }, { max_completion_tokens: MODEL_TEST_MAX_TOKENS }, {}];

function serviceMessage(body: unknown): string {
  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
  const error = record?.["error"];
  const text = typeof error === "string" ? error : typeof error === "object" && error !== null ? (error as Record<string, unknown>)["message"] : record?.["message"];
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}

/** "0.6 s" for the success line. */
export function formatLatency(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
}

/**
 * Sends one tiny chat completion ("Reply with OK", 16 tokens of output) to check that the model
 * answers with this key. A service that refuses the output limit is asked again with the newer
 * limit name and then without one, all within one 15 second limit. Failures are mapped as for an
 * agent's reply (openai-adapter.server.ts): 401/403 is a rejected key, anything else carries the
 * service's own message. The key travels only in the Authorization header: it is never part of
 * the result (it is removed from any service message) and nothing here logs.
 */
export async function requestModelTest(input: {
  baseUrl: string;
  /** Optional: left out or empty, the request carries no Authorization header. */
  apiKey?: string | undefined;
  model: string;
  fetchImpl?: typeof fetch | undefined;
  now?: (() => number) | undefined;
  urlRule?: BaseUrlRule | undefined;
  unreachableMessage?: string | undefined;
}): Promise<ModelTestResult> {
  let base: string;
  try {
    base = (input.urlRule ?? assertPublicHttpsUrl)(input.baseUrl, "Base URL").toString().replace(/\/+$/, "");
  } catch (error) {
    return { ok: false, reason: "invalid_url", message: error instanceof Error ? error.message : "Base URL is not a valid address." };
  }
  const apiKey = (input.apiKey ?? "").trim();
  const model = input.model.trim();
  const rejected = apiKey ? "The API key was rejected." : NEEDS_KEY;
  if (!model) return { ok: false, reason: "model_not_found", message: "Choose or type a model first." };
  const now = input.now ?? Date.now;
  const started = now();
  const signal = AbortSignal.timeout(MODEL_TEST_TIMEOUT_MS);
  let lastMessage = "";
  for (const limit of TOKEN_LIMITS) {
    let response: Response;
    try {
      response = await (input.fetchImpl ?? fetch)(`${base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader(apiKey), Accept: "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "user", content: MODEL_TEST_PROMPT }], ...limit }),
        // A redirect could point at a private address: it is refused, never followed.
        redirect: "error",
        signal,
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") return { ok: false, reason: "timeout", message: `The model did not answer within ${MODEL_TEST_TIMEOUT_MS / 1000} seconds.` };
      return { ok: false, reason: "unreachable", message: input.unreachableMessage ?? "The model service did not respond. Check the Base URL and try again." };
    }
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "invalid_key", message: rejected };
    if (response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: true, model, latencyMs: Math.max(0, now() - started) };
    }
    const body: unknown = await response.json().catch(() => null);
    // The service's own words, without the key should it ever quote it back.
    lastMessage = (apiKey ? serviceMessage(body).split(apiKey).join("[key]") : serviceMessage(body)).slice(0, TEST_ERROR_LIMIT);
    const refusesLimit = (response.status === 400 || response.status === 422) && /max_(completion_)?tokens|unsupported (parameter|value)|unrecognized (request )?argument|extra inputs/i.test(lastMessage);
    if (refusesLimit) continue;
    if (response.status === 404 || /model.{0,60}(not found|does not exist|not exist|unknown|not supported|decommissioned|no access)|(unknown|invalid|no such) model/i.test(lastMessage)) {
      return { ok: false, reason: "model_not_found", message: lastMessage ? `Model not found: ${lastMessage}` : `The service does not know the model "${model}".` };
    }
    if (response.status === 400 && /api[\s_-]?key/i.test(lastMessage)) return { ok: false, reason: "invalid_key", message: rejected };
    return { ok: false, reason: "service_error", message: lastMessage || `The model service answered ${response.status}.` };
  }
  return { ok: false, reason: "service_error", message: lastMessage || "The model service refused the test request." };
}
