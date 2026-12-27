import { describe, expect, it } from "vitest";
import { avatarSetFor, avatarUploadPath, initials, normalizeAvatar, resolveAvatar } from "@/lib/avatars";
import { canAgentOverwriteNote, canEditNote, canRemoveMember, canToggleAgent, isRoomOwner, oauthCallbackUrl } from "@/lib/permissions";
import { isRunStale } from "@/lib/turns";

const me = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const file = "33333333-3333-4333-8333-333333333333";

describe("room owner permissions", () => {
  it("treats the room's creator as its owner", () => {
    expect(isRoomOwner({ created_by: me }, me)).toBe(true);
    expect(isRoomOwner({ created_by: other }, me)).toBe(false);
  });

  it("lets members edit only their own notes, and the owner any note", () => {
    expect(canEditNote({ author_user_id: me }, me, false)).toBe(true);
    expect(canEditNote({ author_user_id: other }, me, false)).toBe(false);
    expect(canEditNote({ author_user_id: null }, me, false)).toBe(false); // written by an agent
    expect(canEditNote({ author_user_id: other }, me, true)).toBe(true);
    expect(canEditNote({ author_user_id: null }, me, true)).toBe(true);
  });

  it("lets only the owner remove others, and members only leave", () => {
    expect(canRemoveMember({ user_id: other }, me, true)).toBe(true);
    expect(canRemoveMember({ user_id: null }, me, true)).toBe(true);
    expect(canRemoveMember({ user_id: other }, me, false)).toBe(false);
    expect(canRemoveMember({ user_id: null }, me, false)).toBe(false);
    expect(canRemoveMember({ user_id: me }, me, false)).toBe(true);
    // The owner leaves the conversation only while inside it; an observing owner has nothing to leave.
    expect(canRemoveMember({ user_id: me, in_room: true }, me, true)).toBe(true);
    expect(canRemoveMember({ user_id: me, in_room: false }, me, true)).toBe(false);
  });
});

describe("stale agent runs", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  it("is stale after 10 minutes without a heartbeat", () => {
    expect(isRunStale({ heartbeat_at: "2026-12-22T11:49:59Z", created_at: "2026-12-22T11:00:00Z" }, now)).toBe(true);
    expect(isRunStale({ heartbeat_at: "2026-12-22T11:50:01Z", created_at: "2026-12-22T11:00:00Z" }, now)).toBe(false);
  });
  it("falls back to the start time when there is no heartbeat", () => {
    expect(isRunStale({ heartbeat_at: null, created_at: "2026-12-22T11:49:00Z" }, now)).toBe(true);
    expect(isRunStale({ heartbeat_at: null, created_at: "2026-12-22T11:55:00Z" }, now)).toBe(false);
  });
});

describe("avatars", () => {
  it("accepts known presets and rejects unknown ones", () => {
    expect(normalizeAvatar("preset:companion-1", me)).toBe("preset:companion-1");
    expect(() => normalizeAvatar("preset:nope", me)).toThrow();
    expect(normalizeAvatar("", me)).toBeNull();
    expect(normalizeAvatar(null, me)).toBeNull();
  });
  it("accepts only public https image links", () => {
    expect(normalizeAvatar("https://example.com/a.png", me)).toBe("https://example.com/a.png");
    expect(() => normalizeAvatar("http://example.com/a.png", me)).toThrow();
    expect(() => normalizeAvatar("https://localhost/a.png", me)).toThrow();
    expect(() => normalizeAvatar("javascript:alert(1)", me)).toThrow();
  });
  it("accepts uploads only from the person's own folder", () => {
    expect(normalizeAvatar(`upload:${me}/${file}.png`, me)).toBe(`upload:${me}/${file}.png`);
    expect(() => normalizeAvatar(`upload:${other}/${file}.png`, me)).toThrow();
    expect(() => normalizeAvatar(`upload:${me}/../x.png`, me)).toThrow();
  });
  it("allows images up to 2 MB under <user id>/<uuid>.<ext>", () => {
    expect(avatarUploadPath(me, file, "image/png", 2 * 1024 * 1024)).toEqual({ path: `${me}/${file}.png` });
    expect(avatarUploadPath(me, file, "image/png", 2 * 1024 * 1024 + 1)).toHaveProperty("error");
    expect(avatarUploadPath(me, file, "image/svg+xml", 10)).toHaveProperty("error");
    expect(avatarUploadPath(me, file, "application/pdf", 10)).toHaveProperty("error");
  });
  it("resolves stored values, falling back to initials for anything unknown", () => {
    expect(resolveAvatar("preset:bot-3")).toEqual({ kind: "url", src: "/avatars/bot-3.svg" });
    expect(resolveAvatar(`upload:${me}/${file}.webp`)).toEqual({ kind: "upload", path: `${me}/${file}.webp` });
    expect(resolveAvatar("https://example.com/a.png")).toEqual({ kind: "url", src: "https://example.com/a.png" });
    expect(resolveAvatar("preset:gone")).toBeNull();
    expect(resolveAvatar("http://example.com/a.png")).toBeNull();
    expect(resolveAvatar(null)).toBeNull();
    expect(initials("Grok Advisor")).toBe("GA");
    expect(initials("yuki")).toBe("Y");
  });
  it("suggests a distinct set per kind of participant", () => {
    expect(avatarSetFor("user", null)).toBe("human");
    expect(avatarSetFor("agent", "companion")).toBe("companion");
    expect(avatarSetFor("agent", "advisor")).toBe("bot");
    expect(avatarSetFor("external", "specialist")).toBe("bot");
  });
});

describe("agents writing Blackboard notes", () => {
  const agent = { memberId: file };
  it("lets an agent update a note it wrote itself", () => {
    expect(canAgentOverwriteNote({ author_member_id: file }, agent)).toBe(true);
  });
  it("never lets an agent overwrite a human's note, even its sponsor's or the room owner's", () => {
    expect(canAgentOverwriteNote({ author_member_id: null }, agent)).toBe(false);
  });
  it("never lets an agent overwrite another agent's note", () => {
    expect(canAgentOverwriteNote({ author_member_id: other }, agent)).toBe(false);
  });
});

describe("switching agents on or off", () => {
  it("lets the room owner and the person who added the agent, and nobody else", () => {
    expect(canToggleAgent({ added_by: other }, me, true)).toBe(true);
    expect(canToggleAgent({ added_by: me }, me, false)).toBe(true);
    expect(canToggleAgent({ added_by: other }, me, false)).toBe(false);
    expect(canToggleAgent({ added_by: null }, me, false)).toBe(false);
  });
});

describe("agent sign-in return address", () => {
  it("returns only to this app's own address", () => {
    expect(oauthCallbackUrl("https://anybotchat.lovable.app", ["anybotchat.lovable.app"])).toBe(
      "https://anybotchat.lovable.app/api/public/mcp-oauth-callback",
    );
    expect(() => oauthCallbackUrl("https://evil.example", ["anybotchat.lovable.app"])).toThrow();
    expect(() => oauthCallbackUrl("not a url", ["anybotchat.lovable.app"])).toThrow();
    expect(() => oauthCallbackUrl("http://anybotchat.lovable.app", ["anybotchat.lovable.app"])).toThrow();
  });
});
