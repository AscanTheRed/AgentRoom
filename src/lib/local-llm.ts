// Local LLM agents: a model the owner runs on their own PC (LM Studio, Ollama, Atomic Chat or any
// OpenAI-compatible local server). Two roads: "direct" (connector local_browser: the owner's
// browser talks to localhost, the server never does) and "tunnel" (connector openai_compatible:
// the server calls a public https tunnel). No I/O apart from the injected fetch and this
// browser's storage: covered by src/test/local-llm.test.ts.
import { parseAutoDecision, type AutoCandidate } from "./auto-mode";
import { buildVisionMessages, cleanVisionDescription, LOCAL_VISION_TIMEOUT_MS } from "./vision";
import { parseRecognition, visionMaxTokens, withRecognitionPrompt, type RecognitionCandidate } from "./recognition";
import { chatBody, chatHeaders, cleanNote, readChatReply, type AdapterReply, type ChatCompletion } from "./openai-chat";
import type { AgentPrompt } from "./turns";
import { assertPublicHttpsUrl } from "./url-safety";

export type LocalRunnerId = "lmstudio" | "ollama" | "atomic" | "custom";
export type LocalRoad = "direct" | "tunnel";
export const LOCAL_BROWSER = "local_browser";

export interface LocalRunnerPreset {
  id: LocalRunnerId;
  label: string;
  /** The address the runner listens on by default; empty for Custom, which the person types. */
  baseUrl: string;
  port: number;
  placeholder: string;
  /** One line: how to make the runner reachable. */
  tip: string;
  /** The agent name suggested for a new agent. */
  agentName: string;
}

export const LOCAL_RUNNERS: LocalRunnerPreset[] = [
  {
    id: "lmstudio",
    label: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    port: 1234,
    placeholder: "http://localhost:1234/v1",
    tip: "In LM Studio: Developer → Server Settings → Enable CORS (for Direct mode).",
    agentName: "LM Studio",
  },
  {
    id: "ollama",
    label: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    port: 11434,
    placeholder: "http://localhost:11434/v1",
    tip: "Set OLLAMA_ORIGINS=* (or http://localhost:3000) and restart Ollama (for Direct mode).",
    agentName: "Ollama",
  },
  {
    id: "atomic",
    label: "Atomic Chat",
    baseUrl: "http://localhost:1337/v1",
    port: 1337,
    placeholder: "http://localhost:1337/v1",
    tip: "In Atomic Chat: Settings → Local API Server → pick Default Model → Start Server (port 1337).",
    agentName: "Atomic Chat",
  },
  {
    id: "custom",
    label: "Custom",
    baseUrl: "",
    port: 8080,
    placeholder: "http://localhost:8080/v1",
    tip: "Use any OpenAI-compatible local server and enable CORS for Direct mode.",
    agentName: "",
  },
];

export const DEFAULT_LOCAL_RUNNER: LocalRunnerId = "lmstudio";
export const LOCAL_TYPE_TEXT = "Run a model on your own PC with LM Studio, Ollama, Atomic Chat, or any OpenAI-compatible local server.";
export const LOCAL_DIRECT_NOTE = "Active while AgentRoom is open on the PC running the model.";
export const LOCAL_TUNNEL_NOTE = "Always on — works on mobile & Agent-only rooms.";
/** The status note of a turn nobody on the owner's PC could answer. */
export const LOCAL_OFFLINE = "Local PC offline or unreachable";
export const LOCAL_UNREACHABLE_HELP =
  "Could not reach the local server. Check that it is running on this PC and that CORS is enabled for this site (see the tip above), and allow access to your local network if the browser asks.";

export function isLocalRunnerId(value: unknown): value is LocalRunnerId {
  return LOCAL_RUNNERS.some((r) => r.id === value);
}

export function localRunner(id: string | null | undefined): LocalRunnerPreset {
  const found = LOCAL_RUNNERS.find((r) => r.id === id) ?? LOCAL_RUNNERS.find((r) => r.id === "custom");
  if (!found) throw new Error("No local runner presets.");
  return found;
}

/** Which road a saved Local LLM agent uses. */
export function roadForConnector(connector: string): LocalRoad {
  return connector === LOCAL_BROWSER ? "direct" : "tunnel";
}

export function connectorForRoad(road: LocalRoad): "local_browser" | "openai_compatible" {
  return road === "direct" ? "local_browser" : "openai_compatible";
}

function isLoopbackHost(host: string): boolean {
  if (host === "localhost" || host === "[::1]") return true;
  const parts = host.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255) && parts[0] === "127";
}

/**
 * A "Direct from this browser" address: http(s) on this very PC (localhost, 127.x.x.x or [::1])
 * and nothing else. Only a browser ever calls it; the server never fetches such an address.
 */
export function assertLoopbackUrl(raw: string, label = "Base URL"): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`${label} is not a valid address.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`${label} must start with http://`);
  if (url.username || url.password) throw new Error(`${label} must not contain a username or password.`);
  if (!isLoopbackHost(url.hostname.toLowerCase())) throw new Error(`${label} must be an address on this PC, such as http://localhost:1234/v1.`);
  return url;
}

export function isLoopbackUrl(raw: string): boolean {
  try {
    assertLoopbackUrl(raw);
    return true;
  } catch {
    return false;
  }
}

/** The address as it is saved and called: no trailing slash, no query or fragment. */
function tidy(url: URL): string {
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/+$/, "");
}

/** The saved form of a Direct address. Throws when it is not on this PC. */
export function normalizeLoopbackUrl(raw: string): string {
  return tidy(assertLoopbackUrl(raw));
}

/**
 * Adds the usual "/v1" to an address typed without a path (a tunnel address copied from the
 * terminal, or "http://localhost:1234"). An address that already has a path is left alone, and so
 * is anything that is not an address yet.
 */
export function withV1(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  try {
    const url = new URL(text);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || (url.pathname !== "/" && url.pathname !== "")) return text.replace(/\/+$/, "");
    url.pathname = "/v1";
    return tidy(url);
  } catch {
    return text;
  }
}

/** The port a local address listens on, for the tunnel command; `fallback` when it names none. */
export function localPort(baseUrl: string, fallback: number): number {
  try {
    const url = assertLoopbackUrl(baseUrl);
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : fallback;
  } catch {
    return fallback;
  }
}

/** The one command that opens an https tunnel to the local server. */
export function tunnelCommand(port: number): string {
  return `cloudflared tunnel --url http://localhost:${port}`;
}

/** Whether a tunnel address can be saved: a public https address (the same rule the server applies). */
export function isTunnelUrl(raw: string): boolean {
  try {
    assertPublicHttpsUrl(raw, "Base URL");
    return true;
  } catch {
    return false;
  }
}

// ---- The optional key of a Direct agent: kept in this browser only, never sent to AgentRoom ----

const KEY_PREFIX = "agentroom:local-llm-key:";

export function readLocalKey(agentId: string): string {
  try {
    return typeof window === "undefined" ? "" : (window.localStorage.getItem(KEY_PREFIX + agentId) ?? "");
  } catch {
    return "";
  }
}

export function writeLocalKey(agentId: string, key: string): void {
  try {
    if (typeof window === "undefined") return;
    if (key.trim()) window.localStorage.setItem(KEY_PREFIX + agentId, key.trim());
    else window.localStorage.removeItem(KEY_PREFIX + agentId);
  } catch {
    // storage is unavailable: the agent then runs without a key
  }
}

// ---- Asking the local model from the browser ----

export const LOCAL_REPLY_TIMEOUT_MS = 110_000;
export const LOCAL_AUTO_TIMEOUT_MS = 9_000;

export type LocalChatResult = ({ ok: true } & AdapterReply) | { ok: false; reason: "unreachable" | "timeout" | "error"; message: string };

/**
 * One chat completion against the owner's local server, straight from the browser. Never throws:
 * a server that is not running, CORS that is switched off and a slow model each get their own
 * reason. A redirect is refused, so the request can never leave this PC.
 */
export async function callLocalModel(input: {
  baseUrl: string;
  model: string;
  apiKey?: string | null | undefined;
  systemPrompt: string | null | undefined;
  prompt: AgentPrompt;
  allowBlackboard: boolean;
  timeoutMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}): Promise<LocalChatResult> {
  let base: string;
  try {
    base = normalizeLoopbackUrl(input.baseUrl);
  } catch (error) {
    return { ok: false, reason: "error", message: error instanceof Error ? error.message : "Base URL is not a valid address." };
  }
  const timeoutMs = input.timeoutMs ?? LOCAL_REPLY_TIMEOUT_MS;
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(`${base}/chat/completions`, {
      method: "POST",
      headers: chatHeaders(input.apiKey),
      body: JSON.stringify(chatBody(input)),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") return { ok: false, reason: "timeout", message: `the local model did not answer within ${Math.round(timeoutMs / 1000)} seconds` };
    return { ok: false, reason: "unreachable", message: LOCAL_OFFLINE };
  }
  if (response.status === 401 || response.status === 403) return { ok: false, reason: "error", message: "the local server rejected the API key" };
  const payload = (await response.json().catch(() => null)) as ChatCompletion | null;
  if (!response.ok) return { ok: false, reason: "error", message: (payload?.error?.message ?? `the local server answered ${response.status}`).slice(0, 200) };
  try {
    return { ok: true, ...readChatReply(payload) };
  } catch (error) {
    return { ok: false, reason: "error", message: error instanceof Error ? error.message : "the model returned an empty reply" };
  }
}

/** A turn handed to the owner's browser: the same prompt a server-side API agent would get. */
export interface LocalTurn {
  turnId: string;
  agentId: string;
  baseUrl: string;
  model: string;
  systemPrompt: string | null;
  prompt: AgentPrompt;
  allowBlackboard: boolean;
}

/** What the browser reports back for a turn: the reply, or why there is none. */
export type LocalTurnReport =
  | { turnId: string; text: string; note?: { title: string; body: string } }
  | { turnId: string; error: { reason: "unreachable" | "timeout" | "error"; message: string } };

/** Runs one handed-out turn against localhost and returns what to report. Never throws. */
export async function answerLocalTurn(turn: LocalTurn, opts: { apiKey?: string | undefined; fetchImpl?: typeof fetch | undefined; timeoutMs?: number | undefined } = {}): Promise<LocalTurnReport> {
  const result = await callLocalModel({
    baseUrl: turn.baseUrl,
    model: turn.model,
    apiKey: opts.apiKey,
    systemPrompt: turn.systemPrompt,
    prompt: turn.prompt,
    allowBlackboard: turn.allowBlackboard,
    timeoutMs: opts.timeoutMs,
    fetchImpl: opts.fetchImpl,
  });
  if (!result.ok) return { turnId: turn.turnId, error: { reason: result.reason, message: result.message } };
  // A note is only reported when the turn allowed one.
  const note = turn.allowBlackboard ? cleanNote(result.note?.title, result.note?.body) : undefined;
  return { turnId: turn.turnId, text: result.text, ...(note ? { note } : {}) };
}

/** What the browser needs to ask its local model who should reply in a ✨ Natural room. */
export interface LocalAutoRequest {
  agentId: string;
  baseUrl: string;
  model: string;
  prompt: AgentPrompt;
  candidates: AutoCandidate[];
}

/**
 * The Room Orchestrator call of a ✨ Natural room, made by the browser against localhost: the
 * chosen member ids in speaking order, or null when the local server is unreachable, slow or
 * answers with anything but the expected JSON. The caller then lets the server decide.
 */
export async function pickLocalSpeakers(request: LocalAutoRequest, opts: { apiKey?: string | undefined; fetchImpl?: typeof fetch | undefined; timeoutMs?: number | undefined } = {}): Promise<string[] | null> {
  const result = await callLocalModel({
    baseUrl: request.baseUrl,
    model: request.model,
    apiKey: opts.apiKey,
    // Neutral: the agent's own persona plays no part in choosing who speaks.
    systemPrompt: null,
    prompt: request.prompt,
    allowBlackboard: false,
    timeoutMs: opts.timeoutMs ?? LOCAL_AUTO_TIMEOUT_MS,
    fetchImpl: opts.fetchImpl,
  });
  return result.ok ? parseAutoDecision(result.text, request.candidates) : null;
}

/**
 * Calls a Direct (browser -> localhost) vision model to produce a neutral English image description.
 * Ignores the agent's persona and uses a generous timeout for local vision models.
 */
export async function describeImageLocal(input: {
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
  dataUrl: string;
  userText?: string | undefined;
  candidates?: readonly RecognitionCandidate[] | undefined;
  timeoutMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}): Promise<{ ok: true; description: string; recognizedMemberIds: string[] } | { ok: false; message: string }> {
  let base: string;
  try {
    base = normalizeLoopbackUrl(input.baseUrl);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Local model address is invalid." };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${base}/chat/completions`, {
      method: "POST",
      headers: chatHeaders(input.apiKey),
      body: JSON.stringify({
        model: input.model,
        messages: withRecognitionPrompt(buildVisionMessages(input.dataUrl, input.userText), input.candidates ?? []),
        max_tokens: visionMaxTokens(input.candidates ?? []),
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? LOCAL_VISION_TIMEOUT_MS),
    });
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") {
      return { ok: false, message: "The local vision model took too long to describe the image." };
    }
    return { ok: false, message: "The local vision model could not be reached from this browser." };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, message: "The local model rejected the API key." };
  }
  const payload = (await response.json().catch(() => null)) as ChatCompletion | null;
  if (!response.ok) {
    return { ok: false, message: payload?.error?.message ?? `The local vision model answered ${response.status}.` };
  }
  const raw = payload?.choices?.[0]?.message?.content ?? "";
  const parsed = parseRecognition(raw, input.candidates ?? []);
  const description = cleanVisionDescription(parsed.text);
  if (!description) return { ok: false, message: "The local vision model returned an empty description." };
  return { ok: true, description, recognizedMemberIds: parsed.recognizedMemberIds };
}
