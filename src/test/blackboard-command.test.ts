import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, upsertBlackboardNote, runningGoalRound } = vi.hoisted(() => ({ from: vi.fn(), upsertBlackboardNote: vi.fn(), runningGoalRound: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/background.server", () => ({ runInBackground: vi.fn() }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn() }));
vi.mock("@/lib/parallel-schedule.server", () => ({ drawReleaseSchedule: vi.fn() }));
vi.mock("@/lib/crypto.server", () => ({ sha256Hex: vi.fn(), randomToken: vi.fn() }));
vi.mock("@/lib/orchestrator.server", () => ({
  runOrchestration: vi.fn(),
  upsertBlackboardNote,
  // No Sequential run is going in these rooms: every post is an ordinary message.
  externalPostEffectFor: vi.fn(async () => ({ kind: "trigger" })),
  finishExternalTurn: vi.fn(),
  continueSequentialRun: vi.fn(),
}));
vi.mock("@/lib/agent-only.server", () => ({ runningGoalRound, recordGoalSignal: vi.fn() }));

import { canAgentOverwriteNote } from "@/lib/permissions";
import { callTool, type Caller } from "@/lib/room-mcp.server";
import {
  buildRemoteDeltaPrompt,
  extractBlackboardCommand,
  extractPinnedNote,
  formatPushedBlackboard,
  isPushPending,
  REMOTE_BLACKBOARD_HINT,
  shortNoteTitle,
} from "@/lib/turns";

describe("the @blackboard: command", () => {
  it("multi-line: the first line is the title, the following lines are the note", () => {
    const note = extractBlackboardCommand("@blackboard: House rules\n- Be kind\n- Stay on topic", "Yuki");
    expect(note).toEqual({ title: "House rules", body: "- Be kind\n- Stay on topic", chat: "Pinned to Blackboard: House rules" });
  });

  it("single-line: the text is the note and its first short sentence the title", () => {
    const note = extractBlackboardCommand("@blackboard: Meeting moved to Friday 3pm.", "Yuki");
    expect(note).toEqual({ title: "Meeting moved to Friday 3pm", body: "Meeting moved to Friday 3pm.", chat: "Pinned to Blackboard: Meeting moved to Friday 3pm" });
  });

  it("single-line: a long text gets a short title cut at a word, the full text stays the note", () => {
    const text = "The gift for Red should be something handmade because she said last spring that bought things feel impersonal to her";
    const note = extractBlackboardCommand(`@blackboard: ${text}`, "Ani");
    expect(note?.body).toBe(text);
    expect(note?.title.length).toBeLessThanOrEqual(61);
    expect(note?.title.endsWith("…")).toBe(true);
    expect(text.startsWith(note?.title.slice(0, -1) ?? "x")).toBe(true);
  });

  it("falls back to Note by <Agent> when the text gives no usable title", () => {
    expect(shortNoteTitle("***", "Ani")).toBe("Note by Ani");
    expect(extractBlackboardCommand("@blackboard: ***", "Ani")?.title).toBe("Note by Ani");
  });

  it("mixed chat and command: the chat text stays, the command block leaves, a compact line marks the pin", () => {
    const note = extractBlackboardCommand("Good idea, I'll write that down.\n\n@blackboard: Budget\nMax 50 euro\nNo gift cards", "Grok");
    expect(note?.title).toBe("Budget");
    expect(note?.body).toBe("Max 50 euro\nNo gift cards");
    expect(note?.chat).toBe("Good idea, I'll write that down.\n\nPinned to Blackboard: Budget");
    expect(note?.chat).not.toContain("@blackboard");
  });

  it("an @end line closes the note so chat text can follow it", () => {
    const note = extractBlackboardCommand("@blackboard: Budget\nMax 50 euro\n@end\nShall we vote?", "Grok");
    expect(note?.body).toBe("Max 50 euro");
    expect(note?.chat).toBe("Shall we vote?\n\nPinned to Blackboard: Budget");
  });

  it("is case-insensitive, and only counts at the start of a line", () => {
    expect(extractBlackboardCommand("  @Blackboard: Plan\nStep one", "Yuki")?.title).toBe("Plan");
    expect(extractBlackboardCommand("you can use @blackboard: to pin things", "Yuki")).toBeNull();
    expect(extractBlackboardCommand("@blackboard:", "Yuki")).toBeNull();
    expect(extractBlackboardCommand("just chatting", "Yuki")).toBeNull();
  });

  it("keeps [BLACKBOARD: Title]...[/BLACKBOARD] working alongside, and never pins an ordinary reply", () => {
    const marker = extractPinnedNote("Done.\n[BLACKBOARD: Rules]Be kind[/BLACKBOARD]", "Yuki");
    expect(marker).toEqual({ title: "Rules", body: "Be kind", chat: "Done." });
    expect(extractPinnedNote("@blackboard: Rules\nBe kind", "Yuki")?.title).toBe("Rules");
    expect(extractPinnedNote("A perfectly ordinary reply.", "Yuki")).toBeNull();
    // Only when a human asked this remote agent for a note does the reply itself become the note.
    expect(extractPinnedNote("A perfectly ordinary reply.", "Yuki", true)?.title).toBe("Yuki's note");
  });

  it("remote prompts carry the @blackboard hint only when asked, and nothing standing", () => {
    const input = { roomName: "Lab", hasSpoken: true, messages: [{ sender_name: "Gin", body: "hello" }] };
    expect(buildRemoteDeltaPrompt(input)).toBe("[Room: Lab]\nGin: hello");
    expect(buildRemoteDeltaPrompt({ ...input, blackboardRequested: true })).toBe(`[Room: Lab]\nGin: hello\n${REMOTE_BLACKBOARD_HINT}`);
    expect(REMOTE_BLACKBOARD_HINT).toBe("(To pin a note on the Blackboard, start a line with @blackboard: Title followed by the note.)");
  });
});

describe("@blackboard: from an incoming agent posting through the room endpoint", () => {
  const roomId = "11111111-1111-4111-8111-111111111111";
  const caller: Caller = { type: "room", tokenId: "token-1", roomId, memberId: "seat-1", name: "Muse", role: "specialist", sponsorId: "human-1" };
  let inserted: Record<string, unknown> | null;

  beforeEach(() => {
    vi.resetAllMocks();
    inserted = null;
    upsertBlackboardNote.mockResolvedValue("note-1");
    runningGoalRound.mockResolvedValue(null);
    from.mockImplementation((table: string) => {
      const chain = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        insert: vi.fn((row: Record<string, unknown>) => {
          if (table === "messages") inserted = row;
          return chain;
        }),
        single: vi.fn().mockResolvedValue({ data: { id: "msg-1", created_at: "2026-12-23T10:00:00Z" }, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: [] }),
      };
      return chain;
    });
  });

  it("pins the note under the posting agent's own seat and name, whatever its role", async () => {
    const result = await callTool(caller, "post_room_message", { body: "Noted!\n@blackboard: Shortlist\nA scarf\nA book" });
    expect(upsertBlackboardNote).toHaveBeenCalledWith(roomId, "seat-1", "Muse", "Shortlist", "A scarf\nA book");
    expect(inserted?.["body"]).toBe("Noted!\n\nPinned to Blackboard: Shortlist");
    expect(result).toMatchObject({ posted: true, pinned_note: "Shortlist" });
  });

  it("shows a compact line instead of an empty message when the message was only the command", async () => {
    await callTool(caller, "post_room_message", { body: "@blackboard: Red likes tea" });
    expect(upsertBlackboardNote).toHaveBeenCalledWith(roomId, "seat-1", "Muse", "Red likes tea", "Red likes tea");
    expect(inserted?.["body"]).toBe("Pinned to Blackboard: Red likes tea");
  });

  it("posts an ordinary message untouched and pins nothing", async () => {
    await callTool(caller, "post_room_message", { body: "Hello everyone" });
    expect(upsertBlackboardNote).not.toHaveBeenCalled();
    expect(inserted?.["body"]).toBe("Hello everyone");
  });

  it("permissions: an agent overwrites only a note it wrote itself, never a same-title note by someone else", () => {
    expect(canAgentOverwriteNote({ author_member_id: "seat-1" }, { memberId: "seat-1" })).toBe(true);
    expect(canAgentOverwriteNote({ author_member_id: "seat-2" }, { memberId: "seat-1" })).toBe(false);
    expect(canAgentOverwriteNote({ author_member_id: null }, { memberId: "seat-1" })).toBe(false);
  });
});

describe("Push blackboard", () => {
  it("is owed once per push per agent", () => {
    expect(isPushPending(null, null)).toBe(false);
    expect(isPushPending("2026-12-23T10:00:00Z", null)).toBe(true);
    expect(isPushPending("2026-12-23T10:00:00Z", "2026-12-23T09:00:00Z")).toBe(true);
    expect(isPushPending("2026-12-23T10:00:00Z", "2026-12-23T10:00:05Z")).toBe(false);
  });

  it("puts the full Blackboard in a remote prompt only on the pushed turn", () => {
    const notes = [{ title: "Goal", body: "Find the right gift for Red", author_name: "Gin" }];
    const base = { roomName: "Lab", hasSpoken: true, messages: [{ sender_name: "Gin", body: "hi" }], updatedNoteTitles: ["Goal"] };
    const ordinary = buildRemoteDeltaPrompt(base);
    expect(ordinary).toBe("[Room: Lab]\nGin: hi\n(Blackboard updated: Goal)");
    expect(ordinary).not.toContain("Find the right gift");
    const pushed = buildRemoteDeltaPrompt({ ...base, extraLines: [formatPushedBlackboard(notes, "Gin")] });
    expect(pushed).toContain("(Blackboard pushed by Gin. Full content:)");
    expect(pushed).toContain("## Goal (by Gin)\nFind the right gift for Red");
  });
});
