import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { from, loadSecrets, saveSecrets } = vi.hoisted(() => ({
  from: vi.fn(),
  loadSecrets: vi.fn(),
  saveSecrets: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/agent-secrets.server", () => ({ loadSecrets, saveSecrets }));

import { revokeAgentOAuth } from "@/lib/mcp-oauth.server";
import { mcpProviderManageUrl } from "@/lib/mcp-provider-url";

const MCP_URL = "https://mcp.example.com/mcp";
const REVOKE = "https://auth.example.com/revoke";
const oauth = {
  clientId: "client-1",
  redirectUri: "https://agentroom.org/api/public/mcp-oauth-callback",
  authorizationEndpoint: "https://auth.example.com/authorize",
  tokenEndpoint: "https://auth.example.com/token",
  resource: MCP_URL,
  accessToken: "access-1",
  refreshToken: "refresh-1",
};
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

function provider(endpoint?: string, status = 200) {
  const fn = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url === "https://mcp.example.com/.well-known/oauth-protected-resource/mcp") {
      return json({ authorization_servers: ["https://auth.example.com"] });
    }
    if (url === "https://auth.example.com/.well-known/oauth-authorization-server") {
      return json({
        authorization_endpoint: oauth.authorizationEndpoint,
        token_endpoint: oauth.tokenEndpoint,
        ...(endpoint ? { revocation_endpoint: endpoint } : {}),
      });
    }
    if (url === REVOKE) return new Response(null, { status });
    throw new Error("Unexpected fetch: " + url);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("mcpProviderManageUrl", () => {
  it("opens Animates for its MCP hosts", () => {
    for (const url of ["https://mcp.animates.ai/mcp", "https://api.animates.ai/mcp"]) {
      expect(mcpProviderManageUrl(url)).toEqual({ url: "https://animates.ai", label: "Open Animates" });
    }
  });
  it("opens the origin of other HTTPS providers without matching lookalike domains", () => {
    expect(mcpProviderManageUrl("https://mcp.example.com:8443/mcp?x=1")).toEqual({ url: "https://mcp.example.com:8443", label: "Open MCP provider" });
    for (const host of ["animates.ai.example.com", "notanimates.ai"]) {
      expect(mcpProviderManageUrl("https://" + host + "/mcp")).toEqual({ url: "https://" + host, label: "Open MCP provider" });
    }
  });
  it("returns null for missing, invalid or non-HTTPS addresses", () => {
    for (const url of [null, undefined, "", "not a url", "http://mcp.animates.ai", "javascript:alert(1)", "https://", "https://user:pass@mcp.example.com"]) {
      expect(mcpProviderManageUrl(url)).toBeNull();
    }
  });
});

describe("revokeAgentOAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadSecrets.mockResolvedValue({ oauth });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("revokes refresh and access tokens with RFC 7009 form requests", async () => {
    const fn = provider(REVOKE);
    await expect(revokeAgentOAuth("a1", MCP_URL)).resolves.toEqual({ attempted: true, revoked: true });
    expect(loadSecrets).toHaveBeenCalledWith("a1");
    const calls = fn.mock.calls.filter(([url]) => String(url) === REVOKE);
    expect(calls).toHaveLength(2);
    expect(calls.map(([, init]) => Object.fromEntries(init?.body as URLSearchParams))).toEqual([
      { token: "refresh-1", token_type_hint: "refresh_token", client_id: "client-1" },
      { token: "access-1", token_type_hint: "access_token", client_id: "client-1" },
    ]);
    for (const [, init] of calls) {
      expect(init?.method).toBe("POST");
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).get("Content-Type")).toBe("application/x-www-form-urlencoded");
    }
  });

  it("includes a saved client secret and sends only the tokens that exist", async () => {
    loadSecrets.mockResolvedValue({ oauth: { ...oauth, refreshToken: undefined, clientSecret: "secret-1" } });
    const fn = provider(REVOKE);
    await expect(revokeAgentOAuth("a1", MCP_URL)).resolves.toEqual({ attempted: true, revoked: true });
    const calls = fn.mock.calls.filter(([url]) => String(url) === REVOKE);
    expect(calls).toHaveLength(1);
    expect(Object.fromEntries(calls[0]?.[1]?.body as URLSearchParams)).toEqual({
      token: "access-1", token_type_hint: "access_token", client_id: "client-1", client_secret: "secret-1",
    });
  });

  it.each([401, 400])("does not throw when the server rejects a public client with %i", async (status) => {
    const fn = provider(REVOKE, status);
    await expect(revokeAgentOAuth("a1", MCP_URL)).resolves.toEqual({ attempted: true, revoked: false });
    expect(fn.mock.calls.filter(([url]) => String(url) === REVOKE)).toHaveLength(2);
  });

  it("skips revocation when the server has no revocation endpoint", async () => {
    const fn = provider();
    await expect(revokeAgentOAuth("a1", MCP_URL)).resolves.toEqual({ attempted: false, revoked: false });
    expect(fn.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
  });

  it.each(["http://auth.example.com/revoke", "https://localhost/revoke", "https://127.0.0.1/revoke"])(
    "never sends tokens to an unsafe revocation endpoint: %s",
    async (endpoint) => {
      const fn = provider(endpoint);
      await expect(revokeAgentOAuth("a1", MCP_URL)).resolves.toEqual({ attempted: false, revoked: false });
      expect(fn).toHaveBeenCalledTimes(2);
    },
  );

  it("skips agents without OAuth tokens and invalid MCP URLs", async () => {
    const fn = provider(REVOKE);
    loadSecrets.mockResolvedValue({});
    await expect(revokeAgentOAuth("a1", MCP_URL)).resolves.toEqual({ attempted: false, revoked: false });
    loadSecrets.mockResolvedValue({ oauth });
    await expect(revokeAgentOAuth("a1", "invalid")).resolves.toEqual({ attempted: false, revoked: false });
    expect(fn).not.toHaveBeenCalled();
  });

  it("does not throw on network or credential errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(revokeAgentOAuth("a1", MCP_URL)).resolves.toEqual({ attempted: false, revoked: false });
    loadSecrets.mockRejectedValue(new Error("database error"));
    await expect(revokeAgentOAuth("a1", MCP_URL)).resolves.toEqual({ attempted: false, revoked: false });
  });

  it("stops waiting after five seconds and aborts pending requests", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    const base = provider(REVOKE);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === REVOKE) {
        signal = init?.signal;
        return new Promise<Response>(() => undefined);
      }
      return base(input, init);
    }));
    const result = revokeAgentOAuth("a1", MCP_URL);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(result).resolves.toEqual({ attempted: true, revoked: false });
    expect(signal?.aborted).toBe(true);
  });
});
