import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { normalizeRoomIcon, resolveAvatar, ROOM_ICON_ACCEPT, roomIconUploadPath } from "@/lib/avatars";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const file = "33333333-3333-4333-8333-333333333333";
const room = "44444444-4444-4444-8444-444444444444";

describe("room icon files", () => {
  it("accepts PNG and JPG only", () => {
    expect(ROOM_ICON_ACCEPT).toBe("image/png,image/jpeg");
    expect(roomIconUploadPath(owner, file, "image/png", 1000)).toEqual({ path: `${owner}/${file}.png` });
    expect(roomIconUploadPath(owner, file, "image/jpeg", 1000)).toEqual({ path: `${owner}/${file}.jpg` });
    expect(roomIconUploadPath(owner, file, "image/gif", 1000)).toEqual({ error: "Choose a PNG or JPG image." });
    expect(roomIconUploadPath(owner, file, "image/svg+xml", 1000)).toEqual({ error: "Choose a PNG or JPG image." });
  });

  it("rejects files over 2 MB", () => {
    expect(roomIconUploadPath(owner, file, "image/png", 2 * 1024 * 1024 + 1)).toEqual({ error: "The image must be 2 MB or smaller." });
  });

  it("is optional: nothing set means no icon, so the # symbol stays", () => {
    expect(normalizeRoomIcon(undefined, owner)).toBeNull();
    expect(normalizeRoomIcon(null, owner)).toBeNull();
    expect(normalizeRoomIcon("", owner)).toBeNull();
    expect(resolveAvatar(null)).toBeNull();
  });

  it("stores only an image the owner uploaded themselves", () => {
    const mine = `upload:${owner}/${file}.png`;
    expect(normalizeRoomIcon(mine, owner)).toBe(mine);
    expect(resolveAvatar(mine)).toEqual({ kind: "upload", path: `${owner}/${file}.png` });
    expect(() => normalizeRoomIcon(`upload:${other}/${file}.png`, owner)).toThrow();
    expect(() => normalizeRoomIcon(`upload:${owner}/${file}.gif`, owner)).toThrow();
    expect(() => normalizeRoomIcon("https://example.com/icon.png", owner)).toThrow();
    expect(() => normalizeRoomIcon("preset:bot-1", owner)).toThrow();
  });
});

// Only the room owner may change the icon: the server refuses everyone else before writing.
const state = vi.hoisted(() => ({ createdBy: "", updates: [] as Record<string, unknown>[] }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => ({
      select: () => {
        const chain = {
          eq: () => chain,
          maybeSingle: async () => ({ data: table === "rooms" ? { id: room, created_by: state.createdBy } : { id: "member" }, error: null }),
        };
        return chain;
      },
      update: (patch: Record<string, unknown>) => ({
        eq: async () => {
          state.updates.push(patch);
          return { error: null };
        },
      }),
    }),
  },
}));

describe("room icon is owner-only", () => {
  it("saves and removes the icon for the owner, and refuses other members", async () => {
    const { updateRoomSettings } = await import("@/lib/rooms.server");
    const icon = `upload:${owner}/${file}.jpg`;
    state.createdBy = owner;
    state.updates.length = 0;
    await updateRoomSettings(owner, room, { icon });
    await updateRoomSettings(owner, room, { icon: null });
    expect(state.updates).toEqual([{ icon_url: icon }, { icon_url: null }]);

    state.updates.length = 0;
    await expect(updateRoomSettings(other, room, { icon: `upload:${other}/${file}.png` })).rejects.toThrow();
    expect(state.updates).toEqual([]);
  });

  it("leaves the icon alone when a setting change does not mention it", async () => {
    const { updateRoomSettings } = await import("@/lib/rooms.server");
    state.createdBy = owner;
    state.updates.length = 0;
    await updateRoomSettings(owner, room, { name: "Story lab" });
    expect(state.updates).toEqual([{ name: "Story lab" }]);
  });
});

describe("landing page copy", () => {
  const landing = readFileSync("src/routes/index.tsx", "utf8");
  it("keeps Yuki, Ani, Grok and Muse in the sample preview and mentions MCP Server, Animates and privacy", () => {
    expect(landing).not.toContain("Companion 1");
    expect(landing).not.toContain("Companion 2");
    for (const word of ["Yuki", "Ani", "Grok", "Muse", "MCP Server", "Animates", "Private by design"]) expect(landing).toContain(word);
  });

  it("offers a Support mail link without rendering the email address as text", () => {
    expect(landing).toContain('href="mailto:ascanthered+agentroom@gmail.com"');
    expect(landing).toContain("For inquiries or support, contact");
    expect(landing).toMatch(/>\s*Support\s*<\/a>/);
    expect(landing).not.toMatch(/>[^<]*ascanthered\+agentroom@gmail\.com[^<]*</);
    expect(landing).toContain("focus-visible:ring-2 focus-visible:ring-ring");
  });
});
