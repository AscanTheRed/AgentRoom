#!/usr/bin/env node
// AgentRoom startup update check (used by start.bat and start.sh).
// Uses only Node.js built-ins because it runs before "npm install" on a fresh clone.
//
// Exit codes:
//   0  continue starting AgentRoom
//   1  the update was applied but "npm install" failed
//   42 the update changed the running start script; re-launch it with AGENTROOM_SKIP_UPDATE=1
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

export const RELEASES_API_URL =
  "https://api.github.com/repos/AscanTheRed/AgentRoom/releases/latest";
export const RELEASES_PAGE_URL = "https://github.com/AscanTheRed/AgentRoom/releases/latest";
export const EXIT_OK = 0;
export const EXIT_INSTALL_FAILED = 1;
export const EXIT_RESTART = 42;
export const RELEASE_TIMEOUT_MS = 3000;
export const GIT_TIMEOUT_MS = 4000;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Parse "v1.2.3" / "1.2" into numeric parts, or null when it is not a plain version. */
export function parseVersion(value) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/^v/i, "");
  if (!/^\d+(\.\d+)*$/.test(cleaned)) return null;
  return cleaned.split(".").map((part) => Number.parseInt(part, 10));
}

/** Compare two versions. Returns -1, 0, 1, or null if either is invalid. Missing parts count as 0. */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  const length = Math.max(pa.length, pb.length);
  for (let i = 0; i < length; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** True only when both versions are valid and candidate is strictly newer than current. */
export function isNewerVersion(candidate, current) {
  return compareVersions(candidate, current) === 1;
}

export function formatVersion(value) {
  const text = String(value ?? "").trim();
  return /^v/i.test(text) ? "v" + text.slice(1) : "v" + text;
}

/**
 * Decide what a git install should do.
 * latestRelease: tag of the latest GitHub release, or null when unknown (offline, rate limit...).
 * commitsBehind: number of commits HEAD is behind origin/main, or null when unknown.
 */
export function decideGitUpdate({ localVersion, latestRelease, commitsBehind }) {
  const releaseNewer = latestRelease != null && isNewerVersion(latestRelease, localVersion);
  const behind = typeof commitsBehind === "number" && commitsBehind > 0;
  if (!releaseNewer && !behind) return { updateAvailable: false, message: null };
  const message = releaseNewer
    ? `Update available: ${formatVersion(localVersion)} -> ${formatVersion(latestRelease)}`
    : `Update available: ${commitsBehind} new commit(s) on main (current ${formatVersion(localVersion)})`;
  return { updateAvailable: true, message };
}

/** Decide what a ZIP install should show. */
export function decideZipUpdate({ localVersion, latestRelease }) {
  if (latestRelease == null || !isNewerVersion(latestRelease, localVersion)) {
    return { updateAvailable: false, lines: [] };
  }
  return {
    updateAvailable: true,
    lines: [
      `Update available: ${formatVersion(localVersion)} -> ${formatVersion(latestRelease)}`,
      `Download the latest ZIP from ${RELEASES_PAGE_URL} (your data/ folder is safe).`,
    ],
  };
}

export function isYesAnswer(answer) {
  const text = String(answer ?? "")
    .trim()
    .toLowerCase();
  return text === "y" || text === "yes";
}

/** True when the pulled files include the start script for this platform. */
export function startScriptChanged(changedFiles, platform = process.platform) {
  const target = platform === "win32" ? "start.bat" : "start.sh";
  return (changedFiles ?? [])
    .map((file) => String(file).trim().replace(/\\/g, "/"))
    .some((file) => file === target);
}

export function isDirectRun(metaUrl, argv1) {
  if (!argv1) return false;
  try {
    return path.resolve(fileURLToPath(metaUrl)) === path.resolve(argv1);
  } catch {
    return false;
  }
}

function readLocalVersion() {
  try {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

async function fetchLatestRelease() {
  try {
    const response = await fetch(RELEASES_API_URL, {
      headers: { "User-Agent": "AgentRoom", Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(RELEASE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return typeof data?.tag_name === "string" ? data.tag_name : null;
  } catch {
    return null;
  }
}

function runGit(args, timeout = GIT_TIMEOUT_MS) {
  try {
    const result = spawnSync("git", args, {
      cwd: ROOT,
      encoding: "utf8",
      timeout,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
      windowsHide: true,
    });
    if (result.error || result.status !== 0) return null;
    return String(result.stdout ?? "").trim();
  } catch {
    return null;
  }
}

function gitAvailable() {
  return runGit(["--version"]) !== null;
}

function isGitInstall() {
  return existsSync(path.join(ROOT, ".git")) && gitAvailable();
}

async function askYesNo(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } catch {
    return "";
  } finally {
    rl.close();
  }
}

function runInherited(command, args, useShell) {
  try {
    const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", shell: useShell });
    return !result.error && result.status === 0;
  } catch {
    return false;
  }
}

async function handleGitInstall(localVersion, latestRelease) {
  const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]);
  // Detached HEAD or another branch: never pull automatically.
  if (branch !== "main") return EXIT_OK;

  const fetched = runGit(["fetch", "--quiet", "origin", "main"]);
  if (fetched === null) return EXIT_OK; // offline or remote unreachable: stay silent

  const behindText = runGit(["rev-list", "--count", "HEAD..origin/main"]);
  const commitsBehind =
    behindText !== null && /^\d+$/.test(behindText) ? Number.parseInt(behindText, 10) : null;

  const decision = decideGitUpdate({ localVersion, latestRelease, commitsBehind });
  if (!decision.updateAvailable) return EXIT_OK;
  if (!process.stdin.isTTY) return EXIT_OK; // nobody to answer the question

  console.log("");
  console.log(decision.message);
  const answer = await askYesNo(
    "Update AgentRoom now? (Your data/ folder will not be touched) [y/N]: ",
  );
  if (!isYesAnswer(answer)) {
    console.log("Skipping update. Starting AgentRoom...");
    return EXIT_OK;
  }

  const changedText = runGit(["diff", "--name-only", "HEAD..origin/main"]);
  const changedFiles = changedText === null ? null : changedText.split(/\r?\n/).filter(Boolean);

  console.log("Updating AgentRoom (git pull --ff-only origin main)...");
  const pulled = runInherited("git", ["pull", "--ff-only", "origin", "main"], false);
  if (!pulled) {
    console.log("");
    console.log(
      "The update could not be applied (for example because of local changes or a diverged branch).",
    );
    console.log("The update was skipped. Starting the current version of AgentRoom...");
    return EXIT_OK;
  }

  console.log("Installing dependencies (npm install)...");
  const isWindows = process.platform === "win32";
  const installed = runInherited(isWindows ? "npm.cmd" : "npm", ["install"], isWindows);
  if (!installed) {
    console.error("");
    console.error(
      'The update was downloaded, but "npm install" failed. Fix the error above and run npm install again.',
    );
    return EXIT_INSTALL_FAILED;
  }

  console.log("AgentRoom was updated.");
  // If we could not tell which files changed, restart to be safe.
  if (changedFiles === null || startScriptChanged(changedFiles)) return EXIT_RESTART;
  return EXIT_OK;
}

async function main() {
  if (process.env.AGENTROOM_SKIP_UPDATE === "1") return EXIT_OK;

  const localVersion = readLocalVersion();
  if (!localVersion) return EXIT_OK;

  const latestRelease = await fetchLatestRelease();

  if (isGitInstall()) return handleGitInstall(localVersion, latestRelease);

  const decision = decideZipUpdate({ localVersion, latestRelease });
  if (decision.updateAvailable) {
    console.log("");
    for (const line of decision.lines) console.log(line);
    console.log("");
  }
  return EXIT_OK;
}

if (isDirectRun(import.meta.url, process.argv[1])) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      // Never block or crash startup because of the update check.
      process.exitCode = EXIT_OK;
    });
}
