import { useEffect, useRef, useState } from "react";
import { ATMOSPHERE_MOBILE_RATIO, atmosphereDesktopUrl, atmosphereMobileUrl, clampAtmosphereDim, type AtmosphereId } from "@/lib/room-atmospheres";
import { cn } from "@/lib/utils";

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(items: readonly [T, ...T[]]): T => items[Math.floor(Math.random() * items.length)] ?? items[0];

const BREATHE: Keyframe[] = [{ opacity: 0.12 }, { opacity: 0.34 }, { opacity: 0.12 }];

function glow(layer: HTMLElement, color: string, x: number, y: number, width: number, seconds: number, frames: Keyframe[] = BREATHE, fx?: string, easing = "ease-in-out") {
  const el = document.createElement("div");
  if (fx) el.dataset["fx"] = fx;
  Object.assign(el.style, {
    position: "absolute",
    left: `${x}%`,
    top: `${y}%`,
    width: `${width}%`,
    aspectRatio: "1",
    transform: "translate(-50%, -50%)",
    borderRadius: "50%",
    background: `radial-gradient(circle, ${color} 0%, transparent 68%)`,
    mixBlendMode: "screen",
    opacity: "0.22",
  });
  layer.appendChild(el);
  el.animate?.(frames, { duration: seconds * 1000, iterations: Infinity, easing });
}

function particle(layer: HTMLElement, style: Partial<CSSStyleDeclaration>, frames: Keyframe[], seconds: number, easing = "linear", fx?: string) {
  const el = document.createElement("div");
  if (fx) el.dataset["fx"] = fx;
  Object.assign(el.style, { position: "absolute", opacity: "0" }, style);
  layer.appendChild(el);
  // A negative delay starts each one mid-flight, so the scene is not empty at first.
  el.animate?.(frames, { duration: seconds * 1000, iterations: Infinity, easing, delay: -Math.random() * seconds * 1000 });
}

type Streak = { fx: string; left: number; top: number; width: number; height: number; angle: number; distance: number; seconds: number; color: string; glow: string };

/** A one-off glowing trail that glides along its own angle, fades out and then removes itself. */
function streak(layer: HTMLElement, s: Streak) {
  const el = document.createElement("div");
  el.dataset["fx"] = s.fx;
  Object.assign(el.style, {
    position: "absolute",
    left: `${s.left}%`,
    top: `${s.top}%`,
    width: `${s.width}%`,
    height: `${s.height}px`,
    borderRadius: `${s.height}px`,
    background: `linear-gradient(90deg, transparent, ${s.color})`,
    opacity: "0",
  });
  const head = document.createElement("div");
  Object.assign(head.style, {
    position: "absolute",
    right: "0",
    top: "50%",
    width: `${s.height + 1}px`,
    height: `${s.height + 1}px`,
    transform: "translate(50%, -50%)",
    borderRadius: "50%",
    background: s.color,
    boxShadow: `0 0 8px 2px ${s.glow}`,
  });
  el.appendChild(head);
  if (typeof el.animate !== "function") return;
  layer.appendChild(el);
  const radians = (s.angle * Math.PI) / 180;
  const dx = Math.cos(radians) * s.distance;
  const dy = Math.sin(radians) * s.distance;
  const animation = el.animate(
    [
      { opacity: 0, transform: `translate(0, 0) rotate(${s.angle}deg)` },
      { opacity: 1, offset: 0.15 },
      { opacity: 1, offset: 0.6 },
      { opacity: 0, transform: `translate(${dx.toFixed(2)}vmax, ${dy.toFixed(2)}vmax) rotate(${s.angle}deg)` },
    ],
    { duration: s.seconds * 1000, easing: "ease-out" },
  );
  const remove = () => el.remove();
  animation.onfinish = remove;
  animation.oncancel = remove;
}

type Scheduler = { setPaused(paused: boolean): void; dispose(): void };
type Range = readonly [number, number];

/** Calls `spawn` at random intervals while running. Paused or disposed, it holds no timer at all. */
function schedule(spawn: () => void, first: Range, every: Range): Scheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let paused = true;
  let disposed = false;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const arm = (range: Range) => {
    timer = setTimeout(() => {
      timer = null;
      if (paused || disposed) return;
      spawn();
      arm(every);
    }, rand(range[0], range[1]) * 1000);
  };
  return {
    setPaused(next) {
      if (disposed || next === paused) return;
      paused = next;
      clear();
      if (!paused) arm(first);
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}

const HEARTH_FLICKER: Keyframe[] = [
  { opacity: 0.3 },
  { opacity: 0.52, offset: 0.12 },
  { opacity: 0.26, offset: 0.24 },
  { opacity: 0.58, offset: 0.4 },
  { opacity: 0.36, offset: 0.52 },
  { opacity: 0.5, offset: 0.66 },
  { opacity: 0.22, offset: 0.78 },
  { opacity: 0.54, offset: 0.9 },
  { opacity: 0.3 },
];

// A steady neon glow with two brief micro-dips per cycle, like a sign that almost flickers out.
const NEON_FLICKER: Keyframe[] = [
  { opacity: 0.5 },
  { opacity: 0.54, offset: 0.38 },
  { opacity: 0.3, offset: 0.4 },
  { opacity: 0.52, offset: 0.42 },
  { opacity: 0.58, offset: 0.7 },
  { opacity: 0.34, offset: 0.715 },
  { opacity: 0.56, offset: 0.73 },
  { opacity: 0.5 },
];

/**
 * Fills the effects layer with the theme's glows and particles. Positions are percentages of
 * the art. Returns the schedulers of its random one-off effects (shooting stars, light streaks).
 */
function populate(layer: HTMLElement, theme: AtmosphereId, mobile: boolean): Scheduler[] {
  const count = mobile ? 18 : 36;
  switch (theme) {
    case "fireplace": {
      const hearth = mobile ? 58 : 86.7;
      glow(layer, "#ff8c24", hearth, 58, mobile ? 84 : 30, 2.4, HEARTH_FLICKER, "hearth-glow", "linear");
      glow(layer, "#ffd666", hearth + 0.4, 57, mobile ? 46 : 16, 1.31, HEARTH_FLICKER, "hearth-glow", "linear");
      for (let i = 0; i < (mobile ? 18 : 24); i++) {
        const size = rand(2, 4);
        const color = pick(["#ffb347", "#ff8c24", "#ffd666"]);
        const rise = rand(16, 34);
        particle(
          layer,
          {
            left: `${hearth + rand(-1, 1) * (mobile ? 16 : 5.5)}%`,
            top: `${rand(55, 63)}%`,
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: "50%",
            background: color,
            boxShadow: `0 0 ${Math.round(size * 2)}px ${color}`,
          },
          [
            { opacity: 0, transform: "translate(0, 0) scale(1)" },
            { opacity: 0.95, offset: 0.12 },
            { opacity: 0.7, offset: 0.6, transform: `translate(${rand(-2.5, 2.5).toFixed(2)}vmin, -${(rise * 0.6).toFixed(2)}vh) scale(0.85)` },
            { opacity: 0, transform: `translate(${rand(-4, 4).toFixed(2)}vmin, -${rise.toFixed(2)}vh) scale(0.4)` },
          ],
          rand(3, 7),
          "ease-out",
          "ember",
        );
      }
      return [];
    }
    case "aurora": {
      const center = mobile ? 52 : 74;
      const ribbons = [
        { color: "#5bffd8", x: center, y: 20, w: 96, h: 24, tilt: -8, seconds: 9 },
        { color: "#38e89e", x: center + 7, y: 29, w: 76, h: 19, tilt: 6, seconds: 12 },
        { color: "#9d7bff", x: center - 9, y: 36, w: 84, h: 17, tilt: -4, seconds: 14 },
      ];
      for (const r of ribbons) {
        particle(
          layer,
          {
            left: `${r.x - r.w / 2}%`,
            top: `${r.y - r.h / 2}%`,
            width: `${r.w}%`,
            height: `${r.h}%`,
            borderRadius: "50%",
            background: `radial-gradient(ellipse at center, ${r.color} 0%, transparent 70%)`,
            filter: "blur(16px)",
            mixBlendMode: "screen",
          },
          [
            { opacity: 0.18, transform: `translate(-5%, 3%) rotate(${r.tilt}deg) skewX(-10deg) scaleY(0.85)` },
            { opacity: 0.52, transform: `translate(4%, -5%) rotate(${r.tilt + 3}deg) skewX(9deg) scaleY(1.3)` },
            { opacity: 0.18, transform: `translate(-5%, 3%) rotate(${r.tilt}deg) skewX(-10deg) scaleY(0.85)` },
          ],
          r.seconds,
          "ease-in-out",
          "aurora-ribbon",
        );
      }
      for (let i = 0; i < (mobile ? 6 : 10); i++) {
        particle(
          layer,
          {
            // Kept inside the curtains, so no wisp ever stands alone in the dark sky.
            left: `${center + rand(-20, 22)}%`,
            top: `${rand(6, 26)}%`,
            width: `${rand(1.2, 3)}%`,
            height: `${rand(14, 26)}%`,
            borderRadius: "50%",
            background: `linear-gradient(180deg, transparent, ${pick(["rgba(150, 255, 225, 0.6)", "rgba(120, 245, 180, 0.55)", "rgba(190, 165, 255, 0.5)"])}, transparent)`,
            filter: "blur(6px)",
            mixBlendMode: "screen",
          },
          [
            { opacity: 0, transform: "translateX(-20%) scaleY(0.8)" },
            { opacity: 0.5, transform: "translateX(20%) scaleY(1.15)" },
            { opacity: 0, transform: "translateX(60%) scaleY(0.8)" },
          ],
          rand(3.5, 8),
          "ease-in-out",
          "aurora-wisp",
        );
      }
      return [];
    }
    case "cyberpunk": {
      glow(layer, "#ff4ff8", mobile ? 65 : 87, 30, 33, 7, NEON_FLICKER, "neon", "linear");
      glow(layer, "#4fe8ff", mobile ? 30 : 76, 50, 23, 10, NEON_FLICKER, "neon", "linear");
      for (let i = 0; i < (mobile ? 10 : 16); i++) {
        const size = rand(2, 3.5);
        const color = pick(["#ff4ff8", "#4fe8ff"]);
        particle(
          layer,
          {
            left: `${rand(2, 98)}%`,
            top: `${rand(18, 88)}%`,
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: "50%",
            background: color,
            boxShadow: `0 0 ${Math.round(size * 2.5)}px ${color}`,
          },
          [
            { opacity: 0, transform: "translate(0, 0)" },
            { opacity: 0.8, offset: 0.3, transform: `translate(${rand(-2, 2).toFixed(2)}vmax, -${rand(1, 3).toFixed(2)}vmax)` },
            { opacity: 0.3, offset: 0.65 },
            { opacity: 0, transform: `translate(${rand(-4, 4).toFixed(2)}vmax, -${rand(4, 8).toFixed(2)}vmax)` },
          ],
          rand(8, 16),
          "ease-in-out",
          "neon-mote",
        );
      }
      const spawn = () => {
        const leftward = Math.random() < 0.5;
        const magenta = Math.random() < 0.5;
        streak(layer, {
          fx: "neon-streak",
          left: leftward ? rand(55, 90) : rand(0, 35),
          top: rand(28, 72),
          width: rand(10, 22),
          height: 2,
          angle: (leftward ? 180 : 0) + rand(-12, 12),
          distance: rand(34, 60),
          seconds: rand(1.2, 2.4),
          color: magenta ? "rgba(255, 110, 250, 0.9)" : "rgba(110, 235, 255, 0.9)",
          glow: magenta ? "rgba(255, 79, 248, 0.8)" : "rgba(79, 232, 255, 0.8)",
        });
      };
      return [schedule(spawn, [1, 2.5], [4, 9])];
    }
    case "stardust": {
      // Astra's "Amber Sea" scene: four GPU-animated layers placed on the 16:9 artwork.
      // The phone art is the right-hand portrait crop of the same picture (source x 1143..1672 of
      // 1672), so desktop x percentages are mapped onto that crop on mobile.
      const CROP_X = 1143;
      const CROP_W = 529;
      const SOURCE_W = 1672;
      const mx = (x: number) => (mobile ? (((x / 100) * SOURCE_W - CROP_X) / CROP_W) * 100 : x);
      const mw = (w: number) => (mobile ? (w * SOURCE_W) / CROP_W : w);
      const layerW = layer.clientWidth || layer.offsetWidth || 0;
      const layerH = layer.clientHeight || layer.offsetHeight || 0;
      const detail = (style: Partial<CSSStyleDeclaration>, fx: string) => {
        const el = document.createElement("div");
        el.dataset["fx"] = fx;
        Object.assign(el.style, { position: "absolute", pointerEvents: "none" }, style);
        layer.appendChild(el);
        return el;
      };
      const loop = (el: HTMLElement, frames: Keyframe[] | PropertyIndexedKeyframes, seconds: number) => {
        el.animate?.(frames, { duration: seconds * 1000, iterations: Infinity, delay: -Math.random() * seconds * 1000 });
      };
      const spark: Partial<CSSStyleDeclaration> = {
        borderRadius: "50%",
        background: "#fff6ce",
        boxShadow: "0 0 4px 1px #ffaf54, 0 0 11px 2px #fa662680",
      };
      // 44 golden particles gliding along the planet's rings.
      for (let j = 0; j < 44; j++) {
        const t = Math.random();
        const offset = Math.random() * 2 - 1;
        const ring = (k: number): [number, number] => [55 + 45 * k, 36 - 2 * k - 18 * k * k + offset];
        const [x, y] = ring(t);
        const el = detail({ ...spark, left: `${mx(x)}%`, top: `${y}%`, width: "1.6px", height: "1.6px" }, "amber-ring");
        const frames = Array.from({ length: 9 }, (_, i) => {
          const [a, b] = ring(t + i * 0.012);
          const dx = ((mx(a) - mx(x)) * layerW) / 100;
          const dy = ((b - y) * layerH) / 100;
          return { transform: `translate(${dx}px, ${dy}px)`, opacity: Math.sin((Math.PI * i) / 8) * 0.9 };
        });
        loop(el, frames, 4 + Math.random() * 7);
      }
      // 42 warm fireflies rising from the bottom-left and bottom-right corners.
      for (let j = 0; j < 42; j++) {
        const z = Math.random();
        const r = 1 + z * 2.2;
        const x = j % 3 ? Math.random() * 33 : 74 + Math.random() * 26;
        const el = detail(
          { ...spark, left: `${mx(x)}%`, top: `${80 + Math.random() * 24}%`, width: `${r}px`, height: `${r}px` },
          "amber-firefly",
        );
        loop(
          el,
          {
            opacity: [0, 0.2 + z * 0.55, 0.16, 0.65, 0],
            transform: ["translate(0, 0)", "translate(18px, -42px)", "translate(-4px, -85px)", "translate(38px, -145px)"],
          },
          10 + Math.random() * 16,
        );
      }
      // 40 golden shimmer streaks on the amber reflection in the water.
      for (let j = 0; j < 40; j++) {
        const el = detail(
          {
            left: `${mx(83.8 + (Math.random() - 0.5) * 8)}%`,
            top: `${85.5 + Math.random() * 14}%`,
            height: "1.4px",
            width: `${mw(Math.random() * 3 + 0.6)}%`,
            background: "linear-gradient(90deg, transparent, #fff8bd, transparent)",
            filter: "drop-shadow(0 0 3px #ff984b)",
          },
          "amber-shimmer",
        );
        loop(
          el,
          {
            transform: ["translateX(-80%) scaleX(0.1)", "translateX(-50%) scaleX(1.3)", "translateX(-20%) scaleX(0.25)"],
            opacity: [0, 0.92, 0],
          },
          1.7 + Math.random() * 3.5,
        );
      }
      // Subtle warm rim glow on the planet.
      const rim = detail(
        {
          left: `${mx(85)}%`,
          top: "1%",
          width: `${mw(13)}%`,
          height: "24%",
          background: "radial-gradient(ellipse, #ff904e, transparent 68%)",
          mixBlendMode: "screen",
        },
        "amber-rim",
      );
      loop(rim, { opacity: [0.09, 0.36, 0.09], transform: ["scale(0.72)", "scale(1.12)", "scale(0.72)"] }, 11);
      return [];
    }
    case "tokyo-rain":
      for (let i = 0; i < count; i++) {
        particle(
          layer,
          { left: `${rand(0, 108)}%`, top: "0", width: "1px", height: "3%", background: "linear-gradient(transparent, #c3dfff)" },
          [
            { opacity: 0.45, transform: "translate(0, -5vh) rotate(5deg)" },
            { opacity: 0.45, transform: "translate(-7vh, 110vh) rotate(5deg)" },
          ],
          rand(1.7, 3.7),
          "linear",
          "rain",
        );
      }
      return [];
    case "sakura":
      for (let i = 0; i < Math.min(12, count); i++) {
        const drift = rand(-14, -4);
        particle(
          layer,
          { left: `${rand(5, 105)}%`, top: "0", width: "9px", height: "5px", borderRadius: "80% 10%", background: "#ffbed8" },
          [
            { opacity: 0, transform: "translate(0, -4vh) rotate(0deg)" },
            { opacity: 0.85, offset: 0.1 },
            { opacity: 0.85, offset: 0.85 },
            { opacity: 0, transform: `translate(${drift}vw, 108vh) rotate(${rand(240, 540)}deg)` },
          ],
          rand(12, 25),
          "linear",
          "petal",
        );
      }
      return [];
    case "moonlight": {
      const moon = mobile ? 60 : 79;
      for (let i = 0; i < (mobile ? 3 : 4); i++) {
        const width = rand(34, 56);
        // The cloud starts just off the left edge and travels its own width past the right one.
        const travel = ((100 + width) / width) * 100;
        const leftward = i % 2 === 1;
        particle(
          layer,
          {
            left: `-${width}%`,
            top: `${rand(4, 26)}%`,
            width: `${width}%`,
            height: `${rand(7, 11)}%`,
            borderRadius: "50%",
            background: `radial-gradient(ellipse at center, rgba(195, 220, 245, ${rand(0.14, 0.24).toFixed(2)}) 0%, transparent 70%)`,
            filter: "blur(10px)",
          },
          [
            { opacity: 0, transform: `translateX(${leftward ? travel : 0}%)` },
            { opacity: 1, offset: 0.15 },
            { opacity: 1, offset: 0.85 },
            { opacity: 0, transform: `translateX(${leftward ? 0 : travel}%)` },
          ],
          rand(28, 55),
          "linear",
          "cloud",
        );
      }
      for (let i = 0; i < (mobile ? 14 : 20); i++) {
        const size = rand(3, 5);
        const color = pick(["#e8f6b0", "#fff2b2"]);
        const hop = () => `translate(${rand(-5, 5).toFixed(2)}vmax, ${rand(-4, 4).toFixed(2)}vmax)`;
        particle(
          layer,
          {
            left: `${rand(4, 96)}%`,
            top: `${rand(38, 92)}%`,
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: "50%",
            background: color,
            boxShadow: `0 0 ${Math.round(size * 2)}px ${Math.round(size / 2)}px ${color}`,
          },
          [
            { opacity: 0, transform: "translate(0, 0)" },
            { opacity: 0.9, offset: 0.2, transform: hop() },
            { opacity: 0.2, offset: 0.45, transform: hop() },
            { opacity: 0.85, offset: 0.7, transform: hop() },
            { opacity: 0, transform: hop() },
          ],
          rand(7, 14),
          "ease-in-out",
          "firefly",
        );
      }
      for (let i = 0; i < (mobile ? 16 : 26); i++) {
        const width = rand(2.5, 6);
        const x = moon + (Math.random() * 100 - 50) * (mobile ? 0.48 : 0.2);
        particle(
          layer,
          {
            left: `${x - width / 2}%`,
            top: `${56 + Math.random() * 39}%`,
            width: `${width}%`,
            height: "2px",
            borderRadius: "2px",
            background: "linear-gradient(90deg, transparent, #d0eeff, transparent)",
            boxShadow: "0 0 6px rgba(190, 225, 255, 0.45)",
          },
          [
            { opacity: 0, transform: "translateX(-30%)" },
            { opacity: 0.75, transform: "translateX(0)" },
            { opacity: 0, transform: "translateX(30%)" },
          ],
          rand(2.5, 6),
          "ease-in-out",
          "water-shimmer",
        );
      }
      return [];
    }
    case "classic":
      return [];
  }
}

/**
 * The illustrated backdrop behind a room's messages or Home. Purely decorative: it takes no
 * pointer events and renders nothing for the Classic theme (and nothing theme-specific on the server).
 */
export function RoomAtmosphere({ theme, dim, motion, className }: { theme: AtmosphereId; dim: number; motion: boolean; className?: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const classic = theme === "classic";

  useEffect(() => {
    const box = boxRef.current;
    if (classic || !box) return;
    const measure = () => {
      const { width, height } = box.getBoundingClientRect();
      setSize((prev) => (prev && prev.w === width && prev.h === height ? prev : { w: width, h: height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [classic]);

  const ready = size !== null && size.w > 0 && size.h > 0;
  const mobile = ready && size.w / size.h < ATMOSPHERE_MOBILE_RATIO;

  // Motion is paused, never removed, so switching it back on continues where it stopped.
  const motionRef = useRef(motion);
  motionRef.current = motion;
  const syncRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const layer = fxRef.current;
    if (classic || !ready || !layer) return;
    const schedulers = populate(layer, theme, mobile);
    const reduced = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    const animationsOf = () => (typeof layer.getAnimations === "function" ? layer.getAnimations({ subtree: true }) : []);
    const sync = () => {
      const paused = document.hidden || Boolean(reduced?.matches) || !motionRef.current;
      for (const animation of animationsOf()) {
        if (paused) animation.pause();
        else animation.play();
      }
      // Paused, nothing new is spawned and no timer is left waiting; resuming schedules again.
      for (const scheduler of schedulers) scheduler.setPaused(paused);
    };
    syncRef.current = sync;
    sync();
    document.addEventListener("visibilitychange", sync);
    reduced?.addEventListener?.("change", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      reduced?.removeEventListener?.("change", sync);
      syncRef.current = () => undefined;
      for (const scheduler of schedulers) scheduler.dispose();
      for (const animation of animationsOf()) animation.cancel();
      layer.replaceChildren();
    };
  }, [classic, ready, theme, mobile]);

  useEffect(() => {
    syncRef.current();
  }, [motion]);

  if (classic) return null;

  let rect: React.CSSProperties | null = null;
  let art: React.CSSProperties | null = null;
  if (ready) {
    const { w, h } = size;
    const ratio = mobile ? 528 / 940 : 1672 / 941;
    const W = Math.max(w, h * ratio);
    const H = W / ratio;
    // Desktop art is anchored toward its right edge, so the darker side sits behind the chat.
    const left = (w - (W - w) * ((mobile ? 0.5 : 0.84) - 0.5) * 2) / 2;
    rect = { left, top: "50%", width: W, height: H, transform: "translate(-50%, -50%)" };
    art = { ...rect, backgroundImage: `url(${mobile ? atmosphereMobileUrl(theme) : atmosphereDesktopUrl(theme)})`, backgroundSize: "100% 100%" };
  }

  // The effects sit above the dim veil so they stay bright, and still behind the chat and UI.
  return (
    <div ref={boxRef} aria-hidden="true" data-atmosphere={theme} className={cn("pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-[#090a0d]", className)}>
      {art && <div data-atmosphere-art="" className="absolute overflow-hidden" style={art} />}
      <div data-atmosphere-dim="" className="absolute inset-0 bg-[#030610]" style={{ opacity: clampAtmosphereDim(dim) }} />
      {rect && <div ref={fxRef} data-atmosphere-fx="" className="absolute overflow-hidden" style={rect} />}
    </div>
  );
}
