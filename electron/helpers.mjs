// Pure helper logic for the AgentRoom Electron desktop wrapper.
// Kept free of Electron imports so it can be unit-tested in Node / Vitest.
import net from "node:net";
import path from "node:path";

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 3000;
export const FALLBACK_PORT_SPAN = 20;

export function parseRequestedPort(env = process.env) {
  const raw = env["AGENTROOM_PORT"] ?? env["PORT"] ?? "";
  if (!raw.trim()) return DEFAULT_PORT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

export function resolveDataDir({ userDataPath, env = process.env }) {
  const explicit = env["AGENTROOM_DATA_DIR"]?.trim();
  if (explicit) return path.resolve(explicit);
  return path.join(userDataPath, "data");
}

export function buildAppUrl(port, pathname = "/app") {
  const normalizedPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `http://${DEFAULT_HOST}:${port}${normalizedPath}`;
}

export function isLocalAppUrl(rawUrl, localOrigin) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    const local = new URL(localOrigin);
    if (parsed.origin === local.origin) return true;
    // Treat localhost and 127.0.0.1 on the same port as local to avoid bouncing OAuth callbacks.
    const localHosts = new Set(["127.0.0.1", "localhost"]);
    return (
      parsed.protocol === local.protocol &&
      parsed.port === local.port &&
      localHosts.has(parsed.hostname) &&
      localHosts.has(local.hostname)
    );
  } catch {
    return false;
  }
}

export function isSafeExternalUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function classifyNavigationAction({ url, localOrigin, frameName = "" }) {
  if (!url || url === "about:blank") {
    return frameName === "agentroom-oauth" ? "allow-popup" : "ignore";
  }
  if (frameName === "agentroom-oauth") {
    return isSafeExternalUrl(url) ? "allow-popup" : "deny";
  }
  if (isLocalAppUrl(url, localOrigin)) {
    return "allow-local";
  }
  if (isSafeExternalUrl(url)) {
    return "open-external";
  }
  return "deny";
}

export function isPortAvailable(port, host = DEFAULT_HOST) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

export async function probeAgentRoomServer(port, { fetchImpl = fetch, timeoutMs = 1500 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`http://${DEFAULT_HOST}:${port}/manifest.webmanifest`, {
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const text = await res.text();
    return text.includes('"AgentRoom"');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function chooseServerPort({
  preferredPort = DEFAULT_PORT,
  host = DEFAULT_HOST,
  maxAttempts = FALLBACK_PORT_SPAN,
  checkAvailable = isPortAvailable,
  probeExisting = probeAgentRoomServer,
} = {}) {
  if (await checkAvailable(preferredPort, host)) {
    return { port: preferredPort, reuseExisting: false };
  }
  if (await probeExisting(preferredPort)) {
    return { port: preferredPort, reuseExisting: true };
  }
  for (let offset = 1; offset <= maxAttempts; offset += 1) {
    const candidate = preferredPort + offset;
    if (candidate > 65535) break;
    if (await checkAvailable(candidate, host)) {
      return { port: candidate, reuseExisting: false };
    }
  }
  throw new Error(`No available local port found starting from ${preferredPort}.`);
}

export function resolveRuntimePaths({ isPackaged, resourcesPath, repoRoot }) {
  if (isPackaged) {
    const serverRoot = path.join(resourcesPath, "app-server");
    return {
      serverRoot,
      serverEntry: path.join(serverRoot, ".output", "server", "index.mjs"),
      migrationsDir: path.join(serverRoot, "drizzle", "migrations"),
    };
  }
  return {
    serverRoot: repoRoot,
    serverEntry: path.join(repoRoot, ".output", "server", "index.mjs"),
    migrationsDir: path.join(repoRoot, "drizzle", "migrations"),
  };
}

export function createTrayMenuSpec({ port, isWindowVisible }) {
  return [
    { id: "open-window", label: isWindowVisible ? "Focus AgentRoom" : "Open AgentRoom" },
    { id: "open-browser", label: `Open in Browser (127.0.0.1:${port})` },
    { id: "open-data", label: "Open Data Folder" },
    { type: "separator" },
    { id: "quit", label: "Quit AgentRoom" },
  ];
}
