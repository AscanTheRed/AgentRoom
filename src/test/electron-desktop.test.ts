import { describe, expect, it } from "vitest";
import path from "node:path";
// @ts-expect-error -- plain .mjs Electron helper without type declarations
import * as helpers from "../../electron/helpers.mjs";

const {
  DEFAULT_HOST,
  DEFAULT_PORT,
  parseRequestedPort,
  resolveDataDir,
  buildAppUrl,
  isLocalAppUrl,
  isSafeExternalUrl,
  classifyNavigationAction,
  chooseServerPort,
  resolveRuntimePaths,
  createTrayMenuSpec,
} = helpers as {
  DEFAULT_HOST: string;
  DEFAULT_PORT: number;
  parseRequestedPort: (env?: Record<string, string | undefined>) => number;
  resolveDataDir: (input: { userDataPath: string; env?: Record<string, string | undefined> }) => string;
  buildAppUrl: (port: number, pathname?: string) => string;
  isLocalAppUrl: (rawUrl: string, localOrigin: string) => boolean;
  isSafeExternalUrl: (rawUrl: string) => boolean;
  classifyNavigationAction: (input: { url: string; localOrigin: string; frameName?: string }) => string;
  chooseServerPort: (input?: {
    preferredPort?: number;
    host?: string;
    maxAttempts?: number;
    checkAvailable?: (port: number, host: string) => Promise<boolean>;
    probeExisting?: (port: number) => Promise<boolean>;
  }) => Promise<{ port: number; reuseExisting: boolean }>;
  resolveRuntimePaths: (input: { isPackaged: boolean; resourcesPath: string; repoRoot: string }) => {
    serverRoot: string;
    serverEntry: string;
    migrationsDir: string;
  };
  createTrayMenuSpec: (input: { port: number; isWindowVisible: boolean }) => Array<{
    id?: string;
    label?: string;
    type?: string;
  }>;
};

describe("electron desktop helpers", () => {
  it("parses requested port with safe fallback to 3000", () => {
    expect(DEFAULT_HOST).toBe("127.0.0.1");
    expect(DEFAULT_PORT).toBe(3000);
    expect(parseRequestedPort({})).toBe(3000);
    expect(parseRequestedPort({ PORT: "4100" })).toBe(4100);
    expect(parseRequestedPort({ AGENTROOM_PORT: "4200", PORT: "4100" })).toBe(4200);
    expect(parseRequestedPort({ PORT: "not-a-number" })).toBe(3000);
    expect(parseRequestedPort({ PORT: "99999" })).toBe(3000);
    expect(parseRequestedPort({ PORT: "0" })).toBe(3000);
  });

  it("resolves persistent userData directory unless AGENTROOM_DATA_DIR overrides it", () => {
    expect(resolveDataDir({ userDataPath: "/Users/me/AppData/AgentRoom", env: {} })).toBe(
      path.join("/Users/me/AppData/AgentRoom", "data"),
    );
    expect(
      resolveDataDir({
        userDataPath: "/Users/me/AppData/AgentRoom",
        env: { AGENTROOM_DATA_DIR: "/custom/agentroom-data" },
      }),
    ).toBe(path.resolve("/custom/agentroom-data"));
  });

  it("builds local app URLs cleanly", () => {
    expect(buildAppUrl(3000)).toBe("http://127.0.0.1:3000/app");
    expect(buildAppUrl(3001, "manifest.webmanifest")).toBe("http://127.0.0.1:3001/manifest.webmanifest");
  });

  it("distinguishes local URLs, safe external URLs, OAuth popups, and unsafe schemes", () => {
    const localOrigin = "http://127.0.0.1:3000";
    expect(isLocalAppUrl("http://127.0.0.1:3000/app", localOrigin)).toBe(true);
    expect(isLocalAppUrl("http://localhost:3000/api/public/mcp-oauth-callback", localOrigin)).toBe(true);
    expect(isLocalAppUrl("http://127.0.0.1:3001/app", localOrigin)).toBe(false);
    expect(isLocalAppUrl("https://agentroom.org", localOrigin)).toBe(false);

    expect(isSafeExternalUrl("https://agentroom.org")).toBe(true);
    expect(isSafeExternalUrl("http://example.com")).toBe(true);
    expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false);

    expect(classifyNavigationAction({ url: "http://127.0.0.1:3000/app/room-1", localOrigin })).toBe("allow-local");
    expect(classifyNavigationAction({ url: "https://github.com/AscanTheRed/AgentRoom", localOrigin })).toBe(
      "open-external",
    );
    expect(classifyNavigationAction({ url: "file:///C:/Windows/win.ini", localOrigin })).toBe("deny");
    expect(
      classifyNavigationAction({ url: "about:blank", localOrigin, frameName: "agentroom-oauth" }),
    ).toBe("allow-popup");
    expect(
      classifyNavigationAction({
        url: "https://auth.example.com/authorize",
        localOrigin,
        frameName: "agentroom-oauth",
      }),
    ).toBe("allow-popup");
    expect(
      classifyNavigationAction({
        url: "javascript:void(0)",
        localOrigin,
        frameName: "agentroom-oauth",
      }),
    ).toBe("deny");
  });

  it("picks preferred port, reuses existing AgentRoom, or falls back to next free port", async () => {
    await expect(
      chooseServerPort({
        preferredPort: 3000,
        checkAvailable: async () => true,
        probeExisting: async () => false,
      }),
    ).resolves.toEqual({ port: 3000, reuseExisting: false });

    await expect(
      chooseServerPort({
        preferredPort: 3000,
        checkAvailable: async () => false,
        probeExisting: async () => true,
      }),
    ).resolves.toEqual({ port: 3000, reuseExisting: true });

    await expect(
      chooseServerPort({
        preferredPort: 3000,
        maxAttempts: 5,
        checkAvailable: async (port) => port === 3002,
        probeExisting: async () => false,
      }),
    ).resolves.toEqual({ port: 3002, reuseExisting: false });

    await expect(
      chooseServerPort({
        preferredPort: 3000,
        maxAttempts: 2,
        checkAvailable: async () => false,
        probeExisting: async () => false,
      }),
    ).rejects.toThrow("No available local port");
  });

  it("resolves server paths for packaged vs unpacked dev runs", () => {
    const packaged = resolveRuntimePaths({
      isPackaged: true,
      resourcesPath: "/opt/AgentRoom/resources",
      repoRoot: "/repo",
    });
    expect(packaged.serverRoot).toBe(path.join("/opt/AgentRoom/resources", "app-server"));
    expect(packaged.serverEntry).toBe(
      path.join("/opt/AgentRoom/resources", "app-server", ".output", "server", "index.mjs"),
    );
    expect(packaged.migrationsDir).toBe(
      path.join("/opt/AgentRoom/resources", "app-server", "drizzle", "migrations"),
    );

    const dev = resolveRuntimePaths({
      isPackaged: false,
      resourcesPath: "/unused",
      repoRoot: "/repo",
    });
    expect(dev.serverRoot).toBe("/repo");
    expect(dev.serverEntry).toBe(path.join("/repo", ".output", "server", "index.mjs"));
    expect(dev.migrationsDir).toBe(path.join("/repo", "drizzle", "migrations"));
  });

  it("builds system tray menu entries with active port and quit action", () => {
    const hiddenMenu = createTrayMenuSpec({ port: 3000, isWindowVisible: false });
    expect(hiddenMenu.map((item) => item.id ?? item.type)).toEqual([
      "open-window",
      "open-browser",
      "open-data",
      "separator",
      "quit",
    ]);
    expect(hiddenMenu[0]?.label).toBe("Open AgentRoom");
    expect(hiddenMenu[1]?.label).toContain("127.0.0.1:3000");

    const visibleMenu = createTrayMenuSpec({ port: 3002, isWindowVisible: true });
    expect(visibleMenu[0]?.label).toBe("Focus AgentRoom");
    expect(visibleMenu[1]?.label).toContain("127.0.0.1:3002");
  });
});
