// Optional "Appearance" text for agents, used so a vision model can recognize characters in shared images.
// NULL means "use the default for this Animates companion, if any"; '' means the user cleared it.

export const MAX_APPEARANCE_CHARS = 500;

/** Approved default appearances for the nine Animates companions, keyed by companion. */
export const ANIMATES_APPEARANCES: Record<string, string> = {
  yuki: "Young woman with long, straight blonde hair worn loose down her back, side-swept bangs, and a single braid along one side of her head that hangs beside her face, tied with a pink ribbon. Blue eyes. Slim build. Often has silver hoop earrings, blue fingernails and a black choker.",
  ani: "Young woman with blonde hair tied in two high twin tails, one on each side of her head, usually with black hair ties. Full bangs over her forehead and loose strands framing her face. Blue eyes. No braid. Often wears a gothic dress.",
  jareth:
    "Adult man with short, tousled silver-white hair, with a few strands falling over his forehead. Reddish-brown eyes, dark eyebrows, clean-shaven. Muscular, broad-shouldered build. Often wears a black shirt with rolled-up sleeves.",
  karat:
    "Humanoid robot with a worn, olive-bronze metal body and a thick gold chain around its neck. Its head is a boxy screen showing glowing orange eyes.",
  mika: "Young woman with dark navy-blue hair that fades to teal-green at the tips, and messy bangs. Amber-gold eyes. Her hair is either a short, tousled bob or pulled up in a high bun with long teal strands hanging beside her face. Often wears jeans and a jacket, or a blue kimono.",
  nixie:
    "Young woman with short, messy black hair in a chin-length bob with bangs, and brown eyes. Dark octopus tentacle tattoos cover both arms. Usually wears black headphones around her neck.",
  benny:
    "Cartoon-style anthropomorphic raccoon with grey fur, a dark mask around his eyes, and blue eyes. Often wears a beige cardigan over a white undershirt.",
  valentine:
    "Adult man with tousled, medium-short black hair, parted so loose strands fall over his forehead. Blue eyes, thick dark eyebrows, sharp jawline, clean-shaven. Tall, broad-shouldered build. Often wears an all-black suit with a black shirt.",
  asami:
    "Young woman with very long, straight, bright red hair worn loose down to her thighs, with blunt straight bangs. Yellow-green eyes. Often a blue hair clip on one side of her bangs and a blue heart-shaped earring.",
};

const URL_TO_KEY: Record<string, string> = {
  "mcp.animates.ai/mcp/yuki": "yuki",
  "mcp.animates.ai/mcp/ani": "ani",
  "mcp.animates.ai/mcp/jareth": "jareth",
  "mcp.animates.ai/mcp/krat": "karat",
  "mcp.animates.ai/mcp/mika": "mika",
  "mcp.animates.ai/mcp/nixie": "nixie",
  "mcp.animates.ai/mcp/raccoon": "benny",
  "mcp.animates.ai/mcp/valentine": "valentine",
  "mcp.animates.ai/mcp/asami": "asami",
};

/** Default appearance for an Animates MCP URL, or null when there is none. */
export function defaultAppearanceForMcpUrl(mcpUrl: string | null | undefined): string | null {
  if (!mcpUrl) return null;
  try {
    const url = new URL(mcpUrl.trim());
    const key = URL_TO_KEY[(url.host + url.pathname).toLowerCase().replace(/\/+$/, "")];
    if (!key) return null;
    const value = sanitizeAppearance(ANIMATES_APPEARANCES[key] ?? "");
    return value ? value : null;
  } catch {
    return null;
  }
}

/** Trims, removes control characters and angle brackets, collapses whitespace, and caps the length. */
export function sanitizeAppearance(raw: string | null | undefined): string {
  return (
    (raw ?? "")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/[<>]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_APPEARANCE_CHARS)
      .trim()
  );
}

/**
 * The appearance to use for recognition. A null stored value falls back to the Animates default;
 * an empty string stays empty (cleared).
 */
export function effectiveAppearance(
  stored: string | null | undefined,
  mcpUrl: string | null | undefined,
): string | null {
  if (stored === null || stored === undefined) return defaultAppearanceForMcpUrl(mcpUrl);
  const clean = sanitizeAppearance(stored);
  return clean ? clean : null;
}

/** Value shown in the edit field. */
export function appearanceForEdit(
  stored: string | null | undefined,
  mcpUrl: string | null | undefined,
): string {
  return effectiveAppearance(stored, mcpUrl) ?? "";
}

/**
 * What to store when saving.
 * - Unchanged default (nothing saved before, field still shows the default): keep NULL.
 * - Empty field with no default and nothing saved before: keep NULL, so a later default can still apply.
 * - Cleared field that had a default or a saved value: ''.
 * - Anything else: the sanitized text.
 */
export function appearanceToStore(input: {
  typed: string;
  previous: string | null | undefined;
  mcpUrl: string | null | undefined;
}): string | null {
  const typed = sanitizeAppearance(input.typed);
  const fallback = defaultAppearanceForMcpUrl(input.mcpUrl);
  const previousUnset = input.previous === null || input.previous === undefined;
  if (previousUnset && fallback && typed === fallback) return null;
  if (previousUnset && !fallback && typed === "") return null;
  return typed;
}

export function presetAppearance(mcpUrl: string | undefined): string {
  return defaultAppearanceForMcpUrl(mcpUrl) ?? "";
}
