import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ATMOSPHERES,
  DEFAULT_ATMOSPHERE,
  atmosphereDesktopUrl,
  atmosphereMobileUrl,
  atmosphereThumbUrl,
  getDefaultAtmosphereDim,
  getDefaultAtmospherePreference,
  homeAtmosphereKey,
  isAtmosphereId,
  loadHomeAtmosphere,
  loadRoomAtmosphere,
  roomAtmosphereKey,
  saveHomeAtmosphere,
  saveRoomAtmosphere,
} from "@/lib/room-atmospheres";

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("atmosphere catalog", () => {
  it("lists the eight themes in order, Classic first", () => {
    expect(ATMOSPHERES.map((a) => [a.id, a.label])).toEqual([
      ["classic", "Classic"],
      ["stardust", "Stardust"],
      ["tokyo-rain", "Tokyo Rain"],
      ["sakura", "Sakura"],
      ["aurora", "Aurora"],
      ["fireplace", "Fireplace"],
      ["moonlight", "Moonlight"],
      ["cyberpunk", "Cyberpunk"],
    ]);
    expect(DEFAULT_ATMOSPHERE).toBe("classic");
    expect(isAtmosphereId("sakura")).toBe(true);
    expect(isAtmosphereId("disco")).toBe(false);
  });

  it("builds the desktop, mobile and thumbnail addresses", () => {
    expect(atmosphereDesktopUrl("tokyo-rain")).toBe("/atmospheres/tokyo-rain.webp");
    expect(atmosphereMobileUrl("tokyo-rain")).toBe("/atmospheres/mobile/tokyo-rain.webp");
    expect(atmosphereThumbUrl("tokyo-rain")).toBe("/atmospheres/thumb/tokyo-rain.webp");
  });
});

describe("atmosphere defaults", () => {
  it("dims rooms and Home differently, more on mobile and more for Aurora", () => {
    expect(getDefaultAtmosphereDim("stardust", { surface: "room", mobile: false })).toBe(0.35);
    expect(getDefaultAtmosphereDim("aurora", { surface: "room", mobile: false })).toBe(0.4);
    expect(getDefaultAtmosphereDim("stardust", { surface: "room", mobile: true })).toBe(0.48);
    expect(getDefaultAtmosphereDim("aurora", { surface: "room", mobile: true })).toBe(0.58);
    expect(getDefaultAtmosphereDim("stardust", { surface: "home", mobile: false })).toBe(0.55);
    expect(getDefaultAtmosphereDim("aurora", { surface: "home", mobile: false })).toBe(0.6);
    expect(getDefaultAtmosphereDim("stardust", { surface: "home", mobile: true })).toBe(0.62);
    expect(getDefaultAtmosphereDim("aurora", { surface: "home", mobile: true })).toBe(0.68);
  });

  it("always starts on Classic, with motion on in rooms and off on Home", () => {
    for (const mobile of [false, true]) {
      expect(getDefaultAtmospherePreference({ surface: "room", mobile })).toMatchObject({ theme: "classic", motion: true });
      expect(getDefaultAtmospherePreference({ surface: "home", mobile })).toMatchObject({ theme: "classic", motion: false });
    }
  });
});

describe("atmosphere storage", () => {
  it("uses one key per person and room, and one per person for Home", () => {
    expect(roomAtmosphereKey("u1", "r1")).toBe("agentroom:atmosphere:v1:u1:room:r1");
    expect(homeAtmosphereKey("u1")).toBe("agentroom:atmosphere:v1:u1:home");
  });

  it("returns the default when nothing is saved", () => {
    expect(loadRoomAtmosphere("u1", "r1", false)).toEqual({ theme: "classic", dim: 0.35, motion: true });
    expect(loadHomeAtmosphere("u1", true)).toEqual({ theme: "classic", dim: 0.62, motion: false });
  });

  it("saves and loads a choice per room without touching other rooms, people or Home", () => {
    saveRoomAtmosphere("u1", "r1", { theme: "sakura", dim: 0.5, motion: false });
    saveHomeAtmosphere("u1", { theme: "moonlight", dim: 0.7, motion: true });
    expect(loadRoomAtmosphere("u1", "r1", false)).toEqual({ theme: "sakura", dim: 0.5, motion: false });
    expect(loadHomeAtmosphere("u1", false)).toEqual({ theme: "moonlight", dim: 0.7, motion: true });
    expect(loadRoomAtmosphere("u1", "r2", false).theme).toBe("classic");
    expect(loadRoomAtmosphere("u2", "r1", false).theme).toBe("classic");
  });

  it("clamps dimming to 0..0.95 on save and on load", () => {
    saveRoomAtmosphere("u1", "r1", { theme: "aurora", dim: 4, motion: true });
    expect(loadRoomAtmosphere("u1", "r1", false).dim).toBe(0.95);
    window.localStorage.setItem(roomAtmosphereKey("u1", "r1"), JSON.stringify({ theme: "aurora", dim: -2, motion: true }));
    expect(loadRoomAtmosphere("u1", "r1", false).dim).toBe(0);
  });

  it("falls back field by field on unknown themes and wrong types", () => {
    window.localStorage.setItem(roomAtmosphereKey("u1", "r1"), JSON.stringify({ theme: "disco", dim: "dark", motion: "yes" }));
    expect(loadRoomAtmosphere("u1", "r1", false)).toEqual({ theme: "classic", dim: 0.35, motion: true });
  });

  it("survives corrupt JSON and a store that throws", () => {
    window.localStorage.setItem(homeAtmosphereKey("u1"), "{not json");
    expect(loadHomeAtmosphere("u1", false)).toEqual({ theme: "classic", dim: 0.55, motion: false });
    window.localStorage.setItem(homeAtmosphereKey("u1"), "null");
    expect(loadHomeAtmosphere("u1", false).theme).toBe("classic");
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    vi.stubGlobal("window", { localStorage: broken });
    expect(loadRoomAtmosphere("u1", "r1", false).theme).toBe("classic");
    expect(() => saveRoomAtmosphere("u1", "r1", { theme: "sakura", dim: 0.5, motion: true })).not.toThrow();
  });

  it("is safe on the server, where there is no window", () => {
    vi.stubGlobal("window", undefined);
    expect(loadRoomAtmosphere("u1", "r1")).toEqual({ theme: "classic", dim: 0.35, motion: true });
    expect(loadHomeAtmosphere("u1")).toEqual({ theme: "classic", dim: 0.55, motion: false });
    expect(() => saveHomeAtmosphere("u1", { theme: "sakura", dim: 0.5, motion: true })).not.toThrow();
  });
});
