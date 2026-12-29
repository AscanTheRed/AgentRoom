// Server-side Tailscale CLI integration for the local AgentRoom setup wizard.
// Security invariants:
// - Owner-only (never invited guests).
// - Guards against cross-site requests and DNS rebinding.
// - Fixed argument arrays with shell: false; never interpolates user input into CLI commands.
// - Strict timeouts on every CLI call; never runs `tailscale funnel`.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { LOCAL_USER_ID } from "@/lib/local-db/constants";
import { getPublicUrl } from "@/lib/settings.server";
import {
  extractTrustedTailscaleLoginUrl,
  isTailscalePermissionError,
  isTailscaleUrl,
  parseTailscaleServeStatusJson,
  parseTailscaleStatusJson,
  TAILSCALE_LINUX_OPERATOR_COMMAND,
  type TailscaleLoginResult,
  type TailscaleServeStartResult,
  type TailscaleStatus,
  type TailscaleVerifyResult,
} from "./tailscale";

const CLI_TIMEOUT_MS = 8_000;
const STREAM_CAPTURE_TIMEOUT_MS = 6_000;
const PENDING_SERVE_MAX_MS = 5 * 60_000;
const VERIFY_TIMEOUT_MS = 14_000;

export interface CliExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  errorCode?: string | undefined;
}

export interface TailscaleCliDeps {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  existsSync?: (p: string) => boolean;
  exec?: (bin: string, args: readonly string[], timeoutMs: number) => Promise<CliExecResult>;
  spawnStream?: (
    bin: string,
    args: readonly string[],
    opts: { captureMs: number; maxLifetimeMs: number },
  ) => Promise<{
    url: string | null;
    stdout: string;
    stderr: string;
    exited: boolean;
    exitCode: number | null;
    errorCode?: string | undefined;
  }>;
  fetchImpl?: typeof fetch;
}

// Track at most one background `tailscale serve --bg` process waiting for first-time tailnet enablement.
let activePendingServeChild: ChildProcess | null = null;
let activePendingServeTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingServeChild() {
  if (activePendingServeTimer) {
    clearTimeout(activePendingServeTimer);
    activePendingServeTimer = null;
  }
  if (activePendingServeChild && !activePendingServeChild.killed) {
    try {
      activePendingServeChild.kill();
    } catch {
      // ignore
    }
  }
  activePendingServeChild = null;
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

function extractHostname(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return "";
  try {
    return new URL(`http://${trimmed}`).hostname.toLowerCase();
  } catch {
    return trimmed.split(":")[0] ?? "";
  }
}

/**
 * Enforces owner-only access and defends against cross-site requests and DNS rebinding.
 */
export async function assertOwnerLocalRequest(
  userId: string,
  request?: Request,
  opts?: { savedPublicUrl?: string; env?: NodeJS.ProcessEnv },
): Promise<void> {
  if (userId !== LOCAL_USER_ID) {
    throw new Error("Only the local AgentRoom owner can manage external access settings.");
  }
  if (!request) return;

  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    throw new Error("Cross-site requests are not allowed for external access settings.");
  }

  const hostHeader = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  const requestHost = hostHeader ? extractHostname(hostHeader) : (() => {
    try {
      return new URL(request.url).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();

  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    let originHost = "";
    try {
      originHost = new URL(originHeader).hostname.toLowerCase();
    } catch {
      throw new Error("Invalid request origin.");
    }
    if (requestHost && originHost !== requestHost) {
      // Allow localhost <-> 127.0.0.1 only when both are loopback.
      if (!(isLoopbackHost(originHost) && isLoopbackHost(requestHost))) {
        throw new Error("Cross-origin requests are not allowed for external access settings.");
      }
    }
  }

  if (requestHost && !isLoopbackHost(requestHost) && !requestHost.endsWith(".ts.net")) {
    let allowedHost = "";
    const saved = opts?.savedPublicUrl ?? (await getPublicUrl()).publicUrl;
    if (saved) {
      try {
        allowedHost = new URL(saved).hostname.toLowerCase();
      } catch {
        allowedHost = "";
      }
    }
    if (!allowedHost || requestHost !== allowedHost) {
      throw new Error("Request host is not allowed for local Tailscale management.");
    }
  }
}

/**
 * Determines the actual port AgentRoom is listening on.
 * Electron can fall back to another port (passed via NITRO_PORT/PORT);
 * otherwise reads the request URL port on loopback or falls back to 3000.
 */
export function detectListeningPort(request?: Request, env: NodeJS.ProcessEnv = process.env): number {
  const fromEnv = env["NITRO_PORT"]?.trim() || env["PORT"]?.trim() || "";
  if (fromEnv) {
    const parsed = Number.parseInt(fromEnv, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) return parsed;
  }
  if (request) {
    try {
      const parsedUrl = new URL(request.url);
      if (isLoopbackHost(parsedUrl.hostname) && parsedUrl.port) {
        const parsed = Number.parseInt(parsedUrl.port, 10);
        if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) return parsed;
      }
    } catch {
      // ignore
    }
  }
  return 3000;
}

/**
 * Finds the Tailscale CLI binary on PATH or standard Windows/macOS/Linux locations.
 */
export function findTailscaleBinary(deps?: Pick<TailscaleCliDeps, "platform" | "env" | "existsSync">): string | null {
  const platform = deps?.platform ?? process.platform;
  const env = deps?.env ?? process.env;
  const exists = deps?.existsSync ?? fs.existsSync;

  const exeName = platform === "win32" ? "tailscale.exe" : "tailscale";
  const pathEnv = env["PATH"] ?? env["Path"] ?? "";
  const sep = platform === "win32" ? ";" : ":";
  const pathJoin = platform === "win32" ? path.win32.join : path.posix.join;

  for (const dir of pathEnv.split(sep)) {
    const cleanDir = dir.trim().replace(/^"(.*)"$/, "$1");
    if (!cleanDir) continue;
    const candidate = pathJoin(cleanDir, exeName);
    if (exists(candidate)) return candidate;
  }

  const fallbacks: string[] =
    platform === "win32"
      ? [
          "C:\\Program Files\\Tailscale\\tailscale.exe",
          "C:\\Program Files (x86)\\Tailscale\\tailscale.exe",
        ]
      : platform === "darwin"
        ? [
            "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
            "/opt/homebrew/bin/tailscale",
            "/usr/local/bin/tailscale",
          ]
        : ["/usr/bin/tailscale", "/usr/local/bin/tailscale"];

  for (const candidate of fallbacks) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

function defaultExec(bin: string, args: readonly string[], timeoutMs: number): Promise<CliExecResult> {
  return new Promise((resolve) => {
    execFile(
      bin,
      [...args],
      {
        shell: false,
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), exitCode: 0 });
          return;
        }
        const errObj = error as NodeJS.ErrnoException & { code?: string | number };
        const errorCode = typeof errObj.code === "string" ? errObj.code : undefined;
        const exitCode = typeof errObj.code === "number" ? errObj.code : null;
        resolve({
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? "") || error.message,
          exitCode,
          errorCode,
        });
      },
    );
  });
}

function defaultSpawnStream(
  bin: string,
  args: readonly string[],
  opts: { captureMs: number; maxLifetimeMs: number; keepAliveOnUrl?: boolean },
): Promise<{
  url: string | null;
  stdout: string;
  stderr: string;
  exited: boolean;
  exitCode: number | null;
  errorCode?: string | undefined;
}> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let foundUrl: string | null = null;

    let child: ChildProcess;
    try {
      child = spawn(bin, [...args], {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      resolve({
        url: null,
        stdout: "",
        stderr: e.message,
        exited: true,
        exitCode: null,
        errorCode: typeof e.code === "string" ? e.code : undefined,
      });
      return;
    }

    const finish = (exited: boolean, exitCode: number | null, errorCode?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(captureTimer);
      if (!exited) {
        if (foundUrl && opts.keepAliveOnUrl) {
          clearPendingServeChild();
          activePendingServeChild = child;
          activePendingServeTimer = setTimeout(() => clearPendingServeChild(), opts.maxLifetimeMs);
          activePendingServeTimer.unref?.();
          child.once("exit", () => {
            if (activePendingServeChild === child) {
              if (activePendingServeTimer) clearTimeout(activePendingServeTimer);
              activePendingServeTimer = null;
              activePendingServeChild = null;
            }
          });
        } else {
          try {
            child.kill();
          } catch {
            // ignore
          }
        }
      }
      resolve({ url: foundUrl, stdout, stderr, exited, exitCode, errorCode });
    };

    const inspectChunk = (chunk: Buffer | string, isErr: boolean) => {
      const text = String(chunk);
      if (isErr) stderr += text;
      else stdout += text;
      const url = extractTrustedTailscaleLoginUrl(stdout + "\n" + stderr);
      if (url) {
        foundUrl = url;
        finish(false, null);
      }
    };

    child.stdout?.on("data", (c) => inspectChunk(c, false));
    child.stderr?.on("data", (c) => inspectChunk(c, true));
    child.on("error", (err: NodeJS.ErrnoException) => {
      stderr += err.message;
      finish(true, null, typeof err.code === "string" ? err.code : undefined);
    });
    child.on("exit", (code) => {
      finish(true, code);
    });

    const captureTimer = setTimeout(() => finish(false, null), opts.captureMs);
    captureTimer.unref?.();
  });
}

export async function getTailscaleStatus(
  opts: { port: number; deps?: TailscaleCliDeps },
): Promise<TailscaleStatus> {
  const { port, deps } = opts;
  const serveCommand = `tailscale serve --bg ${port}`;
  const bin = findTailscaleBinary(deps);
  const exec = deps?.exec ?? defaultExec;

  if (!bin) {
    return {
      installed: false,
      binaryPath: null,
      version: null,
      signedIn: false,
      backendState: null,
      dnsName: null,
      tailnetName: null,
      httpsUrl: null,
      authUrl: null,
      port,
      serveCommand,
      serveActive: false,
      serveConflict: null,
      funnelEnabled: false,
      permissionError: null,
      error: null,
    };
  }

  const [versionRes, statusRes] = await Promise.all([
    exec(bin, ["version"], CLI_TIMEOUT_MS),
    exec(bin, ["status", "--json"], CLI_TIMEOUT_MS),
  ]);

  if (versionRes.errorCode === "ENOENT" && statusRes.errorCode === "ENOENT") {
    return {
      installed: false,
      binaryPath: null,
      version: null,
      signedIn: false,
      backendState: null,
      dnsName: null,
      tailnetName: null,
      httpsUrl: null,
      authUrl: null,
      port,
      serveCommand,
      serveActive: false,
      serveConflict: null,
      funnelEnabled: false,
      permissionError: null,
      error: null,
    };
  }

  const version = versionRes.stdout.trim().split(/\r?\n/)[0]?.trim() || null;
  const combinedStatusErr = `${statusRes.stderr}\n${statusRes.stdout}`;

  const parsedStatus = parseTailscaleStatusJson(statusRes.stdout);
  let permissionError: { message: string; operatorCommand: string } | null = null;
  let error: string | null = null;

  if (!parsedStatus.backendState && statusRes.exitCode !== 0) {
    if (isTailscalePermissionError(combinedStatusErr)) {
      permissionError = {
        message: "Tailscale needs operator permission for your Linux user.",
        operatorCommand: TAILSCALE_LINUX_OPERATOR_COMMAND,
      };
    } else {
      error = statusRes.stderr.trim() || "Could not read Tailscale status. Make sure the Tailscale app or daemon is running.";
    }
  }

  let serveActive = false;
  let serveConflict: { target: string } | null = null;
  let funnelEnabled = false;

  if (parsedStatus.signedIn) {
    const serveRes = await exec(bin, ["serve", "status", "--json"], CLI_TIMEOUT_MS);
    if (serveRes.exitCode === 0) {
      const parsedServe = parseTailscaleServeStatusJson(serveRes.stdout, port);
      serveActive = parsedServe.serveActive;
      serveConflict = parsedServe.serveConflict;
      funnelEnabled = parsedServe.funnelEnabled;
    } else {
      const combinedServeErr = `${serveRes.stderr}\n${serveRes.stdout}`;
      if (isTailscalePermissionError(combinedServeErr)) {
        permissionError = {
          message: "Tailscale Serve needs operator permission for your Linux user.",
          operatorCommand: TAILSCALE_LINUX_OPERATOR_COMMAND,
        };
      }
    }
  }

  return {
    installed: true,
    binaryPath: bin,
    version,
    signedIn: parsedStatus.signedIn,
    backendState: parsedStatus.backendState,
    dnsName: parsedStatus.dnsName,
    tailnetName: parsedStatus.tailnetName,
    httpsUrl: parsedStatus.httpsUrl,
    authUrl: parsedStatus.authUrl,
    port,
    serveCommand,
    serveActive,
    serveConflict,
    funnelEnabled,
    permissionError,
    error,
  };
}

export async function startTailscaleLogin(opts?: { deps?: TailscaleCliDeps }): Promise<TailscaleLoginResult> {
  const deps = opts?.deps;
  const bin = findTailscaleBinary(deps);
  if (!bin) {
    return { status: "error", message: "Tailscale CLI was not found on this machine." };
  }

  const exec = deps?.exec ?? defaultExec;
  const statusRes = await exec(bin, ["status", "--json"], CLI_TIMEOUT_MS);
  const parsed = parseTailscaleStatusJson(statusRes.stdout);
  if (parsed.signedIn) {
    return { status: "signed_in" };
  }
  if (parsed.authUrl) {
    return { status: "auth_url", authUrl: parsed.authUrl };
  }

  const spawnStream =
    deps?.spawnStream ??
    ((b, a, o) => defaultSpawnStream(b, a, { ...o, keepAliveOnUrl: false }));

  // Try `tailscale login` first (fixed args, no shell); fall back to `tailscale up` if unsupported.
  let res = await spawnStream(bin, ["login"], {
    captureMs: STREAM_CAPTURE_TIMEOUT_MS,
    maxLifetimeMs: 30_000,
  });

  if (res.url) {
    return { status: "auth_url", authUrl: res.url };
  }

  const combined = `${res.stderr}\n${res.stdout}`;
  if (isTailscalePermissionError(combined)) {
    return {
      status: "permission_denied",
      message: "Tailscale needs operator permission for your Linux user before AgentRoom can start sign-in.",
      operatorCommand: TAILSCALE_LINUX_OPERATOR_COMMAND,
    };
  }

  if (res.exited && res.exitCode !== 0 && /unknown subcommand|flag provided/i.test(combined)) {
    res = await spawnStream(bin, ["up"], {
      captureMs: STREAM_CAPTURE_TIMEOUT_MS,
      maxLifetimeMs: 30_000,
    });
    if (res.url) {
      return { status: "auth_url", authUrl: res.url };
    }
    const upCombined = `${res.stderr}\n${res.stdout}`;
    if (isTailscalePermissionError(upCombined)) {
      return {
        status: "permission_denied",
        message: "Tailscale needs operator permission for your Linux user.",
        operatorCommand: TAILSCALE_LINUX_OPERATOR_COMMAND,
      };
    }
  }

  // Re-check status in case the CLI or desktop app completed sign-in immediately.
  const afterRes = await exec(bin, ["status", "--json"], CLI_TIMEOUT_MS);
  const afterParsed = parseTailscaleStatusJson(afterRes.stdout);
  if (afterParsed.signedIn) {
    return { status: "signed_in" };
  }
  if (afterParsed.authUrl) {
    return { status: "auth_url", authUrl: afterParsed.authUrl };
  }

  return {
    status: "open_app",
    message: "Open the Tailscale app in your system tray or menu bar and sign in, then click Check again.",
  };
}

export async function startTailscaleServe(opts: {
  port: number;
  deps?: TailscaleCliDeps;
}): Promise<TailscaleServeStartResult> {
  const { port, deps } = opts;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { status: "error", message: "Invalid local server port.", port: 3000 };
  }

  const bin = findTailscaleBinary(deps);
  if (!bin) {
    return { status: "error", message: "Tailscale CLI was not found on this machine.", port };
  }

  const exec = deps?.exec ?? defaultExec;

  // Never silently overwrite an unrelated Serve configuration on port 443.
  const existingServeRes = await exec(bin, ["serve", "status", "--json"], CLI_TIMEOUT_MS);
  if (existingServeRes.exitCode === 0) {
    const parsedServe = parseTailscaleServeStatusJson(existingServeRes.stdout, port);
    if (parsedServe.serveActive) {
      const statusRes = await exec(bin, ["status", "--json"], CLI_TIMEOUT_MS);
      const parsedStatus = parseTailscaleStatusJson(statusRes.stdout);
      return { status: "started", httpsUrl: parsedStatus.httpsUrl, port };
    }
    if (parsedServe.serveConflict) {
      return { status: "conflict", target: parsedServe.serveConflict.target, port };
    }
  }

  const spawnStream =
    deps?.spawnStream ??
    ((b, a, o) => defaultSpawnStream(b, a, { ...o, keepAliveOnUrl: true }));

  // Fixed argument array; never calls funnel.
  const res = await spawnStream(bin, ["serve", "--bg", String(port)], {
    captureMs: STREAM_CAPTURE_TIMEOUT_MS,
    maxLifetimeMs: PENDING_SERVE_MAX_MS,
  });

  if (res.url) {
    return { status: "needs_enable", enableUrl: res.url, port };
  }

  const combined = `${res.stderr}\n${res.stdout}`;
  if (isTailscalePermissionError(combined)) {
    return {
      status: "permission_denied",
      message: "Tailscale Serve requires operator permission on Linux.",
      operatorCommand: TAILSCALE_LINUX_OPERATOR_COMMAND,
      port,
    };
  }

  if (res.exited && res.exitCode === 0) {
    const statusRes = await exec(bin, ["status", "--json"], CLI_TIMEOUT_MS);
    const parsedStatus = parseTailscaleStatusJson(statusRes.stdout);
    return { status: "started", httpsUrl: parsedStatus.httpsUrl, port };
  }

  // Re-check serve status in case it succeeded just before timeout.
  const recheckRes = await exec(bin, ["serve", "status", "--json"], CLI_TIMEOUT_MS);
  if (recheckRes.exitCode === 0) {
    const parsedServe = parseTailscaleServeStatusJson(recheckRes.stdout, port);
    if (parsedServe.serveActive) {
      const statusRes = await exec(bin, ["status", "--json"], CLI_TIMEOUT_MS);
      const parsedStatus = parseTailscaleStatusJson(statusRes.stdout);
      return { status: "started", httpsUrl: parsedStatus.httpsUrl, port };
    }
  }

  return {
    status: "error",
    message: res.stderr.trim() || res.stdout.trim() || "Could not start Tailscale Serve. Try running the command manually in a terminal.",
    port,
  };
}

/**
 * Verifies that the owner's .ts.net HTTPS address responds.
 * Only probes https://*.ts.net addresses to prevent arbitrary SSRF.
 * Tolerant of first-time Tailscale HTTPS certificate issuance (retries once).
 */
export async function verifyTailscaleAddress(opts: {
  url: string;
  deps?: Pick<TailscaleCliDeps, "fetchImpl">;
}): Promise<TailscaleVerifyResult> {
  const clean = opts.url.trim().replace(/\/+$/, "");
  if (!isTailscaleUrl(clean)) {
    return {
      ok: false,
      url: clean,
      reason: "invalid_url",
      message: "Only https://<machine>.<tailnet>.ts.net addresses can be verified here.",
    };
  }

  const probeUrl = `${clean}/manifest.webmanifest`;
  const fetchImpl = opts.deps?.fetchImpl ?? fetch;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
    try {
      const res = await fetchImpl(probeUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok || (res.status >= 200 && res.status < 400)) {
        return { ok: true, url: clean, status: res.status };
      }
      return {
        ok: false,
        url: clean,
        reason: "unreachable",
        message: `Tailscale Serve answered with HTTP ${res.status}. Make sure it points to this AgentRoom port.`,
      };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }

  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr ?? "");
  const looksLikeCertOrTls = /cert|tls|ssl|handshake|econnreset|abort|timeout/i.test(msg);
  return {
    ok: false,
    url: clean,
    reason: looksLikeCertOrTls ? "cert_pending" : "unreachable",
    message: looksLikeCertOrTls
      ? "Still waiting for Tailscale's first HTTPS certificate (this can take up to 30 seconds). Wait a moment and click Check again."
      : "Could not reach this Tailscale address yet. Check that Tailscale Serve is running and click Check again.",
  };
}
