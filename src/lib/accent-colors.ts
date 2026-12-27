// The one palette for a participant's message border color. No I/O: covered by src/test/accent-colors.test.ts.
// The same keys are enforced by the database (CHECK on agents, profiles and room_members); agents and their
// room seats may also hold a custom "#rrggbb" color (0026_agent_custom_accent_color.sql), profiles may not.
import { z } from "zod";

export const ACCENT_KEYS = ["pink", "blue", "violet", "emerald", "amber", "coral", "cyan", "lime"] as const;
export type AccentKey = (typeof ACCENT_KEYS)[number];

/** Label and color of each key; the colors are chosen to read well on the dark theme. */
export const ACCENT_COLORS: Record<AccentKey, { label: string; color: string }> = {
  pink: { label: "Pink", color: "oklch(0.8 0.15 350)" },
  blue: { label: "Blue", color: "oklch(0.72 0.15 250)" },
  violet: { label: "Violet", color: "oklch(0.72 0.17 295)" },
  emerald: { label: "Emerald", color: "oklch(0.78 0.16 160)" },
  amber: { label: "Amber", color: "oklch(0.83 0.15 80)" },
  coral: { label: "Coral", color: "oklch(0.74 0.17 30)" },
  cyan: { label: "Cyan", color: "oklch(0.82 0.12 205)" },
  lime: { label: "Lime", color: "oklch(0.9 0.19 125)" },
};

/** What a save accepts: a palette key, or null for the default (role) color. */
export const accentColorSchema = z.enum(ACCENT_KEYS).nullable();

export function isAccentKey(value: unknown): value is AccentKey {
  return typeof value === "string" && (ACCENT_KEYS as readonly string[]).includes(value);
}

/** A custom color an agent can have instead of a palette key: exactly "#" and six hex digits. */
export type CustomAccentColor = `#${string}`;
/** What an agent's message border color can be: a palette key or a custom color. */
export type AgentAccentColor = AccentKey | CustomAccentColor;

const CUSTOM_ACCENT = /^#[0-9a-fA-F]{6}$/;

export function isCustomAccentColor(value: unknown): value is CustomAccentColor {
  return typeof value === "string" && CUSTOM_ACCENT.test(value);
}

/** What saving an agent accepts: a palette key, a custom "#RRGGBB" (saved in lowercase), or null for the default (role) color. */
export const agentAccentColorSchema = z
  .union([
    z.enum(ACCENT_KEYS),
    z
      .string()
      .regex(CUSTOM_ACCENT)
      .transform((hex): CustomAccentColor => `#${hex.slice(1).toLowerCase()}`),
  ])
  .nullable();

/** A saved agent color as the editor holds it; null for no choice or anything it does not recognise. */
export function agentAccentColor(value: string | null | undefined): AgentAccentColor | null {
  if (isAccentKey(value)) return value;
  return isCustomAccentColor(value) ? `#${value.slice(1).toLowerCase()}` : null;
}

/** The CSS color of a saved choice: a palette color, or a custom "#RRGGBB" as it is; null for no choice or an unknown value (use the default look). */
export function accentColorValue(key: string | null | undefined): string | null {
  if (isAccentKey(key)) return ACCENT_COLORS[key].color;
  return isCustomAccentColor(key) ? key : null;
}

/** Whether a check mark on a custom color should be black (light colors) or white (dark ones). */
export function checkMarkOn(hex: CustomAccentColor): "black" | "white" {
  const channel = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.179 ? "black" : "white";
}
