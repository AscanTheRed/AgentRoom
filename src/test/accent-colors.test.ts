import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACCENT_COLORS, ACCENT_KEYS, accentColorSchema, accentColorValue, agentAccentColor, agentAccentColorSchema, checkMarkOn, isAccentKey } from "@/lib/accent-colors";

const read = (path: string) => readFileSync(path, "utf8");

describe("message border color", () => {
  it("offers exactly the eight palette colors", () => {
    expect([...ACCENT_KEYS]).toEqual(["pink", "blue", "violet", "emerald", "amber", "coral", "cyan", "lime"]);
    for (const key of ACCENT_KEYS) expect(ACCENT_COLORS[key].color).toMatch(/^oklch\(/);
  });

  it("accepts a palette color or null (default) and rejects everything else", () => {
    expect(accentColorSchema.parse("violet")).toBe("violet");
    expect(accentColorSchema.parse(null)).toBeNull();
    for (const bad of ["red", "#ff0000", "Pink", "", "url(https://example.com)", 3]) expect(accentColorSchema.safeParse(bad).success).toBe(false);
    expect(isAccentKey("lime")).toBe(true);
    expect(isAccentKey("teal")).toBe(false);
  });

  it("falls back to the default look for no choice or an unknown value", () => {
    expect(accentColorValue("cyan")).toBe(ACCENT_COLORS.cyan.color);
    expect(accentColorValue(null)).toBeNull();
    expect(accentColorValue(undefined)).toBeNull();
    expect(accentColorValue("red; background: url(x)")).toBeNull();
  });

  it("keeps the role color for an agent without a choice and no border for a person without one", () => {
    const list = read("src/components/agentroom/MessageList.tsx");
    expect(list).toContain('isAgent && !accent && ((message.sender_role && ROLE_EDGE[message.sender_role]) || "border-l-muted-foreground")');
    expect(list).toContain('!isAgent && accent && "border-l-2"');
    expect(list).toContain("style={accent ? { borderLeftColor: accent } : undefined}");
  });

  it("is limited to the same colors in the database and never writable from the browser", () => {
    const migration = read("drizzle/migrations/0021_participant_accent_color.sql");
    const list = ACCENT_KEYS.map((k) => `'${k}'`).join(",");
    for (const table of ["agents", "profiles", "room_members"]) {
      expect(migration).toContain(`ALTER TABLE public.${table} ADD COLUMN accent_color text CONSTRAINT ${table}_accent_color_check CHECK (accent_color IS NULL OR accent_color IN (${list}));`);
      expect(migration).toContain(`REVOKE INSERT (accent_color), UPDATE (accent_color) ON public.${table} FROM anon, authenticated;`);
    }
    expect(migration).not.toMatch(/GRANT/i);
  });

  it("is saved through the validated server functions", () => {
    expect(read("src/lib/profile.functions.ts")).toContain("accentColor: accentColorSchema.optional()");
    expect(read("src/lib/agents.functions.ts")).toContain("accentColor: agentAccentColorSchema.optional()");
  });
});

describe("custom message border color for agents", () => {
  const invalid = ["#fff", "#gggggg", "red", "ff8800", "#ff88001", " #ff8800", "#ff8800;background:url(https://example.com)", "url(https://example.com)", "", 3];

  it("accepts a valid #RRGGBB, saved in lowercase, next to the palette keys and null", () => {
    expect(agentAccentColorSchema.parse("#FF8800")).toBe("#ff8800");
    expect(agentAccentColorSchema.parse("#1a2b3c")).toBe("#1a2b3c");
    for (const key of ACCENT_KEYS) expect(agentAccentColorSchema.parse(key)).toBe(key);
    expect(agentAccentColorSchema.parse(null)).toBeNull();
  });

  it("rejects short, non-hex, named and injected values", () => {
    for (const bad of invalid) expect(agentAccentColorSchema.safeParse(bad).success).toBe(false);
  });

  it("stays unavailable to people: the profile schema still takes palette keys only", () => {
    expect(accentColorSchema.safeParse("#ff8800").success).toBe(false);
    const profile = read("src/components/agentroom/ProfileDialog.tsx");
    expect(profile).not.toContain("allowCustom");
    expect(read("src/components/agentroom/AgentDialog.tsx")).toContain("<AccentColorPicker allowCustom ");
  });

  it("renders a valid custom color as it is and falls back to the default look otherwise", () => {
    expect(accentColorValue("#ff8800")).toBe("#ff8800");
    expect(accentColorValue("#FF8800")).toBe("#FF8800");
    expect(accentColorValue("lime")).toBe(ACCENT_COLORS.lime.color);
    for (const bad of invalid) expect(accentColorValue(typeof bad === "string" ? bad : null)).toBeNull();
  });

  it("loads a saved custom color into the agent editor instead of resetting it", () => {
    expect(agentAccentColor("#FF8800")).toBe("#ff8800");
    expect(agentAccentColor("violet")).toBe("violet");
    expect(agentAccentColor("#fff")).toBeNull();
    expect(agentAccentColor(null)).toBeNull();
    expect(read("src/components/agentroom/AgentDialog.tsx")).toContain("setAccent(agentAccentColor(agent.accent_color));");
  });

  it("puts a readable check mark on light and dark custom colors", () => {
    expect(checkMarkOn("#ffffff")).toBe("black");
    expect(checkMarkOn("#d4ff3a")).toBe("black");
    expect(checkMarkOn("#000000")).toBe("white");
    expect(checkMarkOn("#1a2b6c")).toBe("white");
  });

  it("is allowed by the database on agents and their room seats only, with no new browser access", () => {
    const migration = read("drizzle/migrations/0026_agent_custom_accent_color.sql");
    const list = ACCENT_KEYS.map((k) => `'${k}'`).join(",");
    for (const table of ["agents", "room_members"]) {
      expect(migration).toContain(`ALTER TABLE public.${table} DROP CONSTRAINT ${table}_accent_color_check, ADD CONSTRAINT ${table}_accent_color_check CHECK (accent_color IS NULL OR accent_color IN (${list}) OR accent_color ~ '^#[0-9A-Fa-f]{6}$');`);
    }
    expect(migration).not.toContain("profiles");
    expect(migration).not.toMatch(/GRANT/i);
  });
});
