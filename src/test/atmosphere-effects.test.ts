import { createElement } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomAtmosphere } from "@/components/agentroom/RoomAtmosphere";
import type { AtmosphereId } from "@/lib/room-atmospheres";

type FakeAnimation = {
  el: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  paused: boolean;
  cancelled: boolean;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
  pause(): void;
  play(): void;
  cancel(): void;
};

let animations: FakeAnimation[] = [];
let hidden = false;
let box = { width: 1280, height: 720 };
const proto = Element.prototype as unknown as Record<string, unknown>;
const original = { animate: proto["animate"], getAnimations: proto["getAnimations"] };

beforeEach(() => {
  animations = [];
  hidden = false;
  box = { width: 1280, height: 720 };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ ...box, x: 0, y: 0, top: 0, left: 0, right: box.width, bottom: box.height, toJSON: () => ({}) }));
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  proto["animate"] = function (this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const animation: FakeAnimation = {
      el: this,
      frames,
      options,
      paused: false,
      cancelled: false,
      onfinish: null,
      oncancel: null,
      pause() {
        this.paused = true;
      },
      play() {
        this.paused = false;
      },
      cancel() {
        this.cancelled = true;
        this.oncancel?.();
      },
    };
    animations.push(animation);
    return animation;
  };
  proto["getAnimations"] = function (this: Element) {
    return animations.filter((a) => !a.cancelled && this.contains(a.el));
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  proto["animate"] = original.animate;
  proto["getAnimations"] = original.getAnimations;
});

const view = (theme: AtmosphereId, motion = true) => render(createElement(RoomAtmosphere, { theme, dim: 0.4, motion }));
const fx = (name: string) => document.querySelectorAll(`[data-atmosphere-fx] [data-fx="${name}"]`);
const live = () => animations.filter((a) => a.el.isConnected && !a.cancelled);
const setHidden = (value: boolean) => {
  hidden = value;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

describe("atmosphere layers", () => {
  it("renders the effects after the dim veil, with a bare image underneath", () => {
    const { container } = view("stardust");
    const root = container.querySelector('[data-atmosphere="stardust"]');
    const layers = Array.from(root?.children ?? []);
    expect(layers).toHaveLength(3);
    const [art, dim, effects] = layers as [HTMLElement, HTMLElement, HTMLElement];
    expect(art.hasAttribute("data-atmosphere-art")).toBe(true);
    expect(art.style.backgroundImage).toContain("/atmospheres/stardust.webp");
    expect(art.children).toHaveLength(0);
    expect(dim.style.opacity).toBe("0.4");
    expect(effects.hasAttribute("data-atmosphere-fx")).toBe(true);
    expect(effects.className).toBe("absolute overflow-hidden");
    expect(effects.style.backgroundImage).toBe("");
    expect(effects.style.width).toBe(art.style.width);
    expect(effects.style.left).toBe(art.style.left);
    expect(effects.children.length).toBeGreaterThan(0);
    expect(root?.className).toContain("pointer-events-none");
    expect(root?.className).toContain("-z-10");
  });

  it("renders nothing for Classic", () => {
    const { container } = view("classic");
    expect(container.firstChild).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("atmosphere effects", () => {
  it("fills Stardust with the four Amber Sea layers on desktop and phones", () => {
    view("stardust");
    const rings = Array.from(fx("amber-ring")) as HTMLElement[];
    const flies = Array.from(fx("amber-firefly")) as HTMLElement[];
    const shimmer = Array.from(fx("amber-shimmer")) as HTMLElement[];
    expect(rings).toHaveLength(44);
    expect(flies).toHaveLength(42);
    expect(shimmer).toHaveLength(40);
    expect(fx("amber-rim")).toHaveLength(1);
    expect(fx("twinkle")).toHaveLength(0);
    expect(fx("diffraction-star")).toHaveLength(0);
    expect(fx("milkyway-breath")).toHaveLength(0);
    expect(fx("shooting-star")).toHaveLength(0);
    for (const ring of rings) {
      expect(ring.style.width).toBe("1.6px");
      expect(ring.style.height).toBe("1.6px");
      expect(Number.parseFloat(ring.style.left)).toBeGreaterThanOrEqual(55);
      expect(Number.parseFloat(ring.style.left)).toBeLessThanOrEqual(100);
      const animation = animations.find((a) => a.el === ring)!;
      expect(animation.frames).toHaveLength(9);
      expect(Number(animation.options.duration)).toBeGreaterThanOrEqual(4000);
      expect(Number(animation.options.duration)).toBeLessThanOrEqual(11000);
      expect(animation.options.iterations).toBe(Infinity);
    }
    const leftSide = flies.filter((fly) => Number.parseFloat(fly.style.left) <= 33);
    const rightSide = flies.filter((fly) => Number.parseFloat(fly.style.left) >= 74);
    expect(leftSide.length + rightSide.length).toBe(42);
    expect(leftSide.length).toBeGreaterThan(0);
    expect(rightSide.length).toBeGreaterThan(0);
    for (const fly of flies) {
      expect(Number.parseFloat(fly.style.top)).toBeGreaterThanOrEqual(80);
      expect(Number.parseFloat(fly.style.top)).toBeLessThanOrEqual(104);
      const animation = animations.find((a) => a.el === fly)!;
      expect(Number(animation.options.duration)).toBeGreaterThanOrEqual(10000);
      expect(Number(animation.options.duration)).toBeLessThanOrEqual(26000);
    }
    for (const streak of shimmer) {
      expect(streak.style.height).toBe("1.4px");
      expect(Number.parseFloat(streak.style.left)).toBeGreaterThanOrEqual(79.8 - 0.01);
      expect(Number.parseFloat(streak.style.left)).toBeLessThanOrEqual(87.8 + 0.01);
      expect(Number.parseFloat(streak.style.top)).toBeGreaterThanOrEqual(85.5);
      expect(Number.parseFloat(streak.style.top)).toBeLessThanOrEqual(99.5);
      const animation = animations.find((a) => a.el === streak)!;
      expect(Number(animation.options.duration)).toBeGreaterThanOrEqual(1700);
      expect(Number(animation.options.duration)).toBeLessThanOrEqual(5200);
    }
    cleanup();
    box = { width: 390, height: 700 };
    view("stardust");
    expect(fx("amber-ring")).toHaveLength(44);
    expect(fx("amber-firefly")).toHaveLength(42);
    expect(fx("amber-shimmer")).toHaveLength(40);
    expect(fx("amber-rim")).toHaveLength(1);
  });

  it("places one warm planet rim glow and maps Amber Sea onto the phone crop", () => {
    for (const mobile of [false, true]) {
      box = mobile ? { width: 390, height: 700 } : { width: 1280, height: 720 };
      view("stardust");
      const rim = fx("amber-rim")[0] as HTMLElement;
      expect(rim.style.top).toBe("1%");
      expect(rim.style.height).toBe("24%");
      expect(rim.style.mixBlendMode).toBe("screen");
      if (mobile) {
        expect(Number.parseFloat(rim.style.left)).toBeCloseTo(52.59, 1);
        expect(Number.parseFloat(rim.style.width)).toBeCloseTo(41.09, 1);
      } else {
        expect(rim.style.left).toBe("85%");
        expect(rim.style.width).toBe("13%");
      }
      const animation = animations.find((a) => a.el === rim)!;
      expect(animation.options.duration).toBe(11000);
      expect(animation.options.iterations).toBe(Infinity);
      const art = document.querySelector("[data-atmosphere-art]") as HTMLElement;
      expect(art.style.backgroundImage).toContain(mobile ? "/atmospheres/mobile/stardust.webp" : "/atmospheres/stardust.webp");
      cleanup();
    }
  });

  it("runs Amber Sea as timer-free infinite loops with pause and cleanup intact", () => {
    const mounted = view("stardust");
    const counts = () => [fx("amber-ring").length, fx("amber-firefly").length, fx("amber-shimmer").length, fx("amber-rim").length];
    expect(counts()).toEqual([44, 42, 40, 1]);
    expect(live()).toHaveLength(127);
    expect(live().every((a) => a.options.iterations === Infinity)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(120000); });
    expect(counts()).toEqual([44, 42, 40, 1]);
    expect(vi.getTimerCount()).toBe(0);
    mounted.rerender(createElement(RoomAtmosphere, { theme: "stardust", dim: 0.4, motion: false }));
    expect(live().every((a) => a.paused)).toBe(true);
    mounted.rerender(createElement(RoomAtmosphere, { theme: "stardust", dim: 0.4, motion: true }));
    expect(live().every((a) => !a.paused)).toBe(true);
    setHidden(true);
    expect(live().every((a) => a.paused)).toBe(true);
    setHidden(false);
    expect(live().every((a) => !a.paused)).toBe(true);
    const layer = document.querySelector("[data-atmosphere-fx]");
    mounted.unmount();
    expect(layer?.children).toHaveLength(0);
    expect(document.querySelectorAll("[data-fx]")).toHaveLength(0);
    expect(animations.every((a) => a.cancelled)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pauses Stardust's Amber Sea loops under reduced motion without timers", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    try {
      view("stardust");
      expect(fx("amber-ring")).toHaveLength(44);
      expect(fx("amber-firefly")).toHaveLength(42);
      expect(fx("amber-shimmer")).toHaveLength(40);
      expect(fx("amber-rim")).toHaveLength(1);
      expect(live().every((a) => a.paused)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("layers three aurora ribbons with wisps", () => {
    view("aurora");
    expect(fx("aurora-ribbon")).toHaveLength(3);
    expect(fx("aurora-wisp").length).toBeGreaterThan(0);
    for (const ribbon of Array.from(fx("aurora-ribbon")) as HTMLElement[]) expect(ribbon.style.mixBlendMode).toBe("screen");
  });

  it("gives Moonlight clouds, fireflies and water shimmer", () => {
    view("moonlight");
    expect(fx("cloud").length).toBeGreaterThanOrEqual(3);
    expect(fx("cloud").length).toBeLessThanOrEqual(4);
    expect(fx("firefly").length).toBeGreaterThanOrEqual(14);
    expect(fx("firefly").length).toBeLessThanOrEqual(22);
    const shimmer = Array.from(fx("water-shimmer")) as HTMLElement[];
    expect(shimmer.length).toBeGreaterThan(0);
    for (const wave of shimmer) {
      expect(wave.style.height).toBe("2px");
      expect(Number.parseFloat(wave.style.top)).toBeGreaterThanOrEqual(56);
      expect(Number.parseFloat(wave.style.top)).toBeLessThanOrEqual(95);
    }
  });

  it("gives Fireplace a flickering hearth and rising embers", () => {
    view("fireplace");
    const hearth = Array.from(fx("hearth-glow")) as HTMLElement[];
    expect(hearth).toHaveLength(2);
    expect(hearth[0]?.style.left).toBe("86.7%");
    expect(hearth[0]?.style.top).toBe("58%");
    expect(fx("ember").length).toBeGreaterThanOrEqual(18);
    expect(fx("ember").length).toBeLessThanOrEqual(28);
  });

  it("gives Cyberpunk neon glows, motes and scheduled light streaks", () => {
    view("cyberpunk");
    expect(fx("neon")).toHaveLength(2);
    expect(fx("neon-mote").length).toBeGreaterThan(0);
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(fx("neon-streak")).toHaveLength(1);
  });

  it("keeps Tokyo Rain and Sakura as they were", () => {
    view("tokyo-rain");
    const rain = Array.from(fx("rain")) as HTMLElement[];
    expect(rain).toHaveLength(36);
    expect(rain[0]?.style.width).toBe("1px");
    expect(rain[0]?.style.height).toBe("3%");
    expect(animations[0]?.frames).toEqual([
      { opacity: 0.45, transform: "translate(0, -5vh) rotate(5deg)" },
      { opacity: 0.45, transform: "translate(-7vh, 110vh) rotate(5deg)" },
    ]);
    expect(vi.getTimerCount()).toBe(0);
    cleanup();
    animations = [];
    view("sakura");
    const petals = Array.from(fx("petal")) as HTMLElement[];
    expect(petals).toHaveLength(12);
    expect(petals[0]?.style.width).toBe("9px");
    expect(petals[0]?.style.height).toBe("5px");
    expect(animations[0]?.frames).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("atmosphere pause and cleanup", () => {
  it("spawns nothing and holds no timer while animations are off, then reschedules", () => {
    const mounted = view("cyberpunk", false);
    expect(vi.getTimerCount()).toBe(0);
    expect(live().every((a) => a.paused)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(fx("neon-streak")).toHaveLength(0);
    mounted.rerender(createElement(RoomAtmosphere, { theme: "cyberpunk", dim: 0.4, motion: true }));
    expect(vi.getTimerCount()).toBe(1);
    expect(live().every((a) => !a.paused)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(fx("neon-streak")).toHaveLength(1);
  });

  it("stops scheduling while the tab is hidden and resumes when it shows again", () => {
    view("cyberpunk");
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(fx("neon-streak")).toHaveLength(1);
    setHidden(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(live().every((a) => a.paused)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(30000);
    });
    // The star in flight is paused, not removed, and no new one appears.
    expect(fx("neon-streak")).toHaveLength(1);
    setHidden(false);
    expect(vi.getTimerCount()).toBe(1);
    expect(live().every((a) => !a.paused)).toBe(true);
  });

  it("does not spawn under reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    view("cyberpunk");
    expect(vi.getTimerCount()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(30000);
    });
    expect(fx("neon-streak")).toHaveLength(0);
    expect(live().every((a) => a.paused)).toBe(true);
    vi.unstubAllGlobals();
  });

  it("leaves no node, animation or timer behind on unmount", () => {
    const mounted = view("cyberpunk");
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(fx("neon-streak")).toHaveLength(1);
    const layer = document.querySelector("[data-atmosphere-fx]");
    mounted.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(layer?.children).toHaveLength(0);
    expect(document.querySelectorAll("[data-fx]")).toHaveLength(0);
    expect(animations.every((a) => a.cancelled)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(30000);
    });
    expect(document.querySelectorAll("[data-fx]")).toHaveLength(0);
  });

  it("clears the old theme's effects and timers when the theme changes", () => {
    const mounted = view("cyberpunk");
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    mounted.rerender(createElement(RoomAtmosphere, { theme: "sakura", dim: 0.4, motion: true }));
    expect(document.querySelectorAll('[data-fx^="neon"]')).toHaveLength(0);
    expect(fx("petal")).toHaveLength(12);
    expect(vi.getTimerCount()).toBe(0);
  });
});
