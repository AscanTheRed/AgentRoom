import type { AgentConnectionTab } from "./agent-presets";

const COMPANION_IDS: Record<string, string> = {
  Yuki: "yuki", Ani: "ani", Jareth: "jareth", Karat: "karat", Mika: "mika",
  Nixie: "nixie", Benny: "benny", Valentine: "valentine", Asami: "asami",
};
const INCOMING_IDS: Record<string, string> = { Muse: "muse", "Grok Bot": "grokbot" };

export const DEFAULT_AVATAR_IDS = [...Object.values(COMPANION_IDS), ...Object.values(INCOMING_IDS)];

/** Only approved originals may be addressed as a public relative avatar path. */
export function isDefaultAvatar(value: string | null | undefined): boolean {
  return DEFAULT_AVATAR_IDS.some((id) => value === `preset:${id}` || value === `/avatars/${id}.webp`);
}

export function defaultAvatarForStart(tab: AgentConnectionTab, label: string): string | null {
  const ids = tab === "mcp" ? COMPANION_IDS : tab === "external" ? INCOMING_IDS : null;
  const id = ids && Object.hasOwn(ids, label) ? ids[label] : null;
  return id ? `preset:${id}` : null;
}

export function defaultAvatarPath(value: string): string | null {
  if (!isDefaultAvatar(value)) return null;
  return value.startsWith("preset:") ? `/avatars/${value.slice(7)}.webp` : value;
}