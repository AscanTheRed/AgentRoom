// Avatar values: "preset:<id>" (bundled in public/avatars), "upload:<user id>/<file>" (a file in
// the avatars storage, readable by signed-in people) or an https image link. Pure, shared by
// the browser and the server.
import { assertPublicHttpsUrl } from "./url-safety";
import { defaultAvatarPath, isDefaultAvatar } from "./default-avatars";

export type AvatarSet = "companion" | "bot" | "human";

function presets(set: AvatarSet, labels: string[]) {
  return labels.map((label, i) => ({ id: `${set}-${i + 1}`, label }));
}

export const AVATAR_SETS: { id: AvatarSet; label: string; presets: { id: string; label: string }[] }[] = [
  { id: "companion", label: "Companions", presets: presets("companion", ["Cat", "Bear", "Bunny", "Fox", "Sparkle", "Sunny"]) },
  { id: "bot", label: "Bots", presets: presets("bot", ["Antenna", "Hex", "Lens", "Visor", "Prism", "Pixel"]) },
  { id: "human", label: "Humans", presets: presets("human", ["Short hair", "Bob", "Bun", "Curls", "Cap", "Long hair"]) },
];

const PRESET_IDS = new Set(AVATAR_SETS.flatMap((s) => s.presets.map((p) => p.id)));

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const UPLOAD_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
export const AVATAR_ACCEPT = Object.keys(UPLOAD_EXT).join(",");
const UPLOAD_RE = /^upload:([0-9a-f-]{36})\/[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;

// Room icons: an optional picture for a room, PNG or JPG only, stored like an uploaded avatar.
const ICON_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg" };
export const ROOM_ICON_ACCEPT = Object.keys(ICON_EXT).join(",");
const ICON_RE = /^upload:([0-9a-f-]{36})\/[0-9a-f-]{36}\.(png|jpg)$/;

/** Storage path for a new room icon, or an error message when the file is not a PNG or JPG. */
export function roomIconUploadPath(userId: string, fileId: string, mime: string, bytes: number): { path: string } | { error: string } {
  const ext = ICON_EXT[mime];
  if (!ext) return { error: "Choose a PNG or JPG image." };
  if (bytes > AVATAR_MAX_BYTES) return { error: "The image must be 2 MB or smaller." };
  return { path: `${userId}/${fileId}.${ext}` };
}

/** Validates a room icon chosen by the room owner. Returns the value to store, or null for "no icon". */
export function normalizeRoomIcon(raw: string | null | undefined, userId: string): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (ICON_RE.exec(value)?.[1] !== userId) throw new Error("That room icon is not available. Upload a PNG or JPG image.");
  return value;
}

/** The avatar set suggested first for a participant: people, companions, or every other agent. */
export function avatarSetFor(kind: string, role: string | null): AvatarSet {
  if (kind === "user") return "human";
  return role === "companion" ? "companion" : "bot";
}

/** Storage path for a new upload, or an error message when the file is not an allowed image. */
export function avatarUploadPath(userId: string, fileId: string, mime: string, bytes: number): { path: string } | { error: string } {
  const ext = UPLOAD_EXT[mime];
  if (!ext) return { error: "Choose a PNG, JPG, WebP or GIF image." };
  if (bytes > AVATAR_MAX_BYTES) return { error: "The image must be 2 MB or smaller." };
  return { path: `${userId}/${fileId}.${ext}` };
}

export type AvatarSource = { kind: "url"; src: string } | { kind: "upload"; path: string } | null;

/** How to show a stored avatar value; null means "use the initials fallback". */
export function resolveAvatar(value: string | null | undefined): AvatarSource {
  if (!value) return null;
  const defaultPath = defaultAvatarPath(value);
  if (defaultPath) return { kind: "url", src: defaultPath };
  if (value.startsWith("preset:")) {
    const id = value.slice(7);
    return PRESET_IDS.has(id) ? { kind: "url", src: `/avatars/${id}.svg` } : null;
  }
  if (UPLOAD_RE.test(value)) return { kind: "upload", path: value.slice(7) };
  return value.startsWith("https://") ? { kind: "url", src: value } : null;
}

/**
 * Validates an avatar chosen by a user. Returns the value to store, or null for "no avatar".
 * Uploads must sit in the uploader's own folder; links must be public https addresses.
 */
export function normalizeAvatar(raw: string | null | undefined, userId: string): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (isDefaultAvatar(value)) return value.startsWith("preset:") ? value : `preset:${value.slice(9, -5)}`;
  if (value.startsWith("preset:")) {
    if (!PRESET_IDS.has(value.slice(7))) throw new Error("That avatar is not available.");
    return value;
  }
  if (value.startsWith("upload:")) {
    if (UPLOAD_RE.exec(value)?.[1] !== userId) throw new Error("That uploaded image is not available.");
    return value;
  }
  if (value.length > 1000 || /\s/.test(value)) throw new Error("Avatar link is too long or contains spaces.");
  return assertPublicHttpsUrl(value, "Avatar link").toString();
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? "?";
  const second = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return (first + second).toUpperCase();
}
