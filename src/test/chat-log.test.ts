import { describe, expect, it } from "vitest";
import {
  chatLogSlug,
  formatRoomChatLog,
  roomChatLogFilename,
} from "@/lib/chat-log";

const exportedAt = new Date("2026-12-23T13:08:09.123Z");

describe("room chat logs", () => {
  it("formats a UTF-8 transcript with its header, roles, timestamps and complete messages", () => {
    const text = formatRoomChatLog({
      roomName: "Research café",
      exportedAt,
      messages: [
        {
          createdAt: "2026-12-23T12:00:00.000Z",
          senderName: "Alice",
          senderKind: "user",
          senderRole: null,
          body: "Hello 👋\nPlease keep both lines.",
        },
        {
          createdAt: "2026-12-23T12:01:02.000Z",
          senderName: "Yuki",
          senderKind: "agent",
          senderRole: "companion",
          body: "もちろん。",
        },
        {
          createdAt: "2026-12-23T12:02:00.000Z",
          senderName: "AgentRoom",
          senderKind: "system",
          senderRole: null,
          body: "The agent could not be reached.",
        },
      ],
    });

    expect(text).toContain("AgentRoom chat log\nRoom: Research café\nExported: 2026-12-23 13:08:09 UTC\nMessages: 3");
    expect(text).toContain("2026-12-23 12:00:00 UTC · Alice (Human)\nHello 👋\nPlease keep both lines.");
    expect(text).toContain("2026-12-23 12:01:02 UTC · Yuki (Companion)\nもちろん。");
    expect(text).toContain("2026-12-23 12:02:00 UTC · AgentRoom (System)\nThe agent could not be reached.");
    expect(text.endsWith("\n")).toBe(true);
  });

  it("keeps messages in the supplied chronological order and exports an empty room cleanly", () => {
    const empty = formatRoomChatLog({ roomName: "Empty", messages: [], exportedAt });
    expect(empty).toContain("Messages: 0\n\nNo messages yet.");

    const ordered = formatRoomChatLog({
      roomName: "Ordered",
      exportedAt,
      messages: [
        { createdAt: "2026-12-23T10:00:00Z", senderName: "First", senderKind: "user", senderRole: null, body: "one" },
        { createdAt: "2026-12-23T11:00:00Z", senderName: "Second", senderKind: "external", senderRole: null, body: "two" },
      ],
    });
    expect(ordered.indexOf("one")).toBeLessThan(ordered.indexOf("two"));
    expect(ordered).toContain("Second (Incoming agent)");
  });
});

describe("chat log filenames", () => {
  it("sanitizes room names into readable, dated slugs", () => {
    expect(roomChatLogFilename("  Research Café & Plans!  ", exportedAt)).toBe("research-cafe-plans-chat-log-2026-12-23.txt");
    expect(roomChatLogFilename("***", exportedAt)).toBe("room-chat-log-2026-12-23.txt");
  });

  it("collapses repeated separators, strips accents and limits long slugs", () => {
    expect(chatLogSlug("Crème---brûlée   /   été")).toBe("creme-brulee-ete");
    expect(chatLogSlug(` ${"a".repeat(100)} `)).toHaveLength(60);
    expect(chatLogSlug("", "untitled")).toBe("untitled");
  });
});
