/**
 * Personal atmosphere themes for rooms and Home. A choice is stored only in this browser
 * (localStorage), per person and per room; it is never saved to the database or shown to others.
 */

export const ATMOSPHERES = [
  { id: "classic", label: "Classic" },
  { id: "stardust", label: "Stardust" },
  { id: "tokyo-rain", label: "Tokyo Rain" },
  { id: "sakura", label: "Sakura" },
  { id: "aurora", label: "Aurora" },
  { id: "fireplace", label: "Fireplace" },
  { id: "moonlight", label: "Moonlight" },
  { id: "cyberpunk", label: "Cyberpunk" },
] as const;

export type AtmosphereId = (typeof ATMOSPHERES)[number]["id"];
export type AtmosphereSurface = "room" | "home";
export type AtmospherePreference = { theme: AtmosphereId; dim: number; motion: boolean };
type Viewport = { surface: AtmosphereSurface; mobile: boolean };

export const DEFAULT_ATMOSPHERE: AtmosphereId = "classic";
export const ATMOSPHERE_DIM_MAX = 0.95;
/** Below this width / height ratio the portrait (mobile) art is used. */
export const ATMOSPHERE_MOBILE_RATIO = 0.82;

export function isAtmosphereId(value: unknown): value is AtmosphereId {
  return typeof value === "string" && ATMOSPHERES.some((a) => a.id === value);
}

export function atmosphereLabel(id: AtmosphereId): string {
  return ATMOSPHERES.find((a) => a.id === id)?.label ?? "Classic";
}

export const atmosphereDesktopUrl = (id: AtmosphereId) => `/atmospheres/${id}.webp`;
export const atmosphereMobileUrl = (id: AtmosphereId) => `/atmospheres/mobile/${id}.webp`;
export const atmosphereThumbUrl = (id: AtmosphereId) => `/atmospheres/thumb/${id}.webp`;

export function clampAtmosphereDim(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(ATMOSPHERE_DIM_MAX, Math.max(0, value));
}

/** How dark the veil over the art is by default; Aurora is brighter, so it gets more. */
export function getDefaultAtmosphereDim(theme: AtmosphereId, { surface, mobile }: Viewport): number {
  const aurora = theme === "aurora";
  if (surface === "home") return mobile ? (aurora ? 0.68 : 0.62) : aurora ? 0.6 : 0.55;
  return mobile ? (aurora ? 0.58 : 0.48) : aurora ? 0.4 : 0.35;
}

export function getDefaultAtmospherePreference({ surface, mobile }: Viewport): AtmospherePreference {
  return {
    theme: DEFAULT_ATMOSPHERE,
    dim: getDefaultAtmosphereDim(DEFAULT_ATMOSPHERE, { surface, mobile }),
    motion: surface !== "home",
  };
}

/** True when the window is portrait enough to get the mobile art. Always false on the server. */
export function isMobileAtmosphereViewport(): boolean {
  if (typeof window === "undefined" || !window.innerHeight) return false;
  return window.innerWidth / window.innerHeight < ATMOSPHERE_MOBILE_RATIO;
}

export const roomAtmosphereKey = (userId: string, roomId: string) => `agentroom:atmosphere:v1:${userId}:room:${roomId}`;
export const homeAtmosphereKey = (userId: string) => `agentroom:atmosphere:v1:${userId}:home`;

/** Turns whatever was stored into a valid preference; anything unusable falls back field by field. */
export function normalizeAtmospherePreference(raw: unknown, fallback: AtmospherePreference): AtmospherePreference {
  if (typeof raw !== "object" || raw === null) return fallback;
  const value = raw as Record<string, unknown>;
  const stored = value["theme"];
  const theme = isAtmosphereId(stored) ? stored : DEFAULT_ATMOSPHERE;
  const motion = value["motion"];
  return {
    theme,
    dim: clampAtmosphereDim(value["dim"], fallback.dim),
    motion: typeof motion === "boolean" ? motion : fallback.motion,
  };
}

function load(key: string, fallback: AtmospherePreference): AtmospherePreference {
  if (typeof window === "undefined") return fallback;
  try {
    const text = window.localStorage.getItem(key);
    if (!text) return fallback;
    return normalizeAtmospherePreference(JSON.parse(text), fallback);
  } catch {
    return fallback;
  }
}

function save(key: string, preference: AtmospherePreference, fallback: AtmospherePreference): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(normalizeAtmospherePreference(preference, fallback)));
  } catch {
    // Private mode or a full store: the choice simply lasts until the page is left.
  }
}

export function loadRoomAtmosphere(userId: string, roomId: string, mobile = isMobileAtmosphereViewport()): AtmospherePreference {
  return load(roomAtmosphereKey(userId, roomId), getDefaultAtmospherePreference({ surface: "room", mobile }));
}

export function saveRoomAtmosphere(userId: string, roomId: string, preference: AtmospherePreference): void {
  save(roomAtmosphereKey(userId, roomId), preference, getDefaultAtmospherePreference({ surface: "room", mobile: false }));
}

export function loadHomeAtmosphere(userId: string, mobile = isMobileAtmosphereViewport()): AtmospherePreference {
  return load(homeAtmosphereKey(userId), getDefaultAtmospherePreference({ surface: "home", mobile }));
}

export function saveHomeAtmosphere(userId: string, preference: AtmospherePreference): void {
  save(homeAtmosphereKey(userId), preference, getDefaultAtmospherePreference({ surface: "home", mobile: false }));
}

// --- Music (Phase 2) -------------------------------------------------------------------------
// Stored under its own keys, so the theme entries above keep their shape and load as before.

export type MusicPreference = { enabled: boolean; volume: number };

export const DEFAULT_MUSIC_VOLUME = 0.25;
export const DEFAULT_MUSIC_PREFERENCE: MusicPreference = { enabled: false, volume: DEFAULT_MUSIC_VOLUME };

/** The looping track of a theme. Classic is silent. */
export function getAtmosphereMusicUrl(theme: AtmosphereId): string | null {
  return theme === "classic" ? null : `/atmospheres/music/${theme}.mp3`;
}

export function clampMusicVolume(value: unknown, fallback = DEFAULT_MUSIC_VOLUME): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

export const roomMusicKey = (userId: string, roomId: string) => `agentroom:atmosphere-music:v1:${userId}:room:${roomId}`;
export const homeMusicKey = (userId: string) => `agentroom:atmosphere-music:v1:${userId}:home`;

export function normalizeMusicPreference(raw: unknown): MusicPreference {
  if (typeof raw !== "object" || raw === null) return DEFAULT_MUSIC_PREFERENCE;
  const value = raw as Record<string, unknown>;
  const enabled = value["enabled"];
  return { enabled: typeof enabled === "boolean" ? enabled : false, volume: clampMusicVolume(value["volume"]) };
}

function loadMusic(key: string): MusicPreference {
  if (typeof window === "undefined") return DEFAULT_MUSIC_PREFERENCE;
  try {
    const text = window.localStorage.getItem(key);
    if (!text) return DEFAULT_MUSIC_PREFERENCE;
    return normalizeMusicPreference(JSON.parse(text));
  } catch {
    return DEFAULT_MUSIC_PREFERENCE;
  }
}

function saveMusic(key: string, preference: MusicPreference): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(normalizeMusicPreference(preference)));
  } catch {
    // Private mode or a full store: the choice simply lasts until the page is left.
  }
}

export const loadRoomMusic = (userId: string, roomId: string) => loadMusic(roomMusicKey(userId, roomId));
export const saveRoomMusic = (userId: string, roomId: string, preference: MusicPreference) => saveMusic(roomMusicKey(userId, roomId), preference);
export const loadHomeMusic = (userId: string) => loadMusic(homeMusicKey(userId));
export const saveHomeMusic = (userId: string, preference: MusicPreference) => saveMusic(homeMusicKey(userId), preference);
