import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildRoomSummaryPrompt,
  canSummarize,
  clipTranscript,
  localRoomRecap,
  pickSummaryAgent,
  promptForCopy,
  SUMMARY_SECTIONS,
  summaryFilename,
} from "@/lib/summary";

const messages = [
  { senderName: "Gin", senderKind: "user", body: "What should we get Red?" },
  { senderName: "AgentRoom", senderKind: "system", body: "Yuki was added to the room." },
  { senderName: "Yuki", senderKind: "agent", body: "She loves tea. We agreed on a tea set." },
  { senderName: "Grok", senderKind: "agent", body: "Which shop delivers before Friday?" },
];
const notes = [{ title: "Budget", body: "Max 50 euro", authorName: "Gin" }];

describe("who may write a summary", () => {
  const yuki = { id: "1", connector: "mcp_remote" };
  const puk = { id: "2", connector: "external" };
  const grok = { id: "3", connector: "openai_compatible" };
  const other = { id: "4", connector: "openai_compatible" };

  it("never a Remote MCP or incoming agent", () => {
    expect(canSummarize(yuki)).toBe(false);
    expect(canSummarize(puk)).toBe(false);
    expect(canSummarize(grok)).toBe(true);
  });

  it("prefers an API agent in the room, then any saved API agent, else nobody", () => {
    expect(pickSummaryAgent([yuki, grok], [other], true)).toBe(grok);
    expect(pickSummaryAgent([yuki, puk], [yuki, other], true)).toBe(other);
    expect(pickSummaryAgent([yuki, puk], [yuki], true)).toBeNull();
  });

  it("never sends a room's content to a guest's own API agent", () => {
    // A member who does not own the room: only an API agent already in the room may write.
    expect(pickSummaryAgent([yuki, puk], [other], false)).toBeNull();
    expect(pickSummaryAgent([], [other], false)).toBeNull();
    expect(pickSummaryAgent([yuki, grok], [other], false)).toBe(grok);
  });

  it("lets only the room owner fall back to their own API agents", () => {
    const source = readFileSync("src/lib/summary.server.ts", "utf8");
    expect(source).toContain("pickSummaryAgent(inRoom ?? [], own, isOwner)");
    expect(source).toContain("const isOwner = isRoomOwner(room, userId)");
    expect(source).toContain("if (!agent && !isOwner) return NO_ROOM_AGENT");
  });
});

describe("the summary prompt", () => {
  it("asks for the three sections and includes messages and Blackboard notes, without system notices", () => {
    const prompt = buildRoomSummaryPrompt({ roomName: "Gift lab", messages, notes });
    for (const section of SUMMARY_SECTIONS) expect(prompt.system).toContain(`## ${section}`);
    expect(prompt.user).toContain("Room: Gift lab");
    expect(prompt.user).toContain("## Budget (by Gin)\nMax 50 euro");
    expect(prompt.user).toContain("Gin: What should we get Red?");
    expect(prompt.user).not.toContain("was added to the room");
    expect(promptForCopy(prompt)).toContain(prompt.user);
  });

  it("keeps the newest lines when a transcript is too long", () => {
    const clipped = clipTranscript(["one", "two", "three"], 10);
    expect(clipped).toBe("(1 earlier entries left out)\ntwo\nthree");
  });
});

describe("the recap shown when no API agent is available", () => {
  it("is deterministic and has the three sections", () => {
    const recap = localRoomRecap({ roomName: "Gift lab", messages, notes });
    expect(recap).toBe(localRoomRecap({ roomName: "Gift lab", messages, notes }));
    expect(recap).toContain("# Recap of Gift lab");
    for (const section of SUMMARY_SECTIONS) expect(recap).toContain(`## ${section}`);
    expect(recap).toContain("- 3 messages from Gin (1), Yuki (1), Grok (1).");
    expect(recap).toContain("- Blackboard — Budget: Max 50 euro");
    expect(recap).toContain("- Yuki: She loves tea. We agreed on a tea set.");
    expect(recap).toContain("- Grok: Which shop delivers before Friday?");
    expect(recap).not.toContain("was added to the room");
  });

  it("says so plainly when there is nothing to report", () => {
    const recap = localRoomRecap({ roomName: "Empty", messages: [], notes: [] });
    expect(recap).toContain("- No messages yet.");
    expect(recap).toContain("## What was decided\nNothing recorded.");
    expect(recap).toContain("## What is still open\nNothing recorded.");
  });

  it("names the download after the room and the day", () => {
    expect(summaryFilename("gift-lab", new Date("2026-12-23T12:00:00Z"))).toBe("gift-lab-summary-2026-12-23.txt");
  });
});
