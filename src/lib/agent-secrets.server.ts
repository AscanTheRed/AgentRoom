import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptJson, encryptJson } from "./crypto.server";

export interface OAuthState {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  scope?: string;
  resource: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
}

export interface AgentSecretData {
  apiKey?: string;
  oauth?: OAuthState;
  pending?: { codeVerifier: string; createdAt: number };
}

export async function loadSecrets(agentId: string): Promise<AgentSecretData> {
  const { data, error } = await supabaseAdmin.from("agent_secrets").select("data_enc").eq("agent_id", agentId).maybeSingle();
  if (error) throw new Error("Could not load agent credentials.");
  if (!data) return {};
  return decryptJson<AgentSecretData>(data.data_enc);
}

export async function saveSecrets(agentId: string, secrets: AgentSecretData, oauthStateHash: string | null = null): Promise<void> {
  const { error } = await supabaseAdmin.from("agent_secrets").upsert({
    agent_id: agentId,
    data_enc: await encryptJson(secrets),
    oauth_state_hash: oauthStateHash,
    updated_at: new Date().toISOString(),
  }, { onConflict: "agent_id" });
  if (error) throw new Error("Could not save agent credentials.");
}
