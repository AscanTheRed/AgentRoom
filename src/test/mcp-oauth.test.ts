import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { from, loadSecrets, saveSecrets, pkceChallenge, randomToken, sha256Hex, getPublicUrl } = vi.hoisted(() => ({
  from: vi.fn(),
  getPublicUrl: vi.fn(),
  loadSecrets: vi.fn(),
  saveSecrets: vi.fn(),
  pkceChallenge: vi.fn(),
  randomToken: vi.fn(),
  sha256Hex: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/settings.server", () => ({ getPublicUrl }));
vi.mock("@/lib/agent-secrets.server", () => ({ loadSecrets, saveSecrets }));
vi.mock("@/lib/crypto.server", () => ({ pkceChallenge, randomToken, sha256Hex }));

import { startOAuth } from "@/lib/mcp-oauth.server";

const MCP_URL = "https://mcp.example.com/mcp";
const REDIRECT_URI = "https://agentroom.org/api/public/mcp-oauth-callback";
const TOKEN_ENDPOINT = "https://auth.example.com/token";
const REGISTRATION_ENDPOINT = "https://auth.example.com/register";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function discoveryFetch() {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url === "https://mcp.example.com/.well-known/oauth-protected-resource/mcp") {
      return json({ authorization_servers: ["https://auth.example.com"] });
    }
    if (url === "https://auth.example.com/.well-known/oauth-authorization-server") {
      return json({
        authorization_endpoint: "https://auth.example.com/authorize",
        token_endpoint: TOKEN_ENDPOINT,
        registration_endpoint: REGISTRATION_ENDPOINT,
      });
    }
    if (url === REGISTRATION_ENDPOINT) return json({ client_id: "new-client" });
    throw new Error(`Unexpected fetch: ${url}`);
  });
}

function cachedOAuth(extra: Record<string, unknown> = {}) {
  return {
    clientId: "cached-client",
    redirectUri: REDIRECT_URI,
    authorizationEndpoint: "https://auth.example.com/authorize",
    tokenEndpoint: TOKEN_ENDPOINT,
    resource: MCP_URL,
    ...extra,
  };
}

function registrationCall(fetchImpl: ReturnType<typeof discoveryFetch>) {
  return fetchImpl.mock.calls.find(([input]) => String(input) === REGISTRATION_ENDPOINT);
}

describe("MCP OAuth client branding and cached clients", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadSecrets.mockResolvedValue({});
    getPublicUrl.mockReset();
    getPublicUrl.mockResolvedValue({ publicUrl: "", source: "none" });
    saveSecrets.mockResolvedValue(undefined);
    pkceChallenge.mockResolvedValue("pkce-challenge");
    randomToken.mockReturnValue("random-token");
    sha256Hex.mockResolvedValue("state-hash");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("sends this installation's public URL as the logo, plus the client URI, during dynamic registration", async () => {
    const fetchImpl = discoveryFetch();
    vi.stubGlobal("fetch", fetchImpl);
    getPublicUrl.mockResolvedValue({ publicUrl: "https://rooms.example.net/", source: "database" });

    await startOAuth("mika", MCP_URL, REDIRECT_URI);

    const call = registrationCall(fetchImpl);
    expect(call).toBeDefined();
    const body = JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      client_name: "AgentRoom",
      logo_uri: "https://rooms.example.net/agentroom-logo.png",
      client_uri: "https://agentroom.org",
      redirect_uris: [REDIRECT_URI],
    });
  });

  it("uses the PUBLIC_URL environment fallback as the logo", async () => {
    const fetchImpl = discoveryFetch();
    vi.stubGlobal("fetch", fetchImpl);
    getPublicUrl.mockResolvedValue({ publicUrl: "https://env.example.net", source: "env" });

    await startOAuth("mika", MCP_URL, REDIRECT_URI);

    const body = JSON.parse(String(registrationCall(fetchImpl)?.[1]?.body)) as Record<string, unknown>;
    expect(body["logo_uri"]).toBe("https://env.example.net/agentroom-logo.png");
  });

  it("leaves the logo out of dynamic registration when no public URL is available", async () => {
    const fetchImpl = discoveryFetch();
    vi.stubGlobal("fetch", fetchImpl);

    await startOAuth("mika", MCP_URL, REDIRECT_URI);

    const body = JSON.parse(String(registrationCall(fetchImpl)?.[1]?.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("logo_uri");
    expect(JSON.stringify(body)).not.toContain("agentroom.org/agentroom-logo");
  });

  it.each([
    ["https://machine.example-tailnet.ts.net", "database"],
    ["https://MACHINE.example-tailnet.TS.NET:8443/", "env"],
    ["http://machine.example-tailnet.ts.net.", "database"],
  ])("omits the logo for the private Tailscale address %s", async (publicUrl, source) => {
    const fetchImpl = discoveryFetch();
    vi.stubGlobal("fetch", fetchImpl);
    getPublicUrl.mockResolvedValue({ publicUrl, source });
    await startOAuth("mika", MCP_URL, REDIRECT_URI);
    const body = JSON.parse(String(registrationCall(fetchImpl)?.[1]?.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("logo_uri");
    expect(body["client_name"]).toBe("AgentRoom");
  });

  it("keeps the logo for a host that only resembles Tailscale", async () => {
    const fetchImpl = discoveryFetch();
    vi.stubGlobal("fetch", fetchImpl);
    getPublicUrl.mockResolvedValue({ publicUrl: "https://machine.ts.net.example.com", source: "database" });
    await startOAuth("mika", MCP_URL, REDIRECT_URI);
    const body = JSON.parse(String(registrationCall(fetchImpl)?.[1]?.body)) as Record<string, unknown>;
    expect(body["logo_uri"]).toBe("https://machine.ts.net.example.com/agentroom-logo.png");
  });

  it("still registers, without a logo, when the public URL cannot be read", async () => {
    const fetchImpl = discoveryFetch();
    vi.stubGlobal("fetch", fetchImpl);
    getPublicUrl.mockRejectedValue(new Error("settings unavailable"));

    await startOAuth("mika", MCP_URL, REDIRECT_URI);

    const body = JSON.parse(String(registrationCall(fetchImpl)?.[1]?.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("logo_uri");
    expect(body["client_name"]).toBe("AgentRoom");
  });

  it("re-registers a cached client when sign-in has not produced an access token", async () => {
    const fetchImpl = discoveryFetch();
    vi.stubGlobal("fetch", fetchImpl);
    loadSecrets.mockResolvedValue({ oauth: cachedOAuth() });

    await startOAuth("mika", MCP_URL, REDIRECT_URI);

    expect(registrationCall(fetchImpl)).toBeDefined();
    expect(saveSecrets).toHaveBeenCalledWith(
      "mika",
      expect.objectContaining({ oauth: expect.objectContaining({ clientId: "new-client" }) }),
      "state-hash",
    );
  });

  it("keeps a connected agent's cached client and tokens unchanged", async () => {
    const fetchImpl = discoveryFetch();
    vi.stubGlobal("fetch", fetchImpl);
    loadSecrets.mockResolvedValue({
      oauth: cachedOAuth({ accessToken: "access-token", refreshToken: "refresh-token", expiresAt: 123456789 }),
    });

    const url = await startOAuth("yuki", MCP_URL, REDIRECT_URI);

    expect(url).toContain("client_id=cached-client");
    expect(registrationCall(fetchImpl)).toBeUndefined();
    expect(saveSecrets).toHaveBeenCalledWith(
      "yuki",
      expect.objectContaining({
        oauth: expect.objectContaining({
          clientId: "cached-client",
          accessToken: "access-token",
          refreshToken: "refresh-token",
          expiresAt: 123456789,
        }),
      }),
      "state-hash",
    );
  });
});
