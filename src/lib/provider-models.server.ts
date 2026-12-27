// Loads a model service's model list and tests a model for the API agent wizard, with a typed key
// or, when editing, the caller's own stored key. The key never leaves the server.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadSecrets } from "./agent-secrets.server";
import { requestModelTest, requestProviderModels, sameBaseUrl, SAVED_KEY_OTHER_ADDRESS, type ModelTestResult, type ProviderModelsResult } from "./provider-presets";

type ResolvedKey = { apiKey: string; refused: string | null };

/**
 * The typed key, or the stored key of an API agent the caller owns. The stored key is released only
 * for the Base URL saved with that agent, so it can never be sent to another address. An agent
 * saved without a key (a local model behind a tunnel) is asked without one: no Authorization header.
 */
async function resolveKey(userId: string, input: { baseUrl: string; apiKey?: string | undefined; agentId?: string | undefined }): Promise<ResolvedKey> {
  const typed = input.apiKey?.trim() ?? "";
  if (typed || !input.agentId) return { apiKey: typed, refused: null };
  // Only the agent's owner may use its stored key.
  const { data: agent } = await supabaseAdmin.from("agents").select("id, connector, base_url").eq("id", input.agentId).eq("owner_id", userId).maybeSingle();
  if (!agent || agent.connector !== "openai_compatible") throw new Error("Agent not found.");
  if (!sameBaseUrl(agent.base_url, input.baseUrl)) return { apiKey: "", refused: SAVED_KEY_OTHER_ADDRESS };
  const saved = (await loadSecrets(agent.id)).apiKey ?? "";
  return { apiKey: saved, refused: null };
}

export async function fetchProviderModels(userId: string, input: { baseUrl: string; apiKey?: string | undefined; agentId?: string | undefined }): Promise<ProviderModelsResult> {
  const key = await resolveKey(userId, input);
  if (key.refused) return { ok: false, reason: "invalid_key", message: key.refused };
  return requestProviderModels({ baseUrl: input.baseUrl, apiKey: key.apiKey });
}

/** "Test model" in the agent editor: one tiny chat completion with the typed key or the caller's own stored key. */
export async function testProviderModel(userId: string, input: { baseUrl: string; model: string; apiKey?: string | undefined; agentId?: string | undefined }): Promise<ModelTestResult> {
  const key = await resolveKey(userId, input);
  if (key.refused) return { ok: false, reason: "invalid_key", message: key.refused };
  return requestModelTest({ baseUrl: input.baseUrl, apiKey: key.apiKey, model: input.model });
}
