import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OCEAN_WAVES_TRACK_URL, buildWaveNoise, createMusicController } from "@/hooks/use-room-music";
import { getAtmosphereMusicUrl } from "@/lib/room-atmospheres";

type Node = { kind: string; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; [key: string]: unknown };

let nodes: Node[] = [];
const param = (value = 0) => ({ value, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() });
const node = (kind: string, extra: Record<string, unknown> = {}): Node => {
  const created: Node = { kind, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), ...extra };
  nodes.push(created);
  return created;
};

class FakeAudioContext {
  state = "running";
  currentTime = 0;
  sampleRate = 2000;
  destination = { kind: "destination" };
  resume = vi.fn(async () => undefined);
  suspend = vi.fn(async () => undefined);
  createGain = () => node("gain", { gain: param(1) });
  createBufferSource = () => node("source", { buffer: null, loop: false, onended: null });
  createBiquadFilter = () => node("filter", { frequency: param(350), Q: param(1) });
  createOscillator = () => node("oscillator", { frequency: param(440) });
  createBuffer = (_channels: number, length: number) => ({ length, getChannelData: () => new Float32Array(length) });
  decodeAudioData = (_data: ArrayBuffer, resolve: (buffer: unknown) => void) => {
    resolve({ decoded: true });
    return Promise.resolve({ decoded: true });
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const of = (kind: string) => nodes.filter((n) => n.kind === kind);
const MOONLIGHT = "/atmospheres/music/moonlight.mp3";
const STARDUST = "/atmospheres/music/stardust.mp3";

beforeEach(() => {
  nodes = [];
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
});
afterEach(() => vi.unstubAllGlobals());

async function playing(url: string) {
  vi.stubGlobal("AudioContext", FakeAudioContext);
  const controller = createMusicController();
  const owner = {};
  controller.arm();
  controller.play(url, owner);
  await flush();
  expect(controller.getSnapshot().status).toBe("playing");
  return { controller, owner };
}

describe("Moonlight ocean waves", () => {
  it("names the Moonlight track only", () => {
    expect(OCEAN_WAVES_TRACK_URL).toBe(MOONLIGHT);
    expect(getAtmosphereMusicUrl("moonlight")).toBe(OCEAN_WAVES_TRACK_URL);
  });

  it("builds a normalized noise loop whose end runs into its start", () => {
    const loop = buildWaveNoise(16000, 1000);
    expect(loop).toHaveLength(16000);
    const peak = loop.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(peak).toBeCloseTo(0.9, 5);
    let step = 0;
    for (let i = 1; i < loop.length; i++) step = Math.max(step, Math.abs((loop[i] ?? 0) - (loop[i - 1] ?? 0)));
    // The jump across the loop point is no larger than between any two neighbours.
    expect(Math.abs((loop[0] ?? 0) - (loop[loop.length - 1] ?? 0))).toBeLessThanOrEqual(step);
  });

  it("layers waves under Moonlight through the track's own volume gain", async () => {
    await playing(MOONLIGHT);
    const [music, noise] = of("source");
    const [trackGain, waveGain] = of("gain");
    const [filter] = of("filter");
    const lfos = of("oscillator");
    expect(of("source")).toHaveLength(2);
    expect(of("filter")).toHaveLength(1);
    expect(lfos).toHaveLength(2);
    expect(of("gain")).toHaveLength(6);
    expect(music?.connect).toHaveBeenCalledWith(trackGain);
    expect(trackGain?.connect).toHaveBeenCalledWith(expect.objectContaining({ kind: "destination" }));
    expect(noise?.["loop"]).toBe(true);
    expect(noise?.connect).toHaveBeenCalledWith(filter);
    expect(filter?.["type"]).toBe("lowpass");
    expect(filter?.connect).toHaveBeenCalledWith(waveGain);
    // Never straight to the speakers: the volume slider and fades cover the waves too.
    expect(waveGain?.connect).toHaveBeenCalledTimes(1);
    expect(waveGain?.connect).toHaveBeenCalledWith(trackGain);
    const level = (waveGain?.["gain"] as { value: number }).value;
    const swell = of("gain").slice(2).filter((g) => g.connect.mock.calls[0]?.[0] === waveGain?.["gain"]);
    expect(swell).toHaveLength(2);
    const peak = level + swell.reduce((sum, g) => sum + (g["gain"] as { value: number }).value, 0);
    expect(peak).toBeGreaterThanOrEqual(0.22);
    expect(peak).toBeLessThanOrEqual(0.3);
    const cutoff = (filter?.["frequency"] as { value: number }).value;
    const sweep = of("gain").slice(2).filter((g) => g.connect.mock.calls[0]?.[0] === filter?.["frequency"]);
    const depth = sweep.reduce((sum, g) => sum + (g["gain"] as { value: number }).value, 0);
    expect(cutoff - depth).toBeGreaterThanOrEqual(220);
    expect(cutoff + depth).toBeLessThanOrEqual(750);
    for (const lfo of lfos) {
      const hz = (lfo["frequency"] as { value: number }).value;
      expect(hz).toBeGreaterThanOrEqual(0.11);
      expect(hz).toBeLessThanOrEqual(0.14);
      expect(lfo.start).toHaveBeenCalledTimes(1);
    }
    expect(noise?.start).toHaveBeenCalledTimes(1);
  });

  it("adds no waves to any other theme", async () => {
    for (const id of ["stardust", "tokyo-rain", "sakura", "aurora", "fireplace", "cyberpunk"] as const) {
      nodes = [];
      await playing(getAtmosphereMusicUrl(id) ?? "");
      expect(of("source"), id).toHaveLength(1);
      expect(of("gain"), id).toHaveLength(1);
      expect(of("filter"), id).toHaveLength(0);
      expect(of("oscillator"), id).toHaveLength(0);
    }
  });

  it("releases every wave node at once when the theme changes", async () => {
    const { controller, owner } = await playing(MOONLIGHT);
    const waveNodes = nodes.slice(2);
    expect(waveNodes).toHaveLength(9);
    controller.play(STARDUST, owner);
    for (const n of waveNodes) expect(n.disconnect, n.kind).toHaveBeenCalled();
    for (const n of waveNodes.filter((w) => w.kind !== "gain" && w.kind !== "filter")) expect(n.stop, n.kind).toHaveBeenCalledTimes(1);
    const before = nodes.length;
    await flush();
    expect(controller.getSnapshot().status).toBe("playing");
    // Only the new track's source and gain were created.
    expect(nodes.length - before).toBe(2);
    expect(of("filter")).toHaveLength(1);
  });

  it("releases every wave node when music is turned off or the player stops", async () => {
    for (const immediate of [false, true]) {
      nodes = [];
      const { controller, owner } = await playing(MOONLIGHT);
      const waveNodes = nodes.slice(2);
      controller.stop(owner, immediate);
      expect(controller.getSnapshot().status).toBe("idle");
      for (const n of waveNodes) expect(n.disconnect, n.kind).toHaveBeenCalled();
      for (const n of waveNodes.filter((w) => w.kind !== "gain" && w.kind !== "filter")) expect(n.stop, n.kind).toHaveBeenCalledTimes(1);
    }
  });

  it("starts no waves when the Moonlight start was superseded", async () => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const controller = createMusicController();
    const owner = {};
    controller.arm();
    controller.play(MOONLIGHT, owner);
    controller.play(STARDUST, owner);
    await flush();
    expect(of("filter")).toHaveLength(0);
    expect(of("oscillator")).toHaveLength(0);
    expect(of("source")).toHaveLength(1);
  });

  it("keeps the music playing when the waves cannot be built", async () => {
    class NoOscillators extends FakeAudioContext {
      override createOscillator = () => {
        throw new Error("unsupported");
      };
    }
    vi.stubGlobal("AudioContext", NoOscillators);
    const controller = createMusicController();
    controller.arm();
    controller.play(MOONLIGHT, {});
    await flush();
    expect(controller.getSnapshot().status).toBe("playing");
    // The half-built wave nodes were released again.
    for (const n of nodes.slice(2)) expect(n.disconnect, n.kind).toHaveBeenCalled();
  });

  it("falls back to a plain audio element without waves or errors when Web Audio is missing", async () => {
    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", undefined);
    const elements: { src: string; loop: boolean; volume: number; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; removeAttribute: ReturnType<typeof vi.fn>; paused: boolean }[] = [];
    vi.stubGlobal(
      "Audio",
      class {
        loop = false;
        preload = "";
        volume = 1;
        paused = false;
        play = vi.fn(async () => undefined);
        pause = vi.fn();
        removeAttribute = vi.fn();
        constructor(public src: string) {
          elements.push(this);
        }
      },
    );
    const controller = createMusicController();
    const owner = {};
    controller.arm();
    expect(() => controller.play(MOONLIGHT, owner)).not.toThrow();
    await flush();
    expect(controller.getSnapshot().status).toBe("playing");
    expect(elements).toHaveLength(1);
    expect(elements[0]?.src).toBe(MOONLIGHT);
    expect(elements[0]?.loop).toBe(true);
    expect(nodes).toHaveLength(0);
    expect(() => controller.stop(owner, true)).not.toThrow();
    expect(elements[0]?.pause).toHaveBeenCalled();
  });
});
