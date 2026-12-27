import { AdapterError } from "./adapter-error";
import { chatBody, chatHeaders, readChatReply, type AdapterReply, type ChatCompletion } from "./openai-chat";
import type { AgentPrompt } from "./turns";
import { assertPublicHttpsUrl } from "./url-safety";

export const DEFAULT_BASE_URL = "https://api.x.ai/v1";

export type { AdapterReply };

export async function callOpenAiCompatible(input: {
  baseUrl: string;
  model: string;
  /** Empty for a server that needs no key (a local model behind an https tunnel): no Authorization header is sent. */
  apiKey?: string | null | undefined;
  systemPrompt: string | null;
  prompt: AgentPrompt;
  allowBlackboard: boolean;
  /** Shorter limit for quick decisions; replies keep the default. */
  timeoutMs?: number;
}): Promise<AdapterReply> {
  const base = assertPublicHttpsUrl(input.baseUrl, "Base URL").toString().replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: chatHeaders(input.apiKey),
      body: JSON.stringify(chatBody(input)),
      signal: AbortSignal.timeout(input.timeoutMs ?? 120_000),
    });
  } catch {
    throw new AdapterError("error", "the model service did not respond");
  }
  if (response.status === 401 || response.status === 403) {
    throw new AdapterError("needs_auth", (input.apiKey ?? "").trim() ? "the API key was rejected" : "the model service asks for an API key");
  }
  const payload = (await response.json().catch(() => null)) as ChatCompletion | null;
  if (!response.ok) {
    throw new AdapterError("error", payload?.error?.message ?? `the model service answered ${response.status}`);
  }
  return readChatReply(payload);
}
