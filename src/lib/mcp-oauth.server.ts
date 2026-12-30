// MCP OAuth 2.1: protected-resource discovery, dynamic client registration, PKCE, token refresh.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { AdapterError } from "./adapter-error";
import { loadSecrets, saveSecrets, type AgentSecretData, type OAuthState } from "./agent-secrets.server";
import { pkceChallenge, randomToken, sha256Hex } from "./crypto.server";
import { assertPublicHttpsUrl } from "./url-safety";

type Json = Record<string, unknown>;

async function getJson(url: string, signal?: AbortSignal): Promise<Json | null> {
  try {
    assertPublicHttpsUrl(url);
    if (signal?.aborted) return null;
    const timeout = AbortSignal.timeout(15_000);
    const res = await fetch(url, { headers: { Accept: "application/json" }, redirect: "manual", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const parsed: unknown = await res.json();
    return parsed && typeof parsed === "object" ? (parsed as Json) : null;
  } catch {
    return null;
  }
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}
function strList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

interface Discovery {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | undefined;
  revocationEndpoint?: string | undefined;
  scope: string | undefined;
}

async function discover(mcpUrl: URL, signal?: AbortSignal): Promise<Discovery> {
  const path = mcpUrl.pathname.replace(/\/+$/, "");
  let resource = path ? await getJson(`${mcpUrl.origin}/.well-known/oauth-protected-resource${path}`, signal) : null;
  resource ??= await getJson(`${mcpUrl.origin}/.well-known/oauth-protected-resource`, signal);
  if (!resource) {
    // Fall back to the resource_metadata hint in the server's 401 challenge.
    try {
      const probe = await fetch(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
        redirect: "manual", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
      });
      await probe.body?.cancel().catch(() => undefined);
      const hint = /resource_metadata="([^"]+)"/.exec(probe.headers.get("www-authenticate") ?? "")?.[1];
      if (hint) resource = await getJson(hint, signal);
    } catch {
      // keep going with the server's own origin
    }
  }
  const issuer = new URL(strList(resource?.["authorization_servers"])[0] ?? mcpUrl.origin);
  const issuerPath = issuer.pathname.replace(/\/+$/, "");
  const meta =
    (issuerPath ? await getJson(`${issuer.origin}/.well-known/oauth-authorization-server${issuerPath}`, signal) : null) ??
    (await getJson(`${issuer.origin}/.well-known/oauth-authorization-server`, signal)) ??
    (await getJson(`${issuer.origin}${issuerPath}/.well-known/openid-configuration`, signal));
  const authorizationEndpoint = str(meta?.["authorization_endpoint"]);
  const tokenEndpoint = str(meta?.["token_endpoint"]);
  if (!authorizationEndpoint || !tokenEndpoint) {
    throw new Error("This MCP server does not publish sign-in details, so it cannot be connected automatically.");
  }
  let revocationEndpoint: string | undefined;
  const advertisedRevocation = str(meta?.["revocation_endpoint"]);
  if (advertisedRevocation) {
    try {
      revocationEndpoint = assertPublicHttpsUrl(advertisedRevocation, "Revocation endpoint").toString();
    } catch {
      // An unsafe optional revocation endpoint must never receive tokens; it does not prevent signing in.
    }
  }
  const offered = strList(meta?.["scopes_supported"]);
  const scopes = new Set(strList(resource?.["scopes_supported"]));
  if (offered.length === 0 || offered.includes("offline_access")) scopes.add("offline_access");
  return {
    authorizationEndpoint: assertPublicHttpsUrl(authorizationEndpoint, "Authorization endpoint").toString(),
    tokenEndpoint: assertPublicHttpsUrl(tokenEndpoint, "Token endpoint").toString(),
    registrationEndpoint: str(meta?.["registration_endpoint"]),
    revocationEndpoint,
    scope: scopes.size > 0 ? [...scopes].join(" ") : undefined,
  };
}

/**
 * Logo advertised during dynamic client registration: this installation's public URL
 * (saved in the app, or PUBLIC_URL) plus the logo path. Undefined when no public URL is
 * available, so logo_uri is left out instead of pointing at another site. logo_uri is
 * optional in OAuth dynamic client registration (RFC 7591).
 */
async function registrationLogoUri(): Promise<string | undefined> {
  try {
    const { getPublicUrl } = await import("./settings.server");
    const { publicUrl, source } = await getPublicUrl();
    if (source === "none") return undefined;
    const clean = publicUrl.trim().replace(/\/+$/, "");
    if (!clean) return undefined;
    // Other services cannot fetch a private Tailscale logo; do not advertise that address.
    const host = new URL(clean).hostname.toLowerCase().replace(/[.]+$/, "");
    if (host === "ts.net" || host.endsWith(".ts.net")) return undefined;
    return `${clean}/agentroom-logo.png`;
  } catch {
    return undefined;
  }
}

async function registerClient(endpoint: string, redirectUri: string): Promise<{ clientId: string; clientSecret?: string }> {
  const origin = new URL(redirectUri).origin;
  const logoUri = await registrationLogoUri();
  const res = await fetch(assertPublicHttpsUrl(endpoint, "Registration endpoint"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "AgentRoom",
      ...(logoUri ? { logo_uri: logoUri } : {}),
      client_uri: origin,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    redirect: "manual", signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as Json | null;
  const clientId = str(body?.["client_id"]);
  if (!res.ok || !clientId) throw new Error("The MCP server refused to register AgentRoom as a client.");
  const clientSecret = str(body?.["client_secret"]);
  return clientSecret ? { clientId, clientSecret } : { clientId };
}

/** Starts sign-in for a remote MCP agent and returns the URL the owner must open. */
export async function startOAuth(agentId: string, mcpUrlRaw: string, redirectUri: string): Promise<string> {
  const mcpUrl = assertPublicHttpsUrl(mcpUrlRaw, "MCP server URL");
  const found = await discover(mcpUrl);
  const secrets = await loadSecrets(agentId);
  const previous = secrets.oauth;
  const reusePrevious = Boolean(previous?.accessToken && previous.redirectUri === redirectUri && previous.tokenEndpoint === found.tokenEndpoint);
  let client: { clientId: string; clientSecret?: string };
  if (previous && reusePrevious) {
    client = previous.clientSecret ? { clientId: previous.clientId, clientSecret: previous.clientSecret } : { clientId: previous.clientId };
  } else {
    if (!found.registrationEndpoint) {
      throw new Error("This MCP server does not support automatic client registration.");
    }
    client = await registerClient(found.registrationEndpoint, redirectUri);
  }
  const codeVerifier = randomToken(48);
  const state = randomToken(24);
  const oauth: OAuthState = {
    ...(reusePrevious && previous ? previous : {}),
    ...client,
    redirectUri,
    authorizationEndpoint: found.authorizationEndpoint,
    tokenEndpoint: found.tokenEndpoint,
    resource: mcpUrl.toString(),
    ...(found.scope ? { scope: found.scope } : {}),
  };
  const next: AgentSecretData = { oauth, pending: { codeVerifier, createdAt: Date.now() } };
  await saveSecrets(agentId, next, await sha256Hex(state));
  const url = new URL(found.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("code_challenge", await pkceChallenge(codeVerifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  url.searchParams.set("resource", mcpUrl.toString());
  if (found.scope) url.searchParams.set("scope", found.scope);
  return url.toString();
}

async function tokenRequest(oauth: OAuthState, params: Record<string, string>): Promise<Json | null> {
  const body = new URLSearchParams({ ...params, client_id: oauth.clientId, resource: oauth.resource });
  if (oauth.clientSecret) body.set("client_secret", oauth.clientSecret);
  try {
    const res = await fetch(assertPublicHttpsUrl(oauth.tokenEndpoint, "Token endpoint"), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
      redirect: "manual", signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => null)) as Json | null;
    return res.ok && str(json?.["access_token"]) ? json : null;
  } catch {
    return null;
  }
}

function applyTokens(oauth: OAuthState, json: Json): OAuthState {
  const expiresIn = typeof json["expires_in"] === "number" ? json["expires_in"] : 3600;
  const refresh = str(json["refresh_token"]) ?? oauth.refreshToken;
  return {
    ...oauth,
    accessToken: str(json["access_token"]) ?? "",
    expiresAt: Date.now() + expiresIn * 1000,
    ...(refresh ? { refreshToken: refresh } : {}),
  };
}

/** Finishes sign-in from the provider's redirect. Returns the agent's name on success. */
export async function completeOAuth(state: string, code: string): Promise<string> {
  const stateHash = await sha256Hex(state);
  const { data: row } = await supabaseAdmin.from("agent_secrets").select("agent_id").eq("oauth_state_hash", stateHash).maybeSingle();
  if (!row) throw new Error("This sign-in link is no longer valid. Start again from My Agents.");
  const secrets = await loadSecrets(row.agent_id);
  const { oauth, pending } = secrets;
  if (!oauth || !pending || Date.now() - pending.createdAt > 15 * 60_000) {
    throw new Error("This sign-in took too long. Start again from My Agents.");
  }
  const json = await tokenRequest(oauth, {
    grant_type: "authorization_code",
    code,
    redirect_uri: oauth.redirectUri,
    code_verifier: pending.codeVerifier,
  });
  if (!json) {
    await supabaseAdmin.from("agents").update({ status: "error", status_detail: "Sign-in could not be completed." }).eq("id", row.agent_id);
    throw new Error("The MCP server did not accept the sign-in. Try again from My Agents.");
  }
  await saveSecrets(row.agent_id, { oauth: applyTokens(oauth, json) }, null);
  const { data: agent } = await supabaseAdmin
    .from("agents")
    .update({ status: "connected", status_detail: null })
    .eq("id", row.agent_id)
    .select("name")
    .maybeSingle();
  return agent?.name ?? "Your agent";
}

/** A usable access token for a remote MCP agent, refreshed when it is about to expire. */
export async function getAccessToken(agentId: string): Promise<string> {
  const secrets = await loadSecrets(agentId);
  const oauth = secrets.oauth;
  if (!oauth?.accessToken) throw new AdapterError("needs_auth", "it has not been signed in yet");
  if (!oauth.expiresAt || oauth.expiresAt - Date.now() > 60_000) return oauth.accessToken;
  if (!oauth.refreshToken) throw new AdapterError("needs_auth", "its sign-in expired");
  const json = await tokenRequest(oauth, { grant_type: "refresh_token", refresh_token: oauth.refreshToken });
  if (!json) throw new AdapterError("needs_auth", "its sign-in could not be renewed");
  const next = applyTokens(oauth, json);
  await saveSecrets(agentId, { oauth: next }, null);
  return next.accessToken ?? "";
}

/** Best-effort RFC 7009 revocation before deleting an agent and its stored credentials. Never throws. */
export async function revokeAgentOAuth(agentId: string, mcpUrl: string): Promise<{ attempted: boolean; revoked: boolean }> {
  const controller = new AbortController();
  const state = { attempted: false, revoked: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async (): Promise<void> => {
    let url: URL;
    try {
      url = assertPublicHttpsUrl(mcpUrl, "MCP server URL");
    } catch {
      return;
    }
    const { oauth } = await loadSecrets(agentId);
    if (!oauth || (!oauth.refreshToken && !oauth.accessToken) || controller.signal.aborted) return;
    const found = await discover(url, controller.signal);
    if (!found.revocationEndpoint || controller.signal.aborted) return;
    const endpoint = assertPublicHttpsUrl(found.revocationEndpoint, "Revocation endpoint");
    const tokens: [string, string][] = [];
    if (oauth.refreshToken) tokens.push([oauth.refreshToken, "refresh_token"]);
    if (oauth.accessToken) tokens.push([oauth.accessToken, "access_token"]);
    state.attempted = true;
    await Promise.all(
      tokens.map(async ([token, hint]) => {
        try {
          const body = new URLSearchParams({ token, token_type_hint: hint });
          if (oauth.clientId) body.set("client_id", oauth.clientId);
          if (oauth.clientSecret) body.set("client_secret", oauth.clientSecret);
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
            body,
            redirect: "manual",
            signal: controller.signal,
          });
          if (res.ok && !controller.signal.aborted) state.revoked = true;
          await res.body?.cancel().catch(() => undefined);
        } catch {
          // The local agent is still deleted if the provider cannot revoke its tokens.
        }
      }),
    );
  };
  try {
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve();
      }, 5_000);
    });
    await Promise.race([run(), timeout]);
  } catch {
    // Best effort: never prevent deletion.
  } finally {
    if (timer) clearTimeout(timer);
  }
  return { ...state };
}
