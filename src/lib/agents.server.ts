import { getRequest } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { AgentAccentColor } from "./accent-colors";
import { loadSecrets, saveSecrets } from "./agent-secrets.server";
import { normalizeAvatar } from "./avatars";
import { appearanceToStore } from "./appearance";
import { LOCAL_BROWSER, normalizeLoopbackUrl, type LocalRunnerId } from "./local-llm";
import { revokeAgentOAuth, startOAuth } from "./mcp-oauth.server";
import { museSettings } from "./muse";
import { oauthCallbackUrl } from "./permissions";
import { sameBaseUrl, SAVED_KEY_OTHER_ADDRESS } from "./provider-presets";
import { encryptJson } from "./crypto.server";
import { cleanWebhookUrl, newAccessToken } from "./tokens.server";
import type { GrokBotWebhookState } from "./grokbot-status";
import { normalizeWebhookSecret, type WebhookTrigger } from "./turns";
import { assertPublicHttpsUrl } from "./url-safety";
import { sendTestWebhook } from "./webhooks.server";

export interface SaveAgentInput {
  id?: string | undefined;
  name: string;
  role: "companion" | "advisor" | "specialist";
  connector: "mcp_remote" | "openai_compatible" | "external" | "local_browser";
  /** Local LLM agents only (both roads): the runner picked in the wizard. */
  localRunner?: LocalRunnerId | undefined;
  baseUrl?: string | undefined;
  model?: string | undefined;
  apiKey?: string | undefined;
  systemPrompt?: string | undefined;
  canWriteBlackboard?: boolean | undefined;
  /** LLM agents only: true = enabled, false = explicitly disabled, null = auto-detect, undefined = keep saved. */
  supportsVision?: boolean | null | undefined;
  mcpUrl?: string | undefined;
  /** A value sets the avatar, null removes it, undefined keeps the saved one. */
  avatar?: string | null | undefined;
  /** Optional appearance text. Undefined keeps the saved value. */
  appearance?: string | null | undefined;
  /** Message border color: a palette key or a custom "#rrggbb" sets it, null returns to the default (role) color, undefined keeps the saved one. */
  accentColor?: AgentAccentColor | null | undefined;
  /** External agents only. webhookSecret: a string sets it, null clears it, undefined keeps the saved one. */
  webhookUrl?: string | null | undefined;
  webhookSecret?: string | null | undefined;
  webhookTrigger?: WebhookTrigger | undefined;
  /** External agents only. Leaving isMuse out keeps the saved Muse choice and address. */
  isMuse?: boolean | undefined;
  museEmail?: string | null | undefined;
  /** External agents only: which kind was chosen (Grok Bot, Muse or Other). */
  incomingKind?: "grokbot" | "muse" | "other" | undefined;
}

/** `token` is set once, when a reusable external agent is created: it is never readable again. */
export interface SaveAgentResult {
  agentId: string;
  token: string | null;
}

async function ownedAgent(userId: string, agentId: string) {
  const { data } = await supabaseAdmin.from("agents").select("id, connector, mcp_url, base_url, status, local_runner, appearance").eq("id", agentId).eq("owner_id", userId).maybeSingle();
  if (!data) throw new Error("Agent not found.");
  return data;
}

async function saveExternalAgent(userId: string, input: SaveAgentInput, existingId: string | null, avatarField: { avatar_url?: string | null; accent_color?: AgentAccentColor | null; appearance?: string | null }): Promise<SaveAgentResult> {
  const webhookUrl = cleanWebhookUrl(input.webhookUrl);
  const webhookTrigger: WebhookTrigger = input.webhookTrigger ?? "all";
  const secret = input.webhookSecret === undefined ? undefined : normalizeWebhookSecret(input.webhookSecret);
  const secretField = secret === undefined ? {} : { webhook_secret_enc: secret ? await encryptJson(secret) : null };
  let museField = input.isMuse === undefined ? {} : museSettings(input.isMuse, input.museEmail);
  let kindField: { incoming_kind?: "grokbot" | "muse" | "other" } =
    input.incomingKind === undefined ? {} : { incoming_kind: input.incomingKind };
  // An explicit type decides both fields together; the token and room memberships stay as they are.
  if (input.incomingKind !== undefined) {
    museField = museSettings(input.incomingKind === "muse", input.museEmail);
  } else if (input.isMuse === true) {
    kindField = { incoming_kind: "muse" };
  } else if (input.isMuse === false) {
    if (existingId) {
      const { data: saved, error } = await supabaseAdmin.from("agent_mcp_tokens").select("incoming_kind, is_muse").eq("agent_id", existingId).maybeSingle();
      if (error) throw new Error("Could not load the agent's type.");
      kindField = { incoming_kind: !saved?.is_muse && saved?.incoming_kind === "grokbot" ? "grokbot" : "other" };
    } else {
      kindField = { incoming_kind: "other" };
    }
  }

  if (existingId) {
    const { error } = await supabaseAdmin.from("agents").update({ name: input.name, role: input.role, ...avatarField }).eq("id", existingId);
    if (error) throw new Error("Could not save the agent.");
    const { error: hookError } = await supabaseAdmin
      .from("agent_mcp_tokens")
      .update({ webhook_url: webhookUrl, webhook_trigger: webhookTrigger, ...secretField, ...museField, ...kindField, updated_at: new Date().toISOString() })
      .eq("agent_id", existingId);
    if (hookError) throw new Error("Could not save the webhook.");
    return { agentId: existingId, token: null };
  }

  const { data, error } = await supabaseAdmin
    .from("agents")
    .insert({ name: input.name, role: input.role, connector: "external", owner_id: userId, status: "connected", ...avatarField })
    .select("id")
    .single();
  if (error || !data) throw new Error("Could not save the agent.");
  const { token, hash, hint } = await newAccessToken();
  const { error: tokenError } = await supabaseAdmin.from("agent_mcp_tokens").insert({
    agent_id: data.id,
    token_hash: hash,
    token_hint: hint,
    webhook_url: webhookUrl,
    webhook_trigger: webhookTrigger,
    ...secretField,
    ...museField,
    ...kindField,
  });
  if (tokenError) {
    await supabaseAdmin.from("agents").delete().eq("id", data.id);
    throw new Error("Could not create the agent's token.");
  }
  return { agentId: data.id, token };
}

export async function saveAgent(userId: string, input: SaveAgentInput): Promise<SaveAgentResult> {
  const existing = input.id ? await ownedAgent(userId, input.id) : null;
  // Only a Local LLM agent may change how it connects, and only between its two roads:
  // "Direct from this browser" (local_browser) and "Via HTTPS tunnel / API" (openai_compatible).
  const localRoads = ["openai_compatible", LOCAL_BROWSER];
  const switchingRoad = Boolean(existing && existing.local_runner && input.localRunner && localRoads.includes(existing.connector) && localRoads.includes(input.connector));
  if (existing && existing.connector !== input.connector && !switchingRoad) throw new Error("An agent's connection type cannot be changed.");
  const apiKey = input.apiKey?.trim();
  // The look of the agent (avatar and message border color); each is kept as saved when left out.
  const avatarField = {
    ...(input.avatar === undefined ? {} : { avatar_url: normalizeAvatar(input.avatar, userId) }),
    ...(input.accentColor === undefined ? {} : { accent_color: input.accentColor }),
  };
  const appearanceField =
    input.appearance === undefined
      ? {}
      : {
          appearance: appearanceToStore({
            typed: input.appearance ?? "",
            previous: existing?.appearance,
            mcpUrl: input.connector === "mcp_remote" ? input.mcpUrl : existing?.mcp_url,
          }),
        };
  if (input.connector === "external") return saveExternalAgent(userId, input, existing?.id ?? null, { ...avatarField, ...appearanceField });

  if (input.connector === LOCAL_BROWSER) {
    // "Direct from this browser": the address is on the owner's own PC. It is only stored here;
    // the server never fetches it, and no key is kept on the server for it.
    if (!input.localRunner) throw new Error("Choose a local runner.");
    const baseUrl = normalizeLoopbackUrl(input.baseUrl ?? "");
    const model = input.model?.trim();
    if (!model) throw new Error("Enter a model name.");
    const fields = {
      name: input.name,
      role: input.role,
      connector: LOCAL_BROWSER,
      local_runner: input.localRunner,
      base_url: baseUrl,
      model,
      system_prompt: input.systemPrompt?.trim() || null,
      can_write_blackboard: input.canWriteBlackboard ?? true,
      ...(input.supportsVision === undefined ? {} : { supports_vision: input.supportsVision }),
      status: "connected",
      status_detail: null,
      ...avatarField,
      ...appearanceField,
    };
    if (existing) {
      // Leaving the tunnel road: a key saved for the tunnel address is dropped before the address changes.
      if (existing.connector !== LOCAL_BROWSER) await saveSecrets(existing.id, {});
      const { error } = await supabaseAdmin.from("agents").update(fields).eq("id", existing.id);
      if (error) throw new Error("Could not save the agent.");
      return { agentId: existing.id, token: null };
    }
    const { data, error } = await supabaseAdmin.from("agents").insert({ ...fields, owner_id: userId }).select("id").single();
    if (error || !data) throw new Error("Could not save the agent.");
    return { agentId: data.id, token: null };
  }

  if (input.connector === "openai_compatible") {
    const baseUrl = assertPublicHttpsUrl(input.baseUrl?.trim() || "https://api.x.ai/v1", "Base URL").toString().replace(/\/+$/, "");
    const model = input.model?.trim();
    if (!model) throw new Error("Enter a model name.");
    // A Local LLM agent behind an https tunnel needs no key; every other API agent does.
    const localRunner = input.localRunner ?? (existing?.local_runner as LocalRunnerId | null | undefined) ?? null;
    if (!existing && !apiKey && !localRunner) throw new Error("Enter an API key.");
    // A stored key stays with the address it was saved for: a new address needs its own key.
    // An agent saved without a key has nothing to protect, so its address may change freely.
    if (existing && existing.connector === "openai_compatible" && !apiKey && !sameBaseUrl(existing.base_url, baseUrl)) {
      const stored = localRunner ? (await loadSecrets(existing.id)).apiKey : "stored";
      if (stored) throw new Error(SAVED_KEY_OTHER_ADDRESS);
    }
    const fields = {
      name: input.name,
      role: input.role,
      base_url: baseUrl,
      model,
      system_prompt: input.systemPrompt?.trim() || null,
      can_write_blackboard: input.canWriteBlackboard ?? true,
      ...(input.supportsVision === undefined ? {} : { supports_vision: input.supportsVision }),
      ...(switchingRoad ? { connector: "openai_compatible", status: "connected", status_detail: null } : {}),
      ...(localRunner ? { local_runner: localRunner } : {}),
      ...avatarField,
      ...appearanceField,
    };
    let agentId: string;
    if (existing) {
      agentId = existing.id;
      // The new key replaces the old one before the address changes, so the old key never sits beside a new address.
      if (apiKey) await saveSecrets(agentId, { apiKey });
      const { error } = await supabaseAdmin
        .from("agents")
        .update(apiKey ? { ...fields, status: "connected", status_detail: null } : fields)
        .eq("id", agentId);
      if (error) throw new Error("Could not save the agent.");
    } else {
      const { data, error } = await supabaseAdmin
        .from("agents")
        .insert({ ...fields, owner_id: userId, connector: "openai_compatible", status: "connected" })
        .select("id")
        .single();
      if (error || !data) throw new Error("Could not save the agent.");
      agentId = data.id;
    }
    if (apiKey && !existing) await saveSecrets(agentId, { apiKey });
    return { agentId, token: null };
  }

  const mcpUrl = assertPublicHttpsUrl(input.mcpUrl ?? "", "MCP server URL").toString();
  if (existing) {
    const urlChanged = existing.mcp_url !== mcpUrl;
    const { error } = await supabaseAdmin
      .from("agents")
      .update({
        name: input.name,
        role: input.role,
        mcp_url: mcpUrl,
        ...avatarField,
        ...appearanceField,
        ...(urlChanged ? { status: "needs_auth", status_detail: null } : {}),
      })
      .eq("id", existing.id);
    if (error) throw new Error("Could not save the agent.");
    if (urlChanged) await saveSecrets(existing.id, {});
    return { agentId: existing.id, token: null };
  }
  const { data, error } = await supabaseAdmin
    .from("agents")
    .insert({ name: input.name, role: input.role, connector: "mcp_remote", mcp_url: mcpUrl, owner_id: userId, status: "needs_auth", ...avatarField, ...appearanceField })
    .select("id")
    .single();
  if (error || !data) throw new Error("Could not save the agent.");
  return { agentId: data.id, token: null };
}

async function ownedExternalAgent(userId: string, agentId: string) {
  const agent = await ownedAgent(userId, agentId);
  if (agent.connector !== "external") throw new Error("This agent does not use an access token.");
  return agent;
}

/** What the owner's browser may know about a reusable external agent. Never the token hash or the webhook secret. */
export async function getExternalAgentAccess(userId: string, agentId: string) {
  await ownedExternalAgent(userId, agentId);
  const { data } = await supabaseAdmin
    .from("agent_mcp_tokens")
    .select("token_hint, token_revoked_at, token_last_used_at, webhook_url, webhook_secret_enc, webhook_trigger, last_webhook_at, last_webhook_status, last_webhook_error, is_muse, muse_email, incoming_kind")
    .eq("agent_id", agentId)
    .maybeSingle();
  return {
    token_hint: data?.token_hint ?? null,
    token_revoked: !data || data.token_revoked_at !== null,
    token_last_used_at: data?.token_last_used_at ?? null,
    webhook_url: data?.webhook_url ?? null,
    webhook_trigger: (data?.webhook_trigger === "mention" ? "mention" : "all") as WebhookTrigger,
    has_webhook_secret: Boolean(data?.webhook_secret_enc),
    last_webhook_at: data?.last_webhook_at ?? null,
    last_webhook_status: data?.last_webhook_status ?? null,
    last_webhook_error: data?.last_webhook_error ?? null,
    is_muse: data?.is_muse ?? false,
    // Existing agents without a saved kind: Muse when marked as Muse, otherwise Other.
    incoming_kind: data?.is_muse ? "muse" : data?.incoming_kind === "grokbot" ? "grokbot" : "other",
    muse_email: data?.muse_email ?? null,
  };
}

/** Webhook readiness of the owner's Grok Bot agents. Only booleans leave the server. */
export async function listGrokBotWebhookStates(userId: string): Promise<Array<GrokBotWebhookState & { agent_id: string }>> {
  const { data: owned, error: ownedError } = await supabaseAdmin
    .from("agents")
    .select("id")
    .eq("owner_id", userId)
    .eq("connector", "external");
  if (ownedError) throw new Error("Could not load agent webhook status.");
  const ids = (owned ?? []).map((a) => a.id);
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from("agent_mcp_tokens")
    .select("agent_id, incoming_kind, is_muse, webhook_url, webhook_secret_enc, token_revoked_at")
    .in("agent_id", ids)
    .eq("incoming_kind", "grokbot");
  if (error) throw new Error("Could not load agent webhook status.");
  return (data ?? [])
    .filter((t) => t.incoming_kind === "grokbot" && !t.is_muse)
    .map((t) => ({
      agent_id: t.agent_id,
      has_webhook: Boolean(t.webhook_url && t.webhook_url.trim()),
      has_secret: Boolean(t.webhook_secret_enc),
      token_revoked: t.token_revoked_at !== null,
    }));
}

/** Replaces the agent's token: the old one stops working at once. Webhook settings are kept. */
export async function regenerateExternalAgentToken(userId: string, agentId: string) {
  await ownedExternalAgent(userId, agentId);
  const { token, hash, hint } = await newAccessToken();
  const { error } = await supabaseAdmin
    .from("agent_mcp_tokens")
    .upsert(
      { agent_id: agentId, token_hash: hash, token_hint: hint, token_revoked_at: null, token_last_used_at: null, updated_at: new Date().toISOString() },
      { onConflict: "agent_id" },
    );
  if (error) throw new Error("Could not create a new token.");
  await supabaseAdmin.from("agents").update({ status: "connected", status_detail: null }).eq("id", agentId);
  return { token };
}

export async function revokeExternalAgentToken(userId: string, agentId: string) {
  await ownedExternalAgent(userId, agentId);
  const { error } = await supabaseAdmin
    .from("agent_mcp_tokens")
    .update({ token_revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("agent_id", agentId)
    .is("token_revoked_at", null);
  if (error) throw new Error("Could not revoke the token.");
  await supabaseAdmin
    .from("agents")
    .update({ status: "needs_auth", status_detail: "Its token was revoked. Regenerate the token to reconnect it." })
    .eq("id", agentId);
  return { ok: true };
}

/** Owner-only: sends a test event to the agent's webhook and reports what came back. */
export async function testExternalAgentWebhook(userId: string, agentId: string) {
  await ownedExternalAgent(userId, agentId);
  const { data } = await supabaseAdmin
    .from("agent_mcp_tokens")
    .select("token_revoked_at, webhook_url, webhook_secret_enc, is_muse, incoming_kind")
    .eq("agent_id", agentId)
    .maybeSingle();
  if (!data || data.token_revoked_at) throw new Error("This agent's token has been revoked.");
  if (data.is_muse || data.incoming_kind === "muse") throw new Error("Muse does not use webhooks. Its saved webhook is paused.");
  if (!data.webhook_url) throw new Error("Add a webhook URL first.");
  const outcome = await sendTestWebhook(
    { table: "agent_mcp_tokens", agentId },
    { webhook_url: data.webhook_url, webhook_secret_enc: data.webhook_secret_enc },
    null,
  );
  return { ok: outcome.ok, status: outcome.status, error: outcome.error };
}

export async function deleteAgent(userId: string, agentId: string) {
  const agent = await ownedAgent(userId, agentId);
  let mcpRevoked = false;
  if (agent.connector === "mcp_remote" && agent.mcp_url) {
    try {
      mcpRevoked = (await revokeAgentOAuth(agent.id, agent.mcp_url)).revoked;
    } catch {
      // Remote revocation is best effort; always delete the local agent.
    }
  }
  await supabaseAdmin.from("agents").delete().eq("id", agentId);
  return { ok: true, mcpRevoked };
}

/** This app's own hosts for the current request. The forwarded host counts only behind the local dev server. */
function requestHosts(): string[] {
  const request = getRequest();
  const url = new URL(request.url);
  const hosts = [url.host];
  const host = request.headers.get("host");
  if (host) hosts.push(host);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    if (forwarded) hosts.push(forwarded);
  }
  return hosts;
}

export async function startAgentOAuth(userId: string, agentId: string, origin: string) {
  const agent = await ownedAgent(userId, agentId);
  if (agent.connector !== "mcp_remote" || !agent.mcp_url) throw new Error("This agent does not sign in through an MCP server.");
  try {
    return { url: await startOAuth(agent.id, agent.mcp_url, oauthCallbackUrl(origin, requestHosts())) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Sign-in could not be started.";
    await supabaseAdmin.from("agents").update({ status: "error", status_detail: detail.slice(0, 200) }).eq("id", agent.id);
    throw new Error(detail);
  }
}

export async function hasStoredKey(userId: string, agentId: string) {
  await ownedAgent(userId, agentId);
  const secrets = await loadSecrets(agentId);
  return { hasKey: Boolean(secrets.apiKey) };
}
