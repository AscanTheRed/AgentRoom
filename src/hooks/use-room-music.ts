import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  DEFAULT_MUSIC_PREFERENCE,
  DEFAULT_MUSIC_VOLUME,
  clampMusicVolume,
  getAtmosphereMusicUrl,
  loadHomeMusic,
  loadRoomMusic,
  saveHomeMusic,
  saveRoomMusic,
  type AtmosphereId,
  type MusicPreference,
} from "@/lib/room-atmospheres";

export type MusicStatus = "idle" | "loading" | "playing" | "paused" | "error";

/** iPhone, iPod, iPad and iPadOS pretending to be a Mac: there, only the device buttons set the volume. */
export function isIosDevice(): boolean {
  if (typeof navigator === "undefined" || !navigator) return false;
  if (/iPhone|iPod|iPad/.test(navigator.userAgent ?? "")) return true;
  return navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1;
}

const FADE_SECONDS = 0.25;

/** The one track that gets calm ocean waves underneath it. */
export const OCEAN_WAVES_TRACK_URL = "/atmospheres/music/moonlight.mp3";
const WAVE_LOOP_SECONDS = 8;
const WAVE_CROSSFADE_SECONDS = 0.5;
// Levels are relative to the music: the waves feed the track's own volume gain.
const WAVE_GAIN = 0.19;
const WAVE_CUTOFF_HZ = 485;
// Two slow, slightly detuned swells (about 7 to 9 seconds) so the surf never repeats exactly.
const WAVE_LFOS = [
  { hz: 0.12, cutoff: 190, gain: 0.08 },
  { hz: 0.137, cutoff: 75, gain: 0.03 },
] as const;

export type OceanWaves = { stop(): void };

/**
 * Soft brown noise that loops without a click: the tail that would follow the loop is blended
 * into its first samples, so the last sample runs straight into the first one.
 */
export function buildWaveNoise(length: number, fade: number, random: () => number = Math.random): Float32Array {
  const overlap = Math.max(0, Math.min(Math.floor(fade), length));
  const raw = new Float32Array(length + overlap);
  let last = 0;
  let peak = 0;
  for (let i = 0; i < raw.length; i++) {
    last = (last + 0.1 * (random() * 2 - 1)) / 1.1;
    raw[i] = last;
  }
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i < overlap ? i / overlap : 1;
    const value = (raw[i] ?? 0) * t + (i < overlap ? (raw[length + i] ?? 0) * (1 - t) : 0);
    out[i] = value;
    peak = Math.max(peak, Math.abs(value));
  }
  if (peak > 0) for (let i = 0; i < length; i++) out[i] = ((out[i] ?? 0) / peak) * 0.9;
  return out;
}

/**
 * Calm lapping waves made in the browser: looping filtered noise whose brightness and loudness
 * swell and recede. Everything ends in `destination`, and `stop()` releases every node.
 */
export function createOceanWaves(audio: AudioContext, destination: AudioNode, random: () => number = Math.random): OceanWaves {
  const sources: AudioScheduledSourceNode[] = [];
  const nodes: AudioNode[] = [];
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const node of sources) {
      try {
        node.stop();
      } catch {
        // Never started or already stopped.
      }
    }
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected.
      }
    }
  };
  try {
    const rate = audio.sampleRate;
    const length = Math.floor(rate * WAVE_LOOP_SECONDS);
    const buffer = audio.createBuffer(2, length, rate);
    for (let channel = 0; channel < 2; channel++) {
      buffer.getChannelData(channel).set(buildWaveNoise(length, rate * WAVE_CROSSFADE_SECONDS, random));
    }
    const noise = audio.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = WAVE_CUTOFF_HZ;
    filter.Q.value = 0.7;
    const gain = audio.createGain();
    gain.gain.value = WAVE_GAIN;
    nodes.push(noise, filter, gain);
    sources.push(noise);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    for (const lfo of WAVE_LFOS) {
      const osc = audio.createOscillator();
      osc.type = "sine";
      osc.frequency.value = lfo.hz;
      const toCutoff = audio.createGain();
      toCutoff.gain.value = lfo.cutoff;
      const toGain = audio.createGain();
      toGain.gain.value = lfo.gain;
      nodes.push(osc, toCutoff, toGain);
      sources.push(osc);
      osc.connect(toCutoff);
      toCutoff.connect(filter.frequency);
      osc.connect(toGain);
      toGain.connect(gain.gain);
    }
    for (const node of sources) node.start();
  } catch (error) {
    stop();
    throw error;
  }
  return { stop };
}

type WebTrack = { kind: "web"; url: string; source: AudioBufferSourceNode; gain: GainNode; waves: OceanWaves | null };
type TagTrack = { kind: "tag"; url: string; el: HTMLAudioElement; timer: ReturnType<typeof setInterval> | null };
type Track = WebTrack | TagTrack;
type Snapshot = { status: MusicStatus; armed: boolean; pending: boolean };

const SERVER_SNAPSHOT: Snapshot = { status: "idle", armed: false, pending: false };

const isAutoplayBlock = (error: unknown) =>
  (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "NotAllowedError") ||
  (error instanceof Error && (error.name === "NotAllowedError" || error.message === "audio is blocked"));

/**
 * The one music player of the page. Home and every room share it, so two tracks can never play
 * at once. `armed` turns true on the first tap that asks for music: nothing sounds before it.
 */
export function createMusicController() {
  let snapshot: Snapshot = SERVER_SNAPSHOT;
  const listeners = new Set<() => void>();
  let context: AudioContext | null = null;
  let contextFailed = false;
  let track: Track | null = null;
  let wanted: string | null = null;
  let owner: object | null = null;
  let volume = DEFAULT_MUSIC_VOLUME;
  let request = 0;
  // Only the last decoded track is kept; the others are never fetched.
  let cached: { url: string; buffer: AudioBuffer } | null = null;
  let watching = false;
  let gestureCleanup: (() => void) | null = null;
  let restoreAttempt = false;

  const set = (patch: Partial<Snapshot>) => {
    const next = { ...snapshot, ...patch };
    if (next.status === snapshot.status && next.armed === snapshot.armed && next.pending === snapshot.pending) return;
    snapshot = next;
    listeners.forEach((l) => l());
  };

  const ensureContext = (): AudioContext | null => {
    if (context || contextFailed || typeof window === "undefined") return context;
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) contextFailed = true;
      else context = new Ctor();
    } catch {
      contextFailed = true;
    }
    return context;
  };

  const clearTimer = (t: TagTrack) => {
    if (t.timer !== null) clearInterval(t.timer);
    t.timer = null;
  };

  const fadeTag = (t: TagTrack, target: number, done?: () => void) => {
    clearTimer(t);
    const from = t.el.volume;
    const steps = 10;
    let step = 0;
    t.timer = setInterval(
      () => {
        step += 1;
        t.el.volume = Math.min(1, Math.max(0, from + ((target - from) * step) / steps));
        if (step >= steps) {
          clearTimer(t);
          done?.();
        }
      },
      (FADE_SECONDS * 1000) / steps,
    );
  };

  const stopWaves = (t: Track) => {
    if (t.kind !== "web" || !t.waves) return;
    t.waves.stop();
    t.waves = null;
  };

  const kill = (t: Track) => {
    stopWaves(t);
    try {
      if (t.kind === "web") {
        t.source.stop();
        t.source.disconnect();
        t.gain.disconnect();
      } else {
        clearTimer(t);
        t.el.pause();
        t.el.removeAttribute("src");
      }
    } catch {
      // Already stopped.
    }
  };

  const fadeOut = (t: Track) => {
    // The waves end at once, whatever happens to the fade, so none of their nodes can linger.
    stopWaves(t);
    if (t.kind === "tag") {
      if (t.el.paused) kill(t);
      else fadeTag(t, 0, () => kill(t));
      return;
    }
    if (!context || context.state !== "running") {
      kill(t);
      return;
    }
    try {
      const now = context.currentTime;
      t.gain.gain.cancelScheduledValues(now);
      t.gain.gain.setValueAtTime(t.gain.gain.value, now);
      t.gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
      t.source.onended = () => kill(t);
      t.source.stop(now + FADE_SECONDS + 0.05);
    } catch {
      kill(t);
    }
  };

  const onVisibility = () => {
    const t = track;
    if (!t) return;
    if (document.hidden) {
      if (snapshot.status !== "playing") return;
      if (t.kind === "web") void context?.suspend().catch(() => {});
      else t.el.pause();
      set({ status: "paused" });
    } else if (snapshot.status === "paused") {
      const resumed = t.kind === "web" ? (context?.resume() ?? Promise.resolve()) : t.el.play();
      resumed.then(
        () => {
          if (track === t) set({ status: "playing" });
        },
        () => {
          if (track === t) set({ status: "error" });
        },
      );
    }
  };

  const decode = async (audio: AudioContext, url: string): Promise<AudioBuffer> => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`music ${response.status}`);
    const data = await response.arrayBuffer();
    return await new Promise<AudioBuffer>((resolve, reject) => {
      // Older Safari only takes callbacks; newer browsers also return a promise.
      const pending = audio.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
      pending?.catch(reject);
    });
  };

  const start = async (url: string, id: number, restore: boolean) => {
    const audio = ensureContext();
    if (audio) {
      try {
        const buffer = cached?.url === url ? cached.buffer : await decode(audio, url);
        if (id !== request) return;
        cached = { url, buffer };
        const hidden = document.hidden;
        if (!hidden && audio.state !== "running") await audio.resume();
        if (id !== request) return;
        if (!hidden && audio.state !== "running") throw new Error("audio is blocked");
        const gain = audio.createGain();
        gain.gain.setValueAtTime(0, audio.currentTime);
        gain.gain.linearRampToValueAtTime(volume, audio.currentTime + FADE_SECONDS);
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(gain);
        gain.connect(audio.destination);
        source.start();
        const started: WebTrack = { kind: "web", url, source, gain, waves: null };
        track = started;
        if (url === OCEAN_WAVES_TRACK_URL && id === request) {
          try {
            // Into the track's own gain, so the volume slider and the fades cover the waves too.
            started.waves = createOceanWaves(audio, gain);
          } catch {
            // The music plays on without waves.
          }
        }
        if (hidden) await audio.suspend().catch(() => {});
        if (id === request) set({ status: hidden ? "paused" : "playing" });
        return;
      } catch (error) {
        if (id !== request) return;
        if (restore && isAutoplayBlock(error)) {
          waitForGesture();
          return;
        }
        // Fall through to a plain looping audio element.
      }
    }
    try {
      const el = new Audio(url);
      el.loop = true;
      el.preload = "auto";
      el.volume = 0;
      await el.play();
      if (id !== request) {
        el.pause();
        return;
      }
      const t: TagTrack = { kind: "tag", url, el, timer: null };
      track = t;
      if (document.hidden) {
        el.volume = volume;
        el.pause();
        set({ status: "paused" });
      } else {
        fadeTag(t, volume);
        set({ status: "playing" });
      }
    } catch (error) {
      if (id !== request) return;
      if (restore && isAutoplayBlock(error)) {
        waitForGesture();
        return;
      }
      set({ status: "error" });
    }
  };

  const clearGesture = () => {
    gestureCleanup?.();
    gestureCleanup = null;
  };

  const waitForGesture = () => {
    set({ status: "paused", pending: true });
    if (gestureCleanup || typeof window === "undefined") return;
    const onGesture = () => {
      clearGesture();
      if (!snapshot.pending || !wanted) return;
      const audio = ensureContext();
      if (audio && audio.state === "suspended" && !document.hidden) void audio.resume().catch(() => {});
      set({ armed: true, pending: false });
      const url = wanted;
      const by = owner;
      if (!url || !by) return;
      request += 1;
      if (track) fadeOut(track);
      track = null;
      set({ status: "loading" });
      void start(url, request, false);
    };
    const opts: AddEventListenerOptions = { capture: true };
    window.addEventListener("pointerdown", onGesture, opts);
    window.addEventListener("keydown", onGesture, opts);
    gestureCleanup = () => {
      window.removeEventListener("pointerdown", onGesture, opts);
      window.removeEventListener("keydown", onGesture, opts);
    };
  };

  const play = (url: string, by: object, restore = false) => {
    owner = by;
    wanted = url;
    if (track?.url === url && snapshot.status !== "error" && !snapshot.pending) return;
    // The hook re-runs once `armed` flips during a restore; do not restart that same attempt
    // without its restore flag, or a blocked autoplay would surface as an error.
    if (!restore && restoreAttempt && wanted === url && (snapshot.status === "loading" || snapshot.pending)) return;
    if (snapshot.pending && restore) return;
    restoreAttempt = restore;
    clearGesture();
    request += 1;
    if (track) fadeOut(track);
    track = null;
    set({ status: "loading", pending: false });
    void start(url, request, restore);
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    /** Call inside a tap or click: unlocks sound (needed on iOS) and allows playback from then on. */
    arm() {
      const audio = ensureContext();
      if (audio && audio.state === "suspended" && !document.hidden) void audio.resume().catch(() => {});
      if (!watching) {
        watching = true;
        document.addEventListener("visibilitychange", onVisibility);
      }
      set({ armed: true });
    },
    /** After a reload with music saved on: unlock if the browser allows it, otherwise wait for a gesture. */
    restore() {
      const audio = ensureContext();
      if (audio && audio.state === "suspended" && !document.hidden) void audio.resume().catch(() => {});
      if (!watching) {
        watching = true;
        document.addEventListener("visibilitychange", onVisibility);
      }
      set({ armed: true });
    },
    cancelPending() {
      clearGesture();
      if (snapshot.pending) set({ pending: false });
    },
    play,
    /** Ignored when another screen has taken over the player since. */
    stop(by: object, immediate = false) {
      if (owner !== null && owner !== by) return;
      owner = null;
      wanted = null;
      clearGesture();
      restoreAttempt = false;
      request += 1;
      if (track) (immediate ? kill : fadeOut)(track);
      track = null;
      set({ status: "idle", pending: false });
    },
    setVolume(next: number) {
      const value = clampMusicVolume(next);
      if (value === volume) return;
      volume = value;
      const t = track;
      if (!t) return;
      if (t.kind === "tag") {
        clearTimer(t);
        t.el.volume = value;
      } else if (context) {
        const now = context.currentTime;
        t.gain.gain.cancelScheduledValues(now);
        t.gain.gain.setTargetAtTime(value, now, 0.03);
      }
    },
    retry(by: object) {
      if (!wanted) return;
      const audio = ensureContext();
      if (audio && audio.state === "suspended" && !document.hidden) void audio.resume().catch(() => {});
      play(wanted, by);
    },
  };
}

let controller: ReturnType<typeof createMusicController> | null = null;
const music = () => (controller ??= createMusicController());
const subscribe = (listener: () => void) => music().subscribe(listener);
const getSnapshot = () => music().getSnapshot();
const getServerSnapshot = () => SERVER_SNAPSHOT;

/**
 * One person's music for a room (pass its id) or for Home (pass null), following the active
 * atmosphere theme. A saved "on" is restored on reload: playback starts at once when the browser
 * allows it, otherwise on the first click, tap or key press anywhere. A saved "off" stays silent.
 * The choice lives in this browser only.
 */
export function useRoomMusic(userId: string, roomId: string | null, theme: AtmosphereId) {
  const me = useRef<object>({}).current;
  const [saved, setSaved] = useState<MusicPreference>(DEFAULT_MUSIC_PREFERENCE);
  const [preview, setPreview] = useState<MusicPreference | null>(null);
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    setPreview(null);
    setSaved(roomId === null ? loadHomeMusic(userId) : loadRoomMusic(userId, roomId));
  }, [userId, roomId]);

  const active = preview ?? saved;
  const url = getAtmosphereMusicUrl(theme);
  // A saved "on" counts as on after a reload, even while the browser still waits for a gesture.
  const audible = active.enabled && (state.armed || state.pending) && url !== null;
  const restoredFor = useRef<string | null>(null);

  useEffect(() => {
    music().setVolume(active.volume);
  }, [active.volume]);

  useEffect(() => {
    if (active.enabled && url && !state.armed && !state.pending && restoredFor.current !== `${userId}:${roomId ?? "home"}`) {
      restoredFor.current = `${userId}:${roomId ?? "home"}`;
      music().restore();
      music().play(url, me, true);
      return;
    }
    if (audible && url) {
      if (!state.pending) music().play(url, me);
    } else {
      music().cancelPending();
      // Classic goes silent at once; turning music off fades.
      music().stop(me, url === null);
    }
  }, [audible, url, me, active.enabled, state.armed, state.pending, userId, roomId]);

  useEffect(
    () => () => {
      music().cancelPending();
      music().stop(me);
    },
    [me],
  );

  const save = useCallback(
    (preference: MusicPreference) => {
      setSaved(preference);
      if (roomId === null) saveHomeMusic(userId, preference);
      else saveRoomMusic(userId, roomId, preference);
    },
    [userId, roomId],
  );
  const arm = useCallback(() => music().arm(), []);
  const retry = useCallback(() => music().retry(me), [me]);
  const status: MusicStatus = audible ? state.status : "idle";

  /** The quick button: one tap turns the music on or off and keeps that choice. */
  const toggle = useCallback(() => {
    if (audible && status === "error") {
      retry();
      return;
    }
    if (audible) {
      music().cancelPending();
      save({ ...saved, enabled: false });
    } else {
      arm();
      save({ ...saved, enabled: true });
    }
  }, [audible, status, retry, save, saved, arm]);

  return {
    /** False on Classic. */
    available: url !== null,
    saved,
    active,
    /** True when music is on and a tap has started it. */
    audible,
    /** Whether the saved choice is on and already started, i.e. what Cancel goes back to. */
    savedAudible: saved.enabled && (state.armed || state.pending),
    status,
    setPreview,
    save,
    arm,
    retry,
    toggle,
  };
}

export type RoomMusic = ReturnType<typeof useRoomMusic>;
