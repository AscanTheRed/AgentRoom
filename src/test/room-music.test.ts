import { readFileSync, statSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isIosDevice } from "@/hooks/use-room-music";
import {
  ATMOSPHERES,
  DEFAULT_MUSIC_VOLUME,
  getAtmosphereMusicUrl,
  homeAtmosphereKey,
  homeMusicKey,
  loadHomeAtmosphere,
  loadHomeMusic,
  loadRoomAtmosphere,
  loadRoomMusic,
  roomAtmosphereKey,
  roomMusicKey,
  saveHomeMusic,
  saveRoomAtmosphere,
  saveRoomMusic,
} from "@/lib/room-atmospheres";

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const SIZES: Record<string, number> = {
  stardust: 394604,
  "tokyo-rain": 536588,
  sakura: 562988,
  aurora: 539564,
  fireplace: 516332,
  moonlight: 453164,
  cyberpunk: 425996,
};

describe("atmosphere music tracks", () => {
  it("has no track for Classic and one per illustrated theme", () => {
    expect(getAtmosphereMusicUrl("classic")).toBeNull();
    for (const id of ["stardust", "tokyo-rain", "sakura", "aurora", "fireplace", "moonlight", "cyberpunk"] as const) {
      expect(getAtmosphereMusicUrl(id)).toBe(`/atmospheres/music/${id}.mp3`);
    }
    expect(ATMOSPHERES.filter((a) => getAtmosphereMusicUrl(a.id) !== null)).toHaveLength(7);
  });

  it("ships the seven files untouched", () => {
    for (const [id, size] of Object.entries(SIZES)) {
      expect(statSync(`public/atmospheres/music/${id}.mp3`).size, id).toBe(size);
    }
  });
});

describe("music preferences", () => {
  it("is off at 25% volume by default", () => {
    expect(DEFAULT_MUSIC_VOLUME).toBe(0.25);
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: false, volume: 0.25 });
    expect(loadHomeMusic("u1")).toEqual({ enabled: false, volume: 0.25 });
  });

  it("saves and loads per person, per room and for Home", () => {
    expect(roomMusicKey("u1", "r1")).toBe("agentroom:atmosphere-music:v1:u1:room:r1");
    expect(homeMusicKey("u1")).toBe("agentroom:atmosphere-music:v1:u1:home");
    saveRoomMusic("u1", "r1", { enabled: true, volume: 0.6 });
    saveHomeMusic("u1", { enabled: true, volume: 0.1 });
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: true, volume: 0.6 });
    expect(loadHomeMusic("u1")).toEqual({ enabled: true, volume: 0.1 });
    expect(loadRoomMusic("u1", "r2")).toEqual({ enabled: false, volume: 0.25 });
    expect(loadRoomMusic("u2", "r1")).toEqual({ enabled: false, volume: 0.25 });
  });

  it("leaves Phase 1 theme entries exactly as they were", () => {
    const room = { theme: "sakura", dim: 0.5, motion: false };
    const home = { theme: "moonlight", dim: 0.7, motion: true };
    window.localStorage.setItem(roomAtmosphereKey("u1", "r1"), JSON.stringify(room));
    window.localStorage.setItem(homeAtmosphereKey("u1"), JSON.stringify(home));
    // An old entry has no music: off, 25%.
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: false, volume: 0.25 });
    saveRoomMusic("u1", "r1", { enabled: true, volume: 0.8 });
    saveHomeMusic("u1", { enabled: true, volume: 0.8 });
    expect(loadRoomAtmosphere("u1", "r1", false)).toEqual(room);
    expect(loadHomeAtmosphere("u1", false)).toEqual(home);
    expect(JSON.parse(window.localStorage.getItem(roomAtmosphereKey("u1", "r1")) ?? "")).toEqual(room);
    // Saving the theme again does not touch the music either.
    saveRoomAtmosphere("u1", "r1", { theme: "aurora", dim: 0.4, motion: true });
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: true, volume: 0.8 });
  });

  it("clamps the volume to 0..1 on save and on load", () => {
    saveRoomMusic("u1", "r1", { enabled: true, volume: 7 });
    expect(loadRoomMusic("u1", "r1").volume).toBe(1);
    window.localStorage.setItem(roomMusicKey("u1", "r1"), JSON.stringify({ enabled: true, volume: -3 }));
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: true, volume: 0 });
  });

  it("falls back field by field on bad data, corrupt JSON and a store that throws", () => {
    window.localStorage.setItem(roomMusicKey("u1", "r1"), JSON.stringify({ enabled: "yes", volume: 0.5 }));
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: false, volume: 0.5 });
    window.localStorage.setItem(roomMusicKey("u1", "r1"), JSON.stringify({ enabled: true, volume: "loud" }));
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: true, volume: 0.25 });
    window.localStorage.setItem(homeMusicKey("u1"), "{not json");
    expect(loadHomeMusic("u1")).toEqual({ enabled: false, volume: 0.25 });
    window.localStorage.setItem(homeMusicKey("u1"), "null");
    expect(loadHomeMusic("u1")).toEqual({ enabled: false, volume: 0.25 });
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    vi.stubGlobal("window", { localStorage: broken });
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: false, volume: 0.25 });
    expect(() => saveRoomMusic("u1", "r1", { enabled: true, volume: 0.5 })).not.toThrow();
  });

  it("is safe on the server, where there is no window", () => {
    vi.stubGlobal("window", undefined);
    expect(loadRoomMusic("u1", "r1")).toEqual({ enabled: false, volume: 0.25 });
    expect(loadHomeMusic("u1")).toEqual({ enabled: false, volume: 0.25 });
    expect(() => saveHomeMusic("u1", { enabled: true, volume: 0.5 })).not.toThrow();
  });
});

describe("isIosDevice", () => {
  const device = (userAgent: string, platform: string, maxTouchPoints: number) => vi.stubGlobal("navigator", { userAgent, platform, maxTouchPoints });

  it("is false on the server", () => {
    vi.stubGlobal("navigator", undefined);
    expect(isIosDevice()).toBe(false);
  });

  it("recognises an iPhone and an iPad that reports a desktop Mac", () => {
    device("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1", "iPhone", 5);
    expect(isIosDevice()).toBe(true);
    device("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15", "MacIntel", 5);
    expect(isIosDevice()).toBe(true);
  });

  it("is false on desktop Chrome, on a Mac or on Windows", () => {
    device("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", "MacIntel", 0);
    expect(isIosDevice()).toBe(false);
    device("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", "Win32", 10);
    expect(isIosDevice()).toBe(false);
  });
});

describe("music wiring", () => {
  it("has no info icon next to Send in the message box", () => {
    const composer = readFileSync("src/components/agentroom/Composer.tsx", "utf8");
    expect(composer).not.toContain("HelpTip");
    expect(composer).toContain('aria-label="Send message"');
  });

  it("offers the quick music button beside Atmosphere in the room and on Home, and adds no global script", () => {
    for (const file of ["src/routes/_authenticated/app.$roomId.tsx", "src/routes/_authenticated/app.index.tsx"]) {
      const text = readFileSync(file, "utf8");
      expect(text, file).toContain("<MusicToggle music={music}");
      expect(text, file).toContain("music={music}\n");
    }
    const toggle = readFileSync("src/components/agentroom/MusicToggle.tsx", "utf8");
    expect(toggle).toContain("if (!music.available) return null;");
    expect(toggle).toContain('"Turn music off" : "Turn music on"');
    const dialog = readFileSync("src/components/agentroom/AtmosphereDialog.tsx", "utf8");
    expect(dialog).toContain("Classic is silent");
    expect(dialog).toContain("Use device volume buttons on iOS");
    expect(readFileSync("src/routes/__root.tsx", "utf8")).not.toContain("music.js");
  });
});
