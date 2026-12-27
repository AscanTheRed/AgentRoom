import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { waitForMessages } from "@/lib/listening";
import { agentReadable, humanOnlyNotice, triggersAgents, turnModeNotice } from "@/lib/notices";
import { countNonHumanStreak } from "@/lib/turns";

const read = (path: string) => readFileSync(path, "utf8");

describe("turn mode notices", () => {
  it("uses the agreed wording for every mode", () => {
    expect(turnModeNotice("parallel")).toBe(
      "Turn mode set to Parallel — from now on, messages are sent to all agents in parallel, so they won't see each other's replies before answering.",
    );
    expect(turnModeNotice("sequential")).toBe("Turn mode set to Sequential — from now on, agents reply one after another in room order, each reading previous replies first.");
    expect(turnModeNotice("mentioned")).toBe("Turn mode set to Mentioned only — from now on, only agents directly @mentioned will reply.");
    expect(turnModeNotice("auto")).toBe("Turn mode set to ✨ Natural — from now on, the Room Orchestrator picks one agent, or a natural sequence of agents, to reply one after another.");
  });

  it("is saved as a system line flagged human-only", () => {
    expect(humanOnlyNotice("room-1", "x")).toEqual({ room_id: "room-1", sender_kind: "system", sender_name: "AgentRoom", body: "x", human_only: true });
  });

  it("is written only when the mode really changes, and never dispatched", () => {
    const rooms = read("src/lib/rooms.server.ts");
    const start = rooms.indexOf("export async function updateRoomSettings");
    const fn = rooms.slice(start, rooms.indexOf("\nexport ", start + 10));
    expect(fn).toContain("before.turn_mode !== patch.turn_mode");
    expect(fn).toContain("humanOnlyNotice(roomId, turnModeNotice(patch.turn_mode))");
    expect(fn).not.toContain("dispatchRoomWebhooks(");
    expect(fn).not.toContain("startOrchestration(");
  });
});

describe("human-only notices never reach agents", () => {
  const notice = { sender_kind: "system", human_only: true };

  it("triggers no agent turn, webhook or wake-up email", () => {
    expect(triggersAgents(notice)).toBe(false);
    // Even if one were ever saved under another sender kind, the flag alone stops it.
    expect(triggersAgents({ sender_kind: "user", human_only: true })).toBe(false);
    expect(triggersAgents({ sender_kind: "user", human_only: false })).toBe(true);
    expect(read("src/lib/webhooks.server.ts").match(/!triggersAgents\(message\)\) return/g)).toHaveLength(2);
    expect(read("src/lib/muse.server.ts")).toContain("!triggersAgents(message)) return;");
  });

  it("is dropped from anything handed to an agent", () => {
    const rows = [
      { id: 1, human_only: false },
      { id: 2, human_only: true },
    ];
    expect(agentReadable(rows)).toEqual([{ id: 1, human_only: false }]);
  });

  it("is filtered out of every query that reads messages for agents", () => {
    const filter = '.eq("human_only", false)';
    const count = (path: string) => read(path).split(filter).length - 1;
    // read_room_messages and wait_for_messages
    expect(count("src/lib/room-mcp.server.ts")).toBe(2);
    expect(read("src/lib/room-mcp.server.ts").match(/agentReadable\(/g)).toHaveLength(2);
    // API agent prompts and MCP Server prompts
    expect(count("src/lib/orchestrator.server.ts")).toBe(2);
    // the anti-loop streak (two reads) and the recent context sent with a webhook
    expect(count("src/lib/webhooks.server.ts")).toBe(3);
    // summaries written by agents, and the Room Orchestrator's own context
    expect(count("src/lib/summary.server.ts")).toBe(1);
    expect(count("src/lib/auto-mode.server.ts")).toBe(1);
  });

  it("does not count toward the anti-loop streak", () => {
    expect(countNonHumanStreak(["user", "agent", "system", "agent"])).toBe(2);
  });

  it("alone neither ends a wait nor is returned by wait_for_messages", async () => {
    // The room holds only a human-only notice after message 5: the agent-side read skips it.
    const stored = [{ seq: 6, sender_member_id: null, human_only: true }];
    let clock = 0;
    const result = await waitForMessages({
      sinceId: 5,
      timeoutSeconds: 2,
      selfMemberId: "me",
      latestId: async () => 6,
      fetchAfter: async (seq) => agentReadable(stored.filter((m) => m.seq > seq)),
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    expect(result).toEqual({ messages: [], nextSinceId: 5, timedOut: true });
  });
});
