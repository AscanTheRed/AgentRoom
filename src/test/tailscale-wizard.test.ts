import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { LOCAL_USER_ID } from "@/lib/local-db/constants";
import {
  extractTailnetFromUrl,
  extractTrustedTailscaleLoginUrl,
  grokBotActivationPrompt,
  isTailscalePermissionError,
  isTailscaleUrl,
  parseTailscaleServeStatusJson,
  parseTailscaleStatusJson,
  TAILSCALE_LINUX_OPERATOR_COMMAND,
} from "@/lib/tailscale";
import {
  assertOwnerLocalRequest,
  detectListeningPort,
  findTailscaleBinary,
  getTailscaleStatus,
  startTailscaleLogin,
  startTailscaleServe,
  verifyTailscaleAddress,
  type TailscaleCliDeps,
} from "@/lib/tailscale.server";

describe("tailscale pure helpers", () => {
  it("recognizes only https .ts.net URLs and extracts the tailnet", () => {
    expect(isTailscaleUrl("https://my-pc.tail12345.ts.net")).toBe(true);
    expect(isTailscaleUrl("https://my-pc.tail12345.ts.net/")).toBe(true);
    expect(isTailscaleUrl("http://my-pc.tail12345.ts.net")).toBe(false);
    expect(isTailscaleUrl("https://agentroom.example.com")).toBe(false);
    expect(isTailscaleUrl("")).toBe(false);

    expect(extractTailnetFromUrl("https://my-pc.tail12345.ts.net")).toBe("tail12345.ts.net");
    expect(extractTailnetFromUrl("https://agentroom.example.com")).toBeNull();
  });

  it("only accepts https://login.tailscale.com URLs from CLI output", () => {
    expect(
      extractTrustedTailscaleLoginUrl(
        "Serve is not enabled on your tailnet. To enable, visit:\n\thttps://login.tailscale.com/f/serve?node=n123abc.",
      ),
    ).toBe("https://login.tailscale.com/f/serve?node=n123abc");

    expect(extractTrustedTailscaleLoginUrl("visit http://login.tailscale.com/f/serve?node=1")).toBeNull();
    expect(extractTrustedTailscaleLoginUrl("visit https://login.tailscale.com.evil.example/f/serve")).toBeNull();
    expect(extractTrustedTailscaleLoginUrl("visit https://user:pass@login.tailscale.com/f/serve")).toBeNull();
  });

  it("parses tailscale status --json", () => {
    const running = parseTailscaleStatusJson(
      JSON.stringify({
        BackendState: "Running",
        MagicDNSSuffix: "tail9999.ts.net",
        Self: { DNSName: "workstation.tail9999.ts.net." },
      }),
    );
    expect(running).toEqual({
      backendState: "Running",
      signedIn: true,
      dnsName: "workstation.tail9999.ts.net",
      tailnetName: "tail9999.ts.net",
      httpsUrl: "https://workstation.tail9999.ts.net",
      authUrl: null,
    });

    const needsLogin = parseTailscaleStatusJson(
      JSON.stringify({
        BackendState: "NeedsLogin",
        AuthURL: "https://login.tailscale.com/a/abc123",
      }),
    );
    expect(needsLogin.signedIn).toBe(false);
    expect(needsLogin.authUrl).toBe("https://login.tailscale.com/a/abc123");
  });

  it("parses tailscale serve status --json for active port, conflicts, and funnel", () => {
    const active = parseTailscaleServeStatusJson(
      JSON.stringify({
        Web: {
          "workstation.tail9999.ts.net:443": {
            Handlers: { "/": { Proxy: "http://127.0.0.1:3005" } },
          },
        },
      }),
      3005,
    );
    expect(active).toEqual({ serveActive: true, serveConflict: null, funnelEnabled: false });

    const conflict = parseTailscaleServeStatusJson(
      JSON.stringify({
        Web: {
          "workstation.tail9999.ts.net:443": {
            Handlers: { "/": { Proxy: "http://127.0.0.1:8080" } },
          },
        },
      }),
      3000,
    );
    expect(conflict).toEqual({
      serveActive: false,
      serveConflict: { target: "http://127.0.0.1:8080" },
      funnelEnabled: false,
    });

    const funnel = parseTailscaleServeStatusJson(
      JSON.stringify({
        AllowFunnel: { "workstation.tail9999.ts.net:443": true },
        Web: {
          "workstation.tail9999.ts.net:443": {
            Handlers: { "/": { Proxy: "http://localhost:3000" } },
          },
        },
      }),
      3000,
    );
    expect(funnel.serveActive).toBe(true);
    expect(funnel.funnelEnabled).toBe(true);
  });

  it("detects Linux permission errors", () => {
    expect(isTailscalePermissionError("Access denied: serve config denied")).toBe(true);
    expect(isTailscalePermissionError("permission denied; run sudo tailscale set --operator=$USER")).toBe(true);
    expect(isTailscalePermissionError("normal output")).toBe(false);
  });

  it("generates token-free Grok Bot instructions for Tailscale and custom URLs", () => {
    const tsPrompt = grokBotActivationPrompt({
      agentName: "Grok Bot",
      publicUrl: "https://box.tail9999.ts.net",
    });
    expect(tsPrompt).toContain("https://box.tail9999.ts.net/api/public/room-mcp");
    expect(tsPrompt).toContain("Tailnet: tail9999.ts.net");
    expect(tsPrompt).toContain("Tailscale plugin");
    expect(tsPrompt).toContain("secure secret form");
    expect(tsPrompt).toContain("mcp_endpoint");
    expect(tsPrompt).toContain("turn_id");
    expect(tsPrompt).toContain("idempotency_key");

    const customPrompt = grokBotActivationPrompt({
      agentName: "Grok Bot",
      publicUrl: "https://room.example.com",
    });
    expect(customPrompt).toContain("https://room.example.com/api/public/room-mcp");
    expect(customPrompt).not.toContain("Tailscale plugin");
  });
});

describe("findTailscaleBinary & detectListeningPort", () => {
  it("finds Tailscale on PATH and platform defaults", () => {
    expect(
      findTailscaleBinary({
        platform: "win32",
        env: { PATH: "C:\\Windows\\System32" },
        existsSync: (p) => p === "C:\\Program Files\\Tailscale\\tailscale.exe",
      }),
    ).toBe("C:\\Program Files\\Tailscale\\tailscale.exe");

    expect(
      findTailscaleBinary({
        platform: "darwin",
        env: { PATH: "/usr/bin" },
        existsSync: (p) => p === "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
      }),
    ).toBe("/Applications/Tailscale.app/Contents/MacOS/Tailscale");

    expect(
      findTailscaleBinary({
        platform: "linux",
        env: { PATH: "/custom/bin:/usr/bin" },
        existsSync: (p) => p === "/custom/bin/tailscale",
      }),
    ).toBe("/custom/bin/tailscale");

    expect(
      findTailscaleBinary({
        platform: "linux",
        env: { PATH: "/usr/bin" },
        existsSync: () => false,
      }),
    ).toBeNull();
  });

  it("detects actual listening port from env or loopback request", () => {
    expect(detectListeningPort(undefined, { NITRO_PORT: "3007" })).toBe(3007);
    expect(detectListeningPort(undefined, { PORT: "4123" })).toBe(4123);
    expect(detectListeningPort(new Request("http://127.0.0.1:3012/app"), {})).toBe(3012);
    expect(detectListeningPort(undefined, {})).toBe(3000);
  });
});

describe("assertOwnerLocalRequest security guards", () => {
  it("allows the local owner on loopback and .ts.net", async () => {
    await expect(
      assertOwnerLocalRequest(
        LOCAL_USER_ID,
        new Request("http://127.0.0.1:3000/api", {
          headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "sec-fetch-site": "same-origin" },
        }),
        { savedPublicUrl: "" },
      ),
    ).resolves.toBeUndefined();

    await expect(
      assertOwnerLocalRequest(
        LOCAL_USER_ID,
        new Request("https://box.tail9999.ts.net/api", {
          headers: { host: "box.tail9999.ts.net", origin: "https://box.tail9999.ts.net", "sec-fetch-site": "same-origin" },
        }),
        { savedPublicUrl: "" },
      ),
    ).resolves.toBeUndefined();
  });

  it("rejects invited guests, cross-site requests, mismatched origins, and DNS rebinding hosts", async () => {
    await expect(
      assertOwnerLocalRequest("11111111-1111-1111-1111-111111111111", undefined, { savedPublicUrl: "" }),
    ).rejects.toThrow(/owner/i);

    await expect(
      assertOwnerLocalRequest(
        LOCAL_USER_ID,
        new Request("http://127.0.0.1:3000/api", {
          headers: { host: "127.0.0.1:3000", "sec-fetch-site": "cross-site" },
        }),
        { savedPublicUrl: "" },
      ),
    ).rejects.toThrow(/Cross-site/i);

    await expect(
      assertOwnerLocalRequest(
        LOCAL_USER_ID,
        new Request("http://127.0.0.1:3000/api", {
          headers: { host: "127.0.0.1:3000", origin: "https://evil.example" },
        }),
        { savedPublicUrl: "" },
      ),
    ).rejects.toThrow(/Cross-origin/i);

    await expect(
      assertOwnerLocalRequest(
        LOCAL_USER_ID,
        new Request("http://rebind.attacker.example:3000/api", {
          headers: { host: "rebind.attacker.example:3000" },
        }),
        { savedPublicUrl: "" },
      ),
    ).rejects.toThrow(/not allowed/i);
  });
});

describe("Tailscale CLI server operations (mocked CLI)", () => {
  const baseDeps = (overrides: Partial<TailscaleCliDeps>): TailscaleCliDeps => ({
    platform: "linux",
    env: { PATH: "/usr/bin" },
    existsSync: (p) => p === "/usr/bin/tailscale",
    ...overrides,
  });

  it("degrades gracefully when Tailscale CLI is not installed", async () => {
    const status = await getTailscaleStatus({
      port: 3000,
      deps: { platform: "linux", env: { PATH: "/usr/bin" }, existsSync: () => false },
    });
    expect(status.installed).toBe(false);
    expect(status.signedIn).toBe(false);
    expect(status.serveActive).toBe(false);
    expect(status.serveCommand).toBe("tailscale serve --bg 3000");
  });

  it("detects signed-in status and active Serve on a fallback port", async () => {
    const exec = vi.fn(async (_bin: string, args: readonly string[]) => {
      if (args[0] === "version") return { stdout: "1.80.0\n", stderr: "", exitCode: 0 };
      if (args[0] === "status") {
        return {
          stdout: JSON.stringify({
            BackendState: "Running",
            MagicDNSSuffix: "tail42.ts.net",
            Self: { DNSName: "my-pc.tail42.ts.net." },
          }),
          stderr: "",
          exitCode: 0,
        };
      }
      if (args[0] === "serve") {
        return {
          stdout: JSON.stringify({
            Web: { "my-pc.tail42.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3004" } } } },
          }),
          stderr: "",
          exitCode: 0,
        };
      }
      return { stdout: "", stderr: "", exitCode: 1 };
    });

    const status = await getTailscaleStatus({ port: 3004, deps: baseDeps({ exec }) });
    expect(status.installed).toBe(true);
    expect(status.version).toBe("1.80.0");
    expect(status.signedIn).toBe(true);
    expect(status.httpsUrl).toBe("https://my-pc.tail42.ts.net");
    expect(status.serveActive).toBe(true);
    expect(status.serveCommand).toBe("tailscale serve --bg 3004");
  });

  it("surfaces trusted AuthURL from startTailscaleLogin", async () => {
    const exec = vi.fn(async () => ({
      stdout: JSON.stringify({ BackendState: "NeedsLogin" }),
      stderr: "",
      exitCode: 0,
    }));
    const spawnStream = vi.fn(async () => ({
      url: "https://login.tailscale.com/a/xyz789",
      stdout: "To authenticate, visit: https://login.tailscale.com/a/xyz789",
      stderr: "",
      exited: false,
      exitCode: null,
    }));

    const res = await startTailscaleLogin({ deps: baseDeps({ exec, spawnStream }) });
    expect(res).toEqual({ status: "auth_url", authUrl: "https://login.tailscale.com/a/xyz789" });
    expect(spawnStream).toHaveBeenCalledWith("/usr/bin/tailscale", ["login"], expect.any(Object));
  });

  it("captures first-use Serve enable URL without blocking and never overwrites conflicts", async () => {
    // 1. Conflict on 443 -> must refuse without calling spawnStream
    const conflictExec = vi.fn(async () => ({
      stdout: JSON.stringify({
        Web: { "my-pc.tail42.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:9000" } } } },
      }),
      stderr: "",
      exitCode: 0,
    }));
    const spawnSpy = vi.fn();
    const conflictRes = await startTailscaleServe({
      port: 3000,
      deps: baseDeps({ exec: conflictExec, spawnStream: spawnSpy }),
    });
    expect(conflictRes).toEqual({ status: "conflict", target: "http://127.0.0.1:9000", port: 3000 });
    expect(spawnSpy).not.toHaveBeenCalled();

    // 2. First-use enable URL
    const emptyExec = vi.fn(async () => ({ stdout: "{}", stderr: "", exitCode: 0 }));
    const enableSpawn = vi.fn(async () => ({
      url: "https://login.tailscale.com/f/serve?node=n999",
      stdout: "",
      stderr: "Serve is not enabled on your tailnet. To enable, visit: https://login.tailscale.com/f/serve?node=n999",
      exited: false,
      exitCode: null,
    }));
    const enableRes = await startTailscaleServe({
      port: 3000,
      deps: baseDeps({ exec: emptyExec, spawnStream: enableSpawn }),
    });
    expect(enableRes).toEqual({
      status: "needs_enable",
      enableUrl: "https://login.tailscale.com/f/serve?node=n999",
      port: 3000,
    });
    expect(enableSpawn).toHaveBeenCalledWith("/usr/bin/tailscale", ["serve", "--bg", "3000"], expect.any(Object));

    // 3. Linux permission denied
    const permSpawn = vi.fn(async () => ({
      url: null,
      stdout: "",
      stderr: "Access denied: serve config denied",
      exited: true,
      exitCode: 1,
    }));
    const permRes = await startTailscaleServe({
      port: 3000,
      deps: baseDeps({ exec: emptyExec, spawnStream: permSpawn }),
    });
    expect(permRes).toMatchObject({
      status: "permission_denied",
      operatorCommand: TAILSCALE_LINUX_OPERATOR_COMMAND,
    });
  });

  it("verifies only .ts.net HTTPS addresses and tolerates slow initial TLS cert", async () => {
    const invalid = await verifyTailscaleAddress({ url: "https://example.com" });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.reason).toBe("invalid_url");

    let calls = 0;
    const flakyFetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("TLS handshake error");
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const ok = await verifyTailscaleAddress({
      url: "https://my-pc.tail42.ts.net",
      deps: { fetchImpl: flakyFetch },
    });
    expect(ok).toEqual({ ok: true, url: "https://my-pc.tail42.ts.net", status: 200 });
    expect(calls).toBe(2);
  });
});

describe("scripts/start-server.mjs default localhost binding", () => {
  it("defaults HOST and NITRO_HOST to 127.0.0.1 unless explicitly overridden", () => {
    const src = readFileSync("scripts/start-server.mjs", "utf8");
    expect(src).toContain('env.HOST = "127.0.0.1"');
    expect(src).toContain('env.NITRO_HOST = "127.0.0.1"');
    expect(src).toContain("env.NITRO_HOST?.trim() || env.HOST?.trim()");
  });
});
