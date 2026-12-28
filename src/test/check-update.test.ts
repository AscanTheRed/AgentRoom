import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs script without type declarations
import * as updater from "../../scripts/check-update.mjs";

const {
  compareVersions,
  isNewerVersion,
  decideGitUpdate,
  decideZipUpdate,
  isYesAnswer,
  startScriptChanged,
  isDirectRun,
} = updater as {
  compareVersions: (a: unknown, b: unknown) => number | null;
  isNewerVersion: (a: unknown, b: unknown) => boolean;
  decideGitUpdate: (input: {
    localVersion: string;
    latestRelease: string | null;
    commitsBehind: number | null;
  }) => { updateAvailable: boolean; message: string | null };
  decideZipUpdate: (input: { localVersion: string; latestRelease: string | null }) => {
    updateAvailable: boolean;
    lines: string[];
  };
  isYesAnswer: (answer: unknown) => boolean;
  startScriptChanged: (files: string[] | null, platform?: string) => boolean;
  isDirectRun: (metaUrl: string, argv1?: string) => boolean;
};

describe("check-update version comparison", () => {
  it("compares patch versions", () => {
    expect(compareVersions("0.1.1", "0.1.2")).toBe(-1);
    expect(compareVersions("0.1.2", "0.1.1")).toBe(1);
    expect(isNewerVersion("0.1.2", "0.1.1")).toBe(true);
    expect(isNewerVersion("0.1.1", "0.1.2")).toBe(false);
  });

  it("strips a leading v and compares numerically, not as text", () => {
    expect(compareVersions("v0.1.10", "0.1.2")).toBe(1);
    expect(isNewerVersion("v0.1.10", "0.1.2")).toBe(true);
    expect(isNewerVersion("v0.1.1", "0.1.1")).toBe(false);
  });

  it("treats missing parts as zero", () => {
    expect(compareVersions("0.1", "0.1.0")).toBe(0);
    expect(compareVersions("0.1", "0.1.1")).toBe(-1);
    expect(isNewerVersion("0.1.1", "0.1")).toBe(true);
    expect(compareVersions("1", "0.9.9")).toBe(1);
  });

  it("returns null for invalid versions and never reports them as newer", () => {
    for (const bad of ["", "latest", "1.2.x", "v", "1..2", null, undefined, 3]) {
      expect(compareVersions(bad, "0.1.1")).toBeNull();
      expect(isNewerVersion(bad, "0.1.1")).toBe(false);
    }
    expect(compareVersions("0.1.1", "abc")).toBeNull();
  });
});

describe("check-update decision for git installs", () => {
  it("offers an update when the latest release is newer", () => {
    const decision = decideGitUpdate({
      localVersion: "0.1.1",
      latestRelease: "v0.1.2",
      commitsBehind: 0,
    });
    expect(decision.updateAvailable).toBe(true);
    expect(decision.message).toBe("Update available: v0.1.1 -> v0.1.2");
  });

  it("offers an update when commits are behind even without a newer release", () => {
    const decision = decideGitUpdate({
      localVersion: "0.1.1",
      latestRelease: "v0.1.1",
      commitsBehind: 2,
    });
    expect(decision.updateAvailable).toBe(true);
    expect(decision.message).toBe("Update available: 2 new commit(s) on main (current v0.1.1)");
  });

  it("offers an update from commits behind when the release check failed", () => {
    const decision = decideGitUpdate({
      localVersion: "0.1.1",
      latestRelease: null,
      commitsBehind: 1,
    });
    expect(decision.updateAvailable).toBe(true);
  });

  it("does nothing when up to date", () => {
    expect(
      decideGitUpdate({ localVersion: "0.1.1", latestRelease: "v0.1.1", commitsBehind: 0 }),
    ).toEqual({
      updateAvailable: false,
      message: null,
    });
    // A local version ahead of the latest release is not an update.
    expect(
      decideGitUpdate({ localVersion: "0.2.0", latestRelease: "v0.1.1", commitsBehind: 0 })
        .updateAvailable,
    ).toBe(false);
  });

  it("does nothing when offline (release and fetch unknown)", () => {
    expect(
      decideGitUpdate({ localVersion: "0.1.1", latestRelease: null, commitsBehind: null }),
    ).toEqual({
      updateAvailable: false,
      message: null,
    });
  });
});

describe("check-update decision for ZIP installs", () => {
  it("shows a download notice when the latest release is newer", () => {
    const decision = decideZipUpdate({ localVersion: "0.1.1", latestRelease: "v0.1.2" });
    expect(decision.updateAvailable).toBe(true);
    expect(decision.lines).toEqual([
      "Update available: v0.1.1 -> v0.1.2",
      "Download the latest ZIP from https://github.com/AscanTheRed/AgentRoom/releases/latest (your data/ folder is safe).",
    ]);
  });

  it("shows nothing when up to date", () => {
    expect(
      decideZipUpdate({ localVersion: "0.1.1", latestRelease: "v0.1.1" }).updateAvailable,
    ).toBe(false);
  });

  it("shows nothing when offline", () => {
    expect(decideZipUpdate({ localVersion: "0.1.1", latestRelease: null })).toEqual({
      updateAvailable: false,
      lines: [],
    });
  });
});

describe("check-update helpers", () => {
  it("accepts only y or yes, case-insensitive", () => {
    for (const yes of ["y", "Y", "yes", "YES", " Yes "]) expect(isYesAnswer(yes)).toBe(true);
    for (const no of ["", "n", "N", "no", "yep", undefined]) expect(isYesAnswer(no)).toBe(false);
  });

  it("detects when the platform start script changed", () => {
    expect(startScriptChanged(["README.md", "start.bat"], "win32")).toBe(true);
    expect(startScriptChanged(["README.md", "start.bat"], "linux")).toBe(false);
    expect(startScriptChanged(["start.sh"], "linux")).toBe(true);
    expect(startScriptChanged(["start.sh"], "darwin")).toBe(true);
    expect(startScriptChanged([], "win32")).toBe(false);
  });

  it("does not treat an import as a direct run", () => {
    const url = "file:///repo/scripts/check-update.mjs";
    expect(isDirectRun(url, "/repo/node_modules/vitest/vitest.mjs")).toBe(false);
    expect(isDirectRun(url, undefined)).toBe(false);
  });
});

describe("start scripts run the update check", () => {
  it("start.bat calls check-update.mjs and handles exit code 42", () => {
    const bat = readFileSync("start.bat", "utf8");
    const nodeCheck = bat.indexOf("where npm");
    const updateCall = bat.indexOf("node scripts\\check-update.mjs");
    const install = bat.indexOf("node_modules");
    expect(updateCall).toBeGreaterThan(nodeCheck);
    expect(updateCall).toBeLessThan(bat.indexOf('if not exist "node_modules\\"'));
    expect(install).toBeGreaterThan(-1);
    expect(bat).toContain('set "UPDATE_EXIT=%errorlevel%"');
    expect(bat).toContain('if "%UPDATE_EXIT%"=="42"');
    expect(bat).toContain('set "AGENTROOM_SKIP_UPDATE=1"');
    expect(bat).toContain('"%~f0"');
    expect(bat).toContain('if not "%UPDATE_EXIT%"=="0" goto :failed');
    // The exit code must be captured outside any parenthesised block.
    const capture = bat.indexOf('set "UPDATE_EXIT=%errorlevel%"');
    expect(bat.slice(updateCall, capture)).not.toContain("(");
  });

  it("start.sh calls check-update.mjs and handles exit code 42", () => {
    const sh = readFileSync("start.sh", "utf8");
    const updateCall = sh.indexOf("node scripts/check-update.mjs");
    expect(updateCall).toBeGreaterThan(sh.indexOf("command -v npm"));
    expect(updateCall).toBeLessThan(sh.indexOf("if [ ! -d node_modules ]"));
    expect(sh).toContain("UPDATE_EXIT=$?");
    expect(sh).toContain('[ "$UPDATE_EXIT" -eq 42 ]');
    expect(sh).toContain('AGENTROOM_SKIP_UPDATE=1 exec "$0" "$@"');
    expect(sh).toContain('exit "$UPDATE_EXIT"');
  });

  it("check-update.mjs only uses Node.js built-ins", () => {
    const source = readFileSync("scripts/check-update.mjs", "utf8");
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const specifier of imports) expect(specifier?.startsWith("node:")).toBe(true);
  });
});
