import { createElement } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomAtmosphere } from "@/components/agentroom/RoomAtmosphere";
import { roomMusicKey, homeMusicKey } from "@/lib/room-atmospheres";

type FakeAnimation = { el: Element; frames: Keyframe[]; options: KeyframeAnimationOptions; paused: boolean; cancelled: boolean };

let animations: FakeAnimation[] = [];
let box = { width: 1280, height: 720 };
const proto = Element.prototype as unknown as Record<string, unknown>;
const originalAnimate = proto["animate"];
const originalGet = proto["getAnimations"];

beforeEach(() => {
  animations = [];
  box = { width: 1280, height: 720 };
  window.localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ ...box, x: 0, y: 0, top: 0, left: 0, right: box.width, bottom: box.height, toJSON: () => ({}) }));
  proto["animate"] = function (this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const animation: FakeAnimation = { el: this, frames, options, paused: false, cancelled: false };
    animations.push(animation);
    return Object.assign(animation, {
      pause() { animation.paused = true; },
      play() { animation.paused = false; },
      cancel() { animation.cancelled = true; },
    });
  };
  proto["getAnimations"] = function (this: Element) {
    return animations.filter((a) => !a.cancelled && this.contains(a.el));
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  proto["animate"] = originalAnimate;
  proto["getAnimations"] = originalGet;
});

const fx = (name: string) => Array.from(document.querySelectorAll(`[data-atmosphere-fx] [data-fx="${name}"]`)) as HTMLElement[];

describe("Stardust Amber Sea", () => {
  it("draws the four Amber Sea layers on desktop", () => {
    render(createElement(RoomAtmosphere, { theme: "stardust", dim: 0.35, motion: true }));
    expect(fx("amber-ring")).toHaveLength(44);
    expect(fx("amber-firefly")).toHaveLength(42);
    expect(fx("amber-shimmer")).toHaveLength(40);
    expect(fx("amber-rim")).toHaveLength(1);
    expect(fx("twinkle")).toHaveLength(0);
    expect(fx("shooting-star")).toHaveLength(0);
    const rim = fx("amber-rim")[0]!;
    expect(rim.style.left).toBe("85%");
    expect(rim.style.top).toBe("1%");
    expect(rim.style.width).toBe("13%");
    expect(rim.style.height).toBe("24%");
    expect(rim.style.mixBlendMode).toBe("screen");
    const rimAnim = animations.find((a) => a.el === rim)!;
    expect(rimAnim.options.duration).toBe(11000);
    for (const ring of fx("amber-ring")) {
      const left = Number.parseFloat(ring.style.left);
      expect(left).toBeGreaterThanOrEqual(55);
      expect(left).toBeLessThanOrEqual(100);
      const anim = animations.find((a) => a.el === ring)!;
      expect(anim.frames).toHaveLength(9);
      expect(Number(anim.options.duration)).toBeGreaterThanOrEqual(4000);
      expect(Number(anim.options.duration)).toBeLessThanOrEqual(11000);
    }
    const flies = fx("amber-firefly");
    const leftSide = flies.filter((f) => Number.parseFloat(f.style.left) <= 33);
    const rightSide = flies.filter((f) => Number.parseFloat(f.style.left) >= 74);
    expect(leftSide.length + rightSide.length).toBe(42);
    expect(leftSide.length).toBeGreaterThan(0);
    expect(rightSide.length).toBeGreaterThan(0);
    for (const fly of flies) {
      const top = Number.parseFloat(fly.style.top);
      expect(top).toBeGreaterThanOrEqual(80);
      expect(top).toBeLessThanOrEqual(104);
    }
    for (const streak of fx("amber-shimmer")) {
      const left = Number.parseFloat(streak.style.left);
      expect(left).toBeGreaterThanOrEqual(79.8 - 0.01);
      expect(left).toBeLessThanOrEqual(87.8 + 0.01);
      const top = Number.parseFloat(streak.style.top);
      expect(top).toBeGreaterThanOrEqual(85.5);
      expect(top).toBeLessThanOrEqual(99.5);
    }
  });

  it("maps Amber Sea positions onto the phone crop", () => {
    box = { width: 390, height: 844 };
    render(createElement(RoomAtmosphere, { theme: "stardust", dim: 0.48, motion: true }));
    const art = document.querySelector("[data-atmosphere-art]") as HTMLElement;
    expect(art.style.backgroundImage).toContain("/atmospheres/mobile/stardust.webp");
    expect(fx("amber-ring")).toHaveLength(44);
    const rim = fx("amber-rim")[0]!;
    expect(Number.parseFloat(rim.style.left)).toBeCloseTo(52.59, 1);
    expect(Number.parseFloat(rim.style.width)).toBeCloseTo(41.09, 1);
  });

  it("pauses Amber Sea under reduced motion and when animations are off", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const mounted = render(createElement(RoomAtmosphere, { theme: "stardust", dim: 0.35, motion: true }));
    const live = () => animations.filter((a) => a.el.isConnected && !a.cancelled);
    expect(live().length).toBeGreaterThan(0);
    expect(live().every((a) => a.paused)).toBe(true);
    mounted.unmount();
  });
});

class FakeAudioContext {
  state = "running";
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  resume = vi.fn(async () => undefined);
  suspend = vi.fn(async () => undefined);
  createGain = () => ({ gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() });
  createBufferSource = () => ({ buffer: null, loop: false, onended: null, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() });
  createBuffer = (_c: number, length: number) => ({ length, getChannelData: () => new Float32Array(length) });
  decodeAudioData = (_d: ArrayBuffer, resolve: (b: unknown) => void) => {
    resolve({ decoded: true });
    return Promise.resolve({ decoded: true });
  };
}

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

describe("music restore on reopen", () => {
  async function loadHook() {
    vi.resetModules();
    const mod = await import("@/hooks/use-room-music");
    return mod.useRoomMusic;
  }

  beforeEach(() => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
  });

  it("tries to play at once when music was saved on", async () => {
    window.localStorage.setItem(roomMusicKey("u1", "r1"), JSON.stringify({ enabled: true, volume: 0.4 }));
    const useRoomMusic = await loadHook();
    const { result } = renderHook(() => useRoomMusic("u1", "r1", "stardust"));
    await act(async () => { await flush(); });
    expect(result.current.saved).toEqual({ enabled: true, volume: 0.4 });
    expect(result.current.audible).toBe(true);
    expect(result.current.status).toBe("playing");
  });

  it("stays silent when music was saved off, and attaches no gesture listener", async () => {
    window.localStorage.setItem(homeMusicKey("u1"), JSON.stringify({ enabled: false, volume: 0.4 }));
    const add = vi.spyOn(window, "addEventListener");
    const useRoomMusic = await loadHook();
    const { result } = renderHook(() => useRoomMusic("u1", null, "stardust"));
    await act(async () => { await flush(); });
    expect(result.current.audible).toBe(false);
    expect(result.current.status).toBe("idle");
    expect(add.mock.calls.some((c) => c[0] === "pointerdown" || c[0] === "keydown")).toBe(false);
  });

  it("keeps a saved on visible and starts on the first pointerdown when autoplay is blocked", async () => {
    window.localStorage.setItem(roomMusicKey("u1", "r1"), JSON.stringify({ enabled: true, volume: 0.5 }));
    class Blocked extends FakeAudioContext {
      override state = "suspended";
      override resume = vi.fn(async () => undefined);
    }
    vi.stubGlobal("AudioContext", Blocked);
    const play = vi.fn(async (): Promise<void> => {
      throw new DOMException("play blocked", "NotAllowedError");
    });
    vi.stubGlobal("Audio", class {
      loop = false;
      preload = "";
      volume = 0;
      play = play;
      pause = vi.fn();
      removeAttribute = vi.fn();
    });
    const useRoomMusic = await loadHook();
    const { result } = renderHook(() => useRoomMusic("u1", "r1", "sakura"));
    await act(async () => { await flush(); });
    expect(result.current.audible).toBe(true);
    expect(result.current.status).not.toBe("error");

    class Open extends FakeAudioContext {}
    vi.stubGlobal("AudioContext", Open);
    play.mockImplementation(async () => undefined);
    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
      await flush();
    });
    expect(result.current.audible).toBe(true);
  });

  it("cancels the pending resume when music is turned off before the first gesture", async () => {
    window.localStorage.setItem(roomMusicKey("u1", "r1"), JSON.stringify({ enabled: true, volume: 0.5 }));
    class Blocked extends FakeAudioContext {
      override state = "suspended";
      override resume = vi.fn(async () => undefined);
    }
    vi.stubGlobal("AudioContext", Blocked);
    vi.stubGlobal("Audio", class {
      loop = false;
      preload = "";
      volume = 0;
      play = vi.fn(async () => { throw new DOMException("play blocked", "NotAllowedError"); });
      pause = vi.fn();
      removeAttribute = vi.fn();
    });
    const useRoomMusic = await loadHook();
    const { result } = renderHook(() => useRoomMusic("u1", "r1", "aurora"));
    await act(async () => { await flush(); });
    expect(result.current.audible).toBe(true);
    act(() => { result.current.toggle(); });
    expect(result.current.saved.enabled).toBe(false);
    expect(result.current.audible).toBe(false);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
      await flush();
    });
    expect(result.current.audible).toBe(false);
    expect(result.current.status).toBe("idle");
  });
});
