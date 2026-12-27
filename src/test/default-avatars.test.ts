import { describe, expect, it } from "vitest";
import { MCP_COMPANIONS } from "@/lib/agent-presets";
import { DEFAULT_AVATAR_IDS, defaultAvatarForStart, defaultAvatarPath, isDefaultAvatar } from "@/lib/default-avatars";
import { AVATAR_SETS, normalizeAvatar, resolveAvatar } from "@/lib/avatars";

const mapping = [
  ["mcp", "Yuki", "yuki"], ["mcp", "Ani", "ani"], ["mcp", "Jareth", "jareth"],
  ["mcp", "Karat", "karat"], ["mcp", "Mika", "mika"], ["mcp", "Nixie", "nixie"],
  ["mcp", "Benny", "benny"], ["mcp", "Valentine", "valentine"], ["mcp", "Asami", "asami"],
  ["external", "Muse", "muse"], ["external", "Grok Bot", "grokbot"],
] as const;
describe("approved default avatars", () => {
  it.each(mapping)("maps %s %s to %s and resolves both accepted forms", (tab, label, id) => {
    const stored = `preset:${id}`, path = `/avatars/${id}.webp`;
    expect(defaultAvatarForStart(tab, label)).toBe(stored);
    for (const value of [stored, path]) {
      expect(isDefaultAvatar(value)).toBe(true);
      expect(defaultAvatarPath(value)).toBe(path);
      expect(resolveAvatar(value)).toEqual({ kind: "url", src: path });
      expect(normalizeAvatar(value, "owner")).toBe(stored);
    }
  });
  it("covers exactly the nine companion labels and eleven ids", () => {
    expect(mapping.filter(([tab]) => tab === "mcp").map(([, label]) => label)).toEqual(MCP_COMPANIONS.map(p => p.label));
    expect(new Set(DEFAULT_AVATAR_IDS)).toEqual(new Set(mapping.map(([, , id]) => id)));
  });
  it.each(["API", "Yuki", "Muse", "Grok Bot"])("has no API default for %s", label => {
    expect(defaultAvatarForStart("openai", label)).toBeNull();
  });
  it.each([["mcp", "Custom MCP Server"], ["external", "Custom incoming agent"], ["mcp", "Grok Bot"], ["external", "Yuki"], ["mcp", "toString"]] as const)("has no default for %s %s", (tab, label) => {
    expect(defaultAvatarForStart(tab, label)).toBeNull();
  });
  it.each(["/avatars/other.webp", "/avatars/../x.webp", "//evil", "/avatars/ani.svg", "/avatars/ani.webp?x=1", "preset:other"])("rejects %s", value => {
    expect(isDefaultAvatar(value)).toBe(false);
    expect(resolveAvatar(value)).toBeNull();
    expect(() => normalizeAvatar(value, "owner")).toThrow();
  });
  it("keeps every SVG picker preset working and excludes the new defaults from its grids", () => {
    for (const set of AVATAR_SETS) for (const { id } of set.presets) {
      expect(resolveAvatar(`preset:${id}`)).toEqual({ kind: "url", src: `/avatars/${id}.svg` });
      expect(normalizeAvatar(`preset:${id}`, "owner")).toBe(`preset:${id}`);
      expect(DEFAULT_AVATAR_IDS).not.toContain(id);
    }
  });
});
