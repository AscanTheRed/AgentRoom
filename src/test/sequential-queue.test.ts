import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, rpc, background, askRemoteMcp, callOpenAiCompatible, sendTemplateEmail, decideAutoPlan } = vi.hoisted(() => ({
  decideAutoPlan: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  background: [] as { label: string; task: () => Promise<unknown> }[],
  askRemoteMcp: vi.fn(),
  callOpenAiCompatible: vi.fn(),
  sendTemplateEmail: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from, rpc } }));
vi.mock("@/lib/background.server", () => ({ runInBackground: (label: string, task: () => Promise<unknown>) => void background.push({ label, task }) }));
vi.mock("@/lib/mcp-client.server", () => ({ askRemoteMcp }));
vi.mock("@/lib/mcp-oauth.server", () => ({ getAccessToken: vi.fn(async () => "token") }));
vi.mock("@/lib/openai-adapter.server", () => ({ callOpenAiCompatible, DEFAULT_BASE_URL: "https://api.example.com/v1" }));
vi.mock("@/lib/agent-secrets.server", () => ({ loadSecrets: vi.fn(async () => ({ apiKey: "key" })) }));
vi.mock("@/lib/crypto.server", () => ({ sha256Hex: vi.fn(), decryptJson: vi.fn(), randomToken: vi.fn() }));
vi.mock("@/lib/email-templates/send-email", () => ({ sendTemplateEmail }));
vi.mock("@/lib/agent-only.server", () => ({ runningGoalRound: vi.fn(async () => null), recordGoalSignal: vi.fn() }));
vi.mock("@/lib/auto-mode.server", () => ({ decideAutoReplies: vi.fn(async () => []), decideAutoPlan }));

import { mentionedWaitVerdict, SEQUENTIAL_RUN_GRACE_MS, sequentialWaitVerdict, waitForMessages, waitRule, type SequentialRunState, type SequentialWaitRow } from "@/lib/listening";
import { MUSE_WAKE_BODY, MUSE_WAKE_SUBJECT } from "@/lib/muse";
import { advanceRun, finishExternalTurn, startOrchestration, sweepExpiredExternalTurns } from "@/lib/orchestrator.server";
import { callTool, type Caller } from "@/lib/room-mcp.server";
import { decryptJson } from "@/lib/crypto.server";
import { MENTION_AN_AGENT_NOTICE, needsMentionNotice } from "@/lib/notices";
import { sendMessage } from "@/lib/rooms.server";
import {
  decideNextTurn,
  EXTERNAL_TURN_TIMEOUT_MS,
  externalPostEffect,
  externalTurnOpen,
  formatExternalTurnId,
  isQueuedTurnMode,
  mentionedOnlyRoom,
  mentionedSelection,
  openExternalTurnId,
  parseExternalTurnId,
  planTurns,
  sequentialQueue,
  skipsSequentialTurn,
  takesPlannedTurn,
  TURN_CLAIM_MS,
} from "@/lib/turns";
import { dispatchRoomWebhooks, nonHumanStreak, releaseSequentialTurn } from "@/lib/webhooks.server";

const read = (path: string) => readFileSync(path, "utf8");
const T0 = Date.parse("2026-12-24T10:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();

// ---------------------------------------------------------------- pure rules

describe("Sequential queue: who takes part", () => {
  const puk = { memberId: "m-puk", name: "PUK" };
  const yuki = { memberId: "m-yuki", name: "Yuki" };
  const romeo = { memberId: "m-romeo", name: "Romeo" };
  const ani = { memberId: "m-ani", name: "Ani" };
  const order = [puk, yuki, romeo, ani]; // webhook, MCP server, Muse, API: the saved room order

  it("applies to group rooms in Sequential and ✨ Natural, never to 1:1 or agent-only rooms or other modes", () => {
    for (const mode of ["sequential", "auto"]) {
      expect(isQueuedTurnMode(mode)).toBe(true);
      expect(sequentialQueue({ turn_mode: mode, room_type: "human", kind: "group" })).toBe(true);
      expect(sequentialQueue({ turn_mode: mode, room_type: "human", kind: "direct" })).toBe(false);
      expect(sequentialQueue({ turn_mode: mode, room_type: "agent_only", kind: "group" })).toBe(false);
    }
    for (const mode of ["parallel", "mentioned"]) {
      expect(isQueuedTurnMode(mode)).toBe(false);
      expect(sequentialQueue({ turn_mode: mode, room_type: "human", kind: "group" })).toBe(false);
    }
    expect(sequentialQueue(null)).toBe(false);
  });

  it("plans a turn for incoming agents only in a Sequential queue", () => {
    for (const connector of ["openai_compatible", "mcp_remote", "external"]) expect(takesPlannedTurn(true, connector)).toBe(true);
    expect(takesPlannedTurn(false, "external")).toBe(false);
    expect(takesPlannedTurn(false, "mcp_remote")).toBe(true);
    expect(takesPlannedTurn(false, "openai_compatible")).toBe(true);
  });

  it("skips a turn only for a webhook set to @mentions whose agent the message does not mention", () => {
    const hook = { webhookUrl: "https://puk.example.com/hook", webhookTrigger: "mention", isMuse: false };
    expect(skipsSequentialTurn(hook, false)).toBe(true);
    expect(skipsSequentialTurn(hook, true)).toBe(false);
    expect(skipsSequentialTurn({ ...hook, webhookTrigger: "all" }, false)).toBe(false);
    expect(skipsSequentialTurn({ ...hook, isMuse: true }, false)).toBe(false);
    expect(skipsSequentialTurn({ ...hook, webhookUrl: null }, false)).toBe(false);
    expect(skipsSequentialTurn(null, false)).toBe(false);
  });

  it("keeps the saved room order across webhook, MCP server, Muse and API agents", () => {
    expect(planTurns("sequential", order, [], 1).turns).toEqual([puk, yuki, romeo, ani]);
    // @mentions do not change the queue.
    expect(planTurns("sequential", order, ["m-ani"], 1).turns).toEqual([puk, yuki, romeo, ani]);
  });

  it("counts incoming agents in Max rounds: one round lets all four speak once, two rounds twice, in room order", () => {
    expect(planTurns("sequential", order, [], 1).turns).toEqual(order);
    expect(planTurns("sequential", [yuki, romeo, ani, puk], [], 2).turns).toEqual([yuki, romeo, ani, puk, yuki, romeo, ani, puk]);
    // The room order cycles for every round.
    expect(planTurns("sequential", [puk, ani], [], 3).turns.map((t) => t.name)).toEqual(["PUK", "Ani", "PUK", "Ani", "PUK", "Ani"]);
  });
});

describe("Sequential queue: waiting for an incoming agent's turn", () => {
  const run = { status: "running", cancelRequested: false, parallel: false, plannedMemberIds: ["m-puk", "m-yuki", "m-romeo"], turnsUsed: 0 };

  it("waits for the incoming agent while its turn is open, for 60 seconds and not 3 minutes", () => {
    expect(EXTERNAL_TURN_TIMEOUT_MS).toBe(60_000);
    expect(TURN_CLAIM_MS).toBe(180_000);
    const waiting = { ...run, nextTurn: 1, claimedUntil: at(60_000), externalTurnStartedAt: at(0) };
    expect(decideNextTurn(waiting, T0 + 1)).toEqual({ action: "wait", external: { memberId: "m-puk", turnIndex: 0 } });
    expect(decideNextTurn(waiting, T0 + 59_999)).toEqual({ action: "wait", external: { memberId: "m-puk", turnIndex: 0 } });
    expect(externalTurnOpen(at(0), T0 + 59_999)).toBe(true);
    expect(externalTurnOpen(at(0), T0 + 60_000)).toBe(false);
  });

  it("ends the turn after 60 seconds without a post, then hands the next agent its turn", () => {
    const waiting = { ...run, nextTurn: 1, claimedUntil: at(60_000), externalTurnStartedAt: at(0) };
    expect(decideNextTurn(waiting, T0 + 60_000)).toEqual({ action: "timeout_external", turnIndex: 0 });
    // Once the turn is ended (by the post or the timeout) the run moves on at once.
    expect(decideNextTurn({ ...run, nextTurn: 1, turnsUsed: 1, claimedUntil: null, externalTurnStartedAt: null }, T0 + 60_001)).toEqual({ action: "run", memberId: "m-yuki", turnIndex: 1 });
  });

  it("keeps Stop and finished runs ahead of any waiting", () => {
    const waiting = { ...run, nextTurn: 1, claimedUntil: at(60_000), externalTurnStartedAt: at(0) };
    expect(decideNextTurn({ ...waiting, cancelRequested: true }, T0 + 1)).toEqual({ action: "close", status: "stopped" });
    expect(decideNextTurn({ ...waiting, status: "stopped" }, T0 + 1)).toEqual({ action: "finished" });
  });

  it("leaves called agents' turns exactly as before", () => {
    expect(decideNextTurn({ ...run, nextTurn: 2, turnsUsed: 1, claimedUntil: at(1000) }, T0)).toEqual({ action: "wait" });
    expect(decideNextTurn({ ...run, nextTurn: 2, turnsUsed: 1, claimedUntil: at(-1) }, T0)).toEqual({ action: "run", memberId: "m-romeo", turnIndex: 2 });
  });
});

describe("Sequential queue: what an incoming agent's post does", () => {
  const open = { id: "run-1", planned_member_ids: ["m-puk", "m-yuki", "m-romeo"], next_turn: 1, external_turn_started_at: at(0) };

  it("ends the agent's own open turn", () => {
    expect(externalPostEffect([open], "m-puk", T0 + 35_000)).toEqual({ kind: "completes", runId: "run-1", turnIndex: 0 });
  });

  it("stores an out-of-turn post without touching the run", () => {
    // Romeo posts while it is PUK's turn.
    expect(externalPostEffect([open], "m-romeo", T0 + 5_000)).toEqual({ kind: "out_of_turn", runId: "run-1" });
  });

  it("treats a post after the 60 seconds as late, even when nobody has moved the run on yet", () => {
    expect(externalPostEffect([open], "m-puk", T0 + 60_000)).toEqual({ kind: "out_of_turn", runId: "run-1" });
  });

  it("never lets a late post end the next agent's turn", () => {
    // PUK timed out; the run is now waiting for Romeo (turn 2). PUK's late post arrives.
    const romeosTurn = { ...open, next_turn: 3, external_turn_started_at: at(70_000) };
    expect(externalPostEffect([romeosTurn], "m-puk", T0 + 75_000)).toEqual({ kind: "out_of_turn", runId: "run-1" });
    // And a called agent's turn (no incoming turn open) is not ended by anybody's post.
    expect(externalPostEffect([{ ...open, next_turn: 2, external_turn_started_at: null }], "m-puk", T0 + 75_000)).toEqual({ kind: "out_of_turn", runId: "run-1" });
  });

  it("is an ordinary new message when no running queue involves the agent", () => {
    expect(externalPostEffect([], "m-puk", T0)).toEqual({ kind: "trigger" });
    expect(externalPostEffect([{ ...open, planned_member_ids: ["m-yuki", "m-ani"] }], "m-puk", T0)).toEqual({ kind: "trigger" });
  });
});

describe("turn_id: naming an incoming agent's turn", () => {
  const open = { id: "run-1", planned_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-puk"], next_turn: 1, external_turn_started_at: at(0) };

  it("is the run and the turn's index, and reads back to the same pair", () => {
    expect(formatExternalTurnId("run-1", 0)).toBe("run-1:0");
    expect(formatExternalTurnId("6f1c2f0e-8a52-4d5e-9b0a-2f6c2b1d9e11", 7)).toBe("6f1c2f0e-8a52-4d5e-9b0a-2f6c2b1d9e11:7");
    expect(parseExternalTurnId("run-1:0")).toEqual({ runId: "run-1", turnIndex: 0 });
    expect(parseExternalTurnId(formatExternalTurnId("6f1c2f0e-8a52-4d5e-9b0a-2f6c2b1d9e11", 7))).toEqual({ runId: "6f1c2f0e-8a52-4d5e-9b0a-2f6c2b1d9e11", turnIndex: 7 });
  });

  it("reads nothing out of anything else", () => {
    for (const bad of ["", "run-1", "run-1:", ":3", "run-1:-1", "run-1:1.5", "run-1:x", " run-1:0", "run-1:0 ", "run-1:99999999999", null, undefined]) expect(parseExternalTurnId(bad)).toBeNull();
  });

  it("names the turn that is open for the agent, and nothing when none is", () => {
    expect(openExternalTurnId([open], "m-puk", T0 + 10_000)).toBe("run-1:0");
    expect(openExternalTurnId([open], "m-romeo", T0 + 10_000)).toBeNull();
    expect(openExternalTurnId([open], "m-puk", T0 + 60_000)).toBeNull();
    expect(openExternalTurnId([{ ...open, external_turn_started_at: null }], "m-puk", T0)).toBeNull();
    expect(openExternalTurnId([], "m-puk", T0)).toBeNull();
    // PUK's second turn in the same run has its own identifier.
    expect(openExternalTurnId([{ ...open, next_turn: 4, external_turn_started_at: at(200_000) }], "m-puk", T0 + 201_000)).toBe("run-1:3");
  });

  it("a matching turn_id ends exactly that turn", () => {
    expect(externalPostEffect([open], "m-puk", T0 + 35_000, "run-1:0")).toEqual({ kind: "completes", runId: "run-1", turnIndex: 0 });
  });

  it("a turn_id that is expired, already ended, for another turn or unreadable is stale and ends nothing", () => {
    // Expired, nobody has moved the run on yet.
    expect(externalPostEffect([open], "m-puk", T0 + 60_000, "run-1:0")).toEqual({ kind: "stale", runId: "run-1" });
    // A NEWER turn is open for the same agent: the old identifier must not end it.
    const second = { ...open, next_turn: 4, external_turn_started_at: at(200_000) };
    expect(externalPostEffect([second], "m-puk", T0 + 201_000, "run-1:0")).toEqual({ kind: "stale", runId: "run-1" });
    expect(externalPostEffect([second], "m-puk", T0 + 201_000, "run-1:3")).toEqual({ kind: "completes", runId: "run-1", turnIndex: 3 });
    // Another agent's turn, a run that is gone, and text that is no identifier.
    expect(externalPostEffect([open], "m-romeo", T0 + 1_000, "run-1:0")).toEqual({ kind: "stale", runId: "run-1" });
    expect(externalPostEffect([open], "m-puk", T0 + 1_000, "run-old:0")).toEqual({ kind: "stale", runId: null });
    expect(externalPostEffect([], "m-puk", T0, "run-1:0")).toEqual({ kind: "stale", runId: null });
    expect(externalPostEffect([open], "m-puk", T0 + 1_000, "nonsense")).toEqual({ kind: "stale", runId: null });
  });

  it("without a turn_id every post is judged exactly as before", () => {
    expect(externalPostEffect([open], "m-puk", T0 + 35_000)).toEqual({ kind: "completes", runId: "run-1", turnIndex: 0 });
    expect(externalPostEffect([open], "m-puk", T0 + 35_000, undefined)).toEqual({ kind: "completes", runId: "run-1", turnIndex: 0 });
    expect(externalPostEffect([open], "m-puk", T0 + 35_000, null)).toEqual({ kind: "completes", runId: "run-1", turnIndex: 0 });
    expect(externalPostEffect([open], "m-romeo", T0 + 5_000)).toEqual({ kind: "out_of_turn", runId: "run-1" });
    expect(externalPostEffect([open], "m-puk", T0 + 60_000)).toEqual({ kind: "out_of_turn", runId: "run-1" });
    expect(externalPostEffect([], "m-puk", T0)).toEqual({ kind: "trigger" });
  });
});

describe("wait_for_messages in a Sequential room", () => {
  const planned = ["m-puk", "m-yuki", "m-romeo", "m-ani"];
  const state = (over: Partial<SequentialRunState> = {}): SequentialRunState => ({ turn_mode: "sequential", status: "running", cancel_requested: false, planned_member_ids: planned, next_turn: 0, external_turn_started_at: null, ...over });
  const trigger = (run: SequentialRunState | null, over: Partial<SequentialWaitRow> = {}): SequentialWaitRow => ({ sender_kind: "user", mention_member_ids: [], created_at: at(0), trigger_run: run, reply_run: null, ...over });
  const reply = (run: SequentialRunState): SequentialWaitRow => ({ sender_kind: "agent", mention_member_ids: [], created_at: at(0), trigger_run: null, reply_run: run });

  it("holds the triggering message until the queue reaches the listener", () => {
    expect(sequentialWaitVerdict(trigger(state({ next_turn: 0 })), "m-romeo", T0)).toBe("pending");
    expect(sequentialWaitVerdict(trigger(state({ next_turn: 1, external_turn_started_at: at(0) })), "m-romeo", T0)).toBe("pending");
    expect(sequentialWaitVerdict(trigger(state({ next_turn: 2 })), "m-romeo", T0)).toBe("pending");
    // A mention does not let it jump the queue.
    expect(sequentialWaitVerdict(trigger(state({ next_turn: 1 }), { mention_member_ids: ["m-romeo"] }), "m-romeo", T0)).toBe("pending");
  });

  it("delivers it the moment the listener's turn starts, with zero delay", () => {
    const started = T0 + 41_000;
    const turn = state({ next_turn: 3, external_turn_started_at: new Date(started).toISOString() });
    expect(sequentialWaitVerdict(trigger(turn), "m-romeo", started)).toBe("deliver");
    // No release schedule and no random number is involved in the Sequential rule.
    const rule = read("src/lib/listening.ts");
    const body = rule.slice(rule.indexOf("export function sequentialWaitVerdict"), rule.indexOf("/**\n * Which rule a room's waits follow"));
    expect(body).not.toMatch(/release|random|delay/i);
  });

  it("skips the message for a listener cut by Max turns, and when the run ended or was stopped first", () => {
    const cut = state({ planned_member_ids: ["m-puk", "m-yuki"], next_turn: 1 });
    expect(sequentialWaitVerdict(trigger(cut), "m-romeo", T0)).toBe("skip");
    expect(sequentialWaitVerdict(trigger(cut, { mention_member_ids: ["m-romeo"] }), "m-romeo", T0)).toBe("skip");
    expect(sequentialWaitVerdict(trigger(state({ next_turn: 1, status: "stopped" })), "m-romeo", T0)).toBe("skip");
    expect(sequentialWaitVerdict(trigger(state({ next_turn: 1, cancel_requested: true })), "m-romeo", T0)).toBe("skip");
    expect(sequentialWaitVerdict(trigger(state({ next_turn: 2, status: "failed" })), "m-romeo", T0)).toBe("skip");
  });

  it("still hands the message to a listener that comes back after its turn was reached", () => {
    expect(sequentialWaitVerdict(trigger(state({ next_turn: 4, status: "done" })), "m-romeo", T0 + 300_000)).toBe("deliver");
  });

  it("hands earlier replies over on the listener's open turn, and does not wake it for later ones", () => {
    const before = state({ next_turn: 2 });
    expect(sequentialWaitVerdict(reply(before), "m-romeo", T0)).toBe("pending");
    const open = state({ next_turn: 3, external_turn_started_at: at(40_000) });
    expect(sequentialWaitVerdict(reply(open), "m-romeo", T0 + 40_000)).toBe("deliver");
    // After its last turn: Ani's reply does not wake Romeo again.
    expect(sequentialWaitVerdict(reply(state({ next_turn: 4 })), "m-romeo", T0 + 80_000)).toBe("skip");
    expect(sequentialWaitVerdict(reply(state({ next_turn: 4, status: "done" })), "m-romeo", T0 + 80_000)).toBe("skip");
    // Not in the queue at all: never woken by the run's replies.
    expect(sequentialWaitVerdict(reply(state({ planned_member_ids: ["m-puk", "m-yuki"], next_turn: 2 })), "m-romeo", T0)).toBe("skip");
  });

  it("holds replies for a listener that has another turn coming when the queue cycles", () => {
    const cycle = state({ planned_member_ids: ["m-romeo", "m-ani", "m-romeo"], next_turn: 2 });
    expect(sequentialWaitVerdict(reply(cycle), "m-romeo", T0)).toBe("pending");
    expect(sequentialWaitVerdict(reply({ ...cycle, next_turn: 3, external_turn_started_at: at(20_000) }), "m-romeo", T0 + 20_000)).toBe("deliver");
  });

  it("never holds a message for ever when no run is created for it", () => {
    expect(sequentialWaitVerdict(trigger(null), "m-romeo", T0 + 1000)).toBe("pending");
    expect(sequentialWaitVerdict(trigger(null), "m-romeo", T0 + SEQUENTIAL_RUN_GRACE_MS)).toBe("skip");
    expect(sequentialWaitVerdict(trigger(null, { mention_member_ids: ["m-romeo"] }), "m-romeo", T0 + SEQUENTIAL_RUN_GRACE_MS)).toBe("deliver");
    // A room notice that belongs to no run is handed over as before.
    expect(sequentialWaitVerdict(trigger(null, { sender_kind: "system" }), "m-romeo", T0)).toBe("deliver");
    // A run that is not a Sequential one (the room was in another mode) follows no queue.
    expect(sequentialWaitVerdict(trigger(state({ turn_mode: "parallel" })), "m-romeo", T0)).toBe("deliver");
  });

  it("loses nothing: the listener gets the message and every earlier reply, in order, when its turn arrives", async () => {
    let clock = T0;
    const run = state({ next_turn: 1, external_turn_started_at: at(0) });
    const rows = [
      { seq: 10, sender_member_id: "m-gin", ...trigger(run) },
      { seq: 11, sender_member_id: "m-puk", ...reply(run), sender_kind: "external" },
    ];
    const wait = (timeoutSeconds: number, sinceId: number) =>
      waitForMessages({
        sinceId,
        timeoutSeconds,
        selfMemberId: "m-romeo",
        latestId: async () => 9,
        fetchAfter: async (seq) => rows.filter((r) => r.seq > seq),
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
          // Yuki answers, then the run reaches Romeo's turn.
          if (clock >= T0 + 4000 && rows.length === 2) {
            rows.push({ seq: 12, sender_member_id: "m-yuki", ...reply(run) });
            Object.assign(run, { next_turn: 3, external_turn_started_at: new Date(clock).toISOString() });
          }
        },
        verdict: (row) => sequentialWaitVerdict(row, "m-romeo", clock),
      });
    // Before its turn nothing is delivered and the cursor stays before the triggering message.
    const early = await wait(2, 9);
    expect(early).toEqual({ messages: [], nextSinceId: 9, timedOut: true });
    const woken = await wait(20, early.nextSinceId);
    expect(woken.messages.map((m) => m.seq)).toEqual([10, 11, 12]);
    expect(woken.nextSinceId).toBe(12);
    // Woken at the turn itself, not later: the turn started on the poll that delivered it.
    expect(clock).toBe(Date.parse(run.external_turn_started_at ?? ""));
  });

  it("uses the Sequential rule only for a Sequential queue; the other modes keep theirs", () => {
    expect(waitRule({ turn_mode: "sequential", room_type: "human", kind: "group" })).toBe("sequential");
    expect(waitRule({ turn_mode: "sequential", room_type: "human", kind: "direct" })).toBe("plain");
    expect(waitRule({ turn_mode: "sequential", room_type: "agent_only", kind: "group" })).toBe("plain");
    expect(waitRule({ turn_mode: "parallel", room_type: "human", kind: "group" })).toBe("parallel");
    // A ✨ Natural group room is the same queue; a 1:1 room keeps the Auto choice filter.
    expect(waitRule({ turn_mode: "auto", room_type: "human", kind: "group" })).toBe("sequential");
    expect(waitRule({ turn_mode: "auto", room_type: "human", kind: "direct" })).toBe("auto");
    expect(waitRule({ turn_mode: "auto", room_type: "agent_only", kind: "group" })).toBe("plain");
    expect(waitRule({ turn_mode: "mentioned", room_type: "human", kind: "group" })).toBe("mentioned");
  });

  it("holds and releases a listener in a ✨ Natural run exactly as in a Sequential one", () => {
    const state = (turn_mode: string, next_turn: number, open: boolean): SequentialRunState => ({ turn_mode, status: "running", cancel_requested: false, planned_member_ids: ["m-yuki", "m-romeo"], next_turn, external_turn_started_at: open ? at(0) : null });
    const trigger = (run: SequentialRunState): SequentialWaitRow => ({ sender_kind: "user", mention_member_ids: [], created_at: at(0), trigger_run: run, reply_run: null });
    for (const mode of ["sequential", "auto"]) {
      // Yuki is still answering: Romeo's turn is ahead, so the message is held, not skipped.
      expect(sequentialWaitVerdict(trigger(state(mode, 1, false)), "m-romeo", T0 + 1000)).toBe("pending");
      // The run reached Romeo: delivered at once.
      expect(sequentialWaitVerdict(trigger(state(mode, 2, true)), "m-romeo", T0 + 1000)).toBe("deliver");
      // An agent the orchestrator did not choose is not woken.
      expect(sequentialWaitVerdict(trigger(state(mode, 1, false)), "m-puk", T0 + 1000)).toBe("skip");
    }
    expect(read("src/lib/listening.ts")).toContain('if (run.turn_mode !== "sequential" && run.turn_mode !== "auto") return "deliver";');
  });
});

// ---------------------------------------------------------------- a small in-memory database

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let messageSelects: string[] = [];
let ids = 0;
const DEFAULTS: Record<string, () => Row> = {
  room_runs: () => ({ status: "running", cancel_requested: false, next_turn: 0, turns_used: 0, claimed_until: null, external_turn_started_at: null, finished_at: null, created_at: new Date().toISOString() }),
  messages: () => ({ human_only: false, mention_member_ids: [], auto_reply_member_ids: null, release_delays_ms: null, run_id: null, idempotency_key: null, sender_role: null, seq: (tables["messages"]?.length ?? 0) + 1, created_at: new Date().toISOString() }),
};

function query(name: string) {
  const rows = (tables[name] ??= []);
  let op: "select" | "update" | "insert" = "select";
  let patch: Row = {};
  let inserted: Row[] = [];
  let failed: { code: string } | null = null;
  let cap = Number.POSITIVE_INFINITY;
  const tests: ((r: Row) => boolean)[] = [];
  const sorts: { key: string; ascending: boolean; nullsFirst: boolean }[] = [];
  const cmp = (a: unknown, b: unknown) => (a === b ? 0 : (a as number | string) < (b as number | string) ? -1 : 1);
  const run = (): Row[] => {
    if (op === "insert") return inserted;
    const hit = rows.filter((r) => tests.every((t) => t(r)));
    if (op === "update") for (const r of hit) Object.assign(r, patch);
    for (const s of [...sorts].reverse()) {
      hit.sort((a, b) => {
        const x = a[s.key] ?? null;
        const y = b[s.key] ?? null;
        if (x === null || y === null) return x === y ? 0 : (x === null) === s.nullsFirst ? -1 : 1;
        return s.ascending ? cmp(x, y) : cmp(y, x);
      });
    }
    return hit.slice(0, cap);
  };
  const chain = {
    select: (fields?: string) => {
      if (name === "messages" && fields) messageSelects.push(fields);
      return chain;
    },
    order: (key: string, o: { ascending?: boolean; nullsFirst?: boolean } = {}) => (sorts.push({ key, ascending: o.ascending ?? true, nullsFirst: o.nullsFirst ?? false }), chain),
    limit: (n: number) => ((cap = n), chain),
    update: (p: Row) => ((op = "update"), (patch = p), chain),
    insert: (r: Row | Row[]) => {
      op = "insert";
      const list: Row[] = (Array.isArray(r) ? r : [r]).map((x) => ({ id: `${name}-${++ids}`, ...(DEFAULTS[name]?.() ?? {}), ...x }));
      // One run per triggering message, as in the real table.
      if (name === "room_runs" && list.some((x) => rows.some((old) => old["trigger_message_id"] === x["trigger_message_id"]))) failed = { code: "23505" };
      else rows.push(...(inserted = list));
      return chain;
    },
    eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
    neq: (k: string, v: unknown) => (tests.push((r) => r[k] !== v), chain),
    in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), chain),
    is: (k: string, v: unknown) => (tests.push((r) => (r[k] ?? null) === v), chain),
    not: (k: string, _is: string, v: unknown) => (tests.push((r) => (r[k] ?? null) !== v), chain),
    gt: (k: string, v: unknown) => (tests.push((r) => cmp(r[k], v) > 0), chain),
    lte: (k: string, v: unknown) => (tests.push((r) => cmp(r[k], v) <= 0), chain),
    ilike: () => chain,
    maybeSingle: async () => ({ data: failed ? null : (run()[0] ?? null), error: failed }),
    single: async () => ({ data: failed ? null : (run()[0] ?? null), error: failed }),
    then: (resolve: (v: unknown) => void) => resolve({ data: failed ? null : run(), error: failed }),
  };
  return chain;
}

function finishTurn(run: Row, external: boolean) {
  const total = (run["planned_member_ids"] as string[]).length;
  run["turns_used"] = (run["turns_used"] as number) + 1;
  run["claimed_until"] = null;
  if (external) run["external_turn_started_at"] = null;
  run["active_member_ids"] = [];
  if ((run["next_turn"] as number) >= total && (run["turns_used"] as number) >= total) run["status"] = "done";
}

/** RedChat as it is saved: PUK (webhook), Yuki (MCP server), Romeo (Muse), Ani (API), in that room order. */
function redChat(room: Row = {}) {
  ids = 0;
  messageSelects = [];
  background.length = 0;
  tables = {
    rooms: [{ id: "r1", name: "RedChat", kind: "group", room_type: "human", turn_mode: "sequential", max_auto_turns: 1, blackboard_pushed_at: null, blackboard_pushed_by_name: null, created_by: "gin", ...room }],
    room_members: [
      { id: "m-gin", room_id: "r1", kind: "user", user_id: "gin", agent_id: null, display_name: "Red", enabled: true, sort_order: null, created_at: at(-9000), blackboard_push_delivered_at: null },
      // Saved out of creation order on purpose: only sort_order decides.
      { id: "m-ani", room_id: "r1", kind: "agent", agent_id: "a-ani", display_name: "Ani", enabled: true, sort_order: 3, created_at: at(-8000), blackboard_push_delivered_at: null },
      { id: "m-romeo", room_id: "r1", kind: "agent", agent_id: "a-romeo", display_name: "Romeo", enabled: true, sort_order: 2, created_at: at(-7000), blackboard_push_delivered_at: null },
      { id: "m-yuki", room_id: "r1", kind: "agent", agent_id: "a-yuki", display_name: "Yuki", enabled: true, sort_order: 1, created_at: at(-6000), blackboard_push_delivered_at: null },
      { id: "m-puk", room_id: "r1", kind: "agent", agent_id: "a-puk", display_name: "PUK", enabled: true, sort_order: 0, created_at: at(-5000), blackboard_push_delivered_at: null },
    ],
    agents: [
      { id: "a-puk", name: "PUK", role: "specialist", connector: "external", status: "connected", owner_id: "gin" },
      { id: "a-yuki", name: "Yuki", role: "companion", connector: "mcp_remote", status: "connected", mcp_url: "https://yuki.example.com/mcp", owner_id: "gin" },
      { id: "a-romeo", name: "Romeo", role: "companion", connector: "external", status: "connected", owner_id: "gin" },
      { id: "a-ani", name: "Ani", role: "companion", connector: "openai_compatible", status: "connected", model: "gpt", base_url: null, system_prompt: null, owner_id: "gin" },
    ],
    agent_mcp_tokens: [
      { agent_id: "a-puk", webhook_url: "https://puk.example.com/hook", webhook_secret_enc: null, webhook_trigger: "all", token_revoked_at: null, is_muse: false, muse_email: null, last_listen_at: null, wake_sent_at: null },
      { agent_id: "a-romeo", webhook_url: null, webhook_secret_enc: null, webhook_trigger: "all", token_revoked_at: null, is_muse: true, muse_email: "romeo@muse.ai", last_listen_at: null, wake_sent_at: null },
    ],
    room_mcp_tokens: [],
    messages: [],
    room_runs: [],
    blackboard_notes: [],
    agent_only_rounds: [],
  };
  from.mockImplementation(query);
  rpc.mockImplementation(async (fn: string, args: Row) => {
    const run = tables["room_runs"]?.find((r) => r["id"] === args["p_run_id"] && r["status"] === "running");
    if (fn === "finish_run_turn" && run) finishTurn(run, false);
    if (fn === "finish_external_turn") {
      const open = run && run["next_turn"] === (args["p_turn_index"] as number) + 1 && run["external_turn_started_at"] !== null;
      if (run && open) finishTurn(run, true);
      return { data: Boolean(open), error: null };
    }
    return { data: null, error: null };
  });
  for (const mock of [askRemoteMcp, callOpenAiCompatible, sendTemplateEmail]) mock.mockClear();
  vi.mocked(decryptJson).mockReset();
  askRemoteMcp.mockResolvedValue("Yuki's reply");
  callOpenAiCompatible.mockResolvedValue({ text: "Ani's reply" });
  sendTemplateEmail.mockResolvedValue(undefined);
  decideAutoPlan.mockReset();
  decideAutoPlan.mockResolvedValue({ memberIds: [], together: false });
}

/** The real Room Orchestrator code, running on the in-memory tables above. */
const realAutoMode = () => vi.importActual<typeof import("@/lib/auto-mode.server")>("@/lib/auto-mode.server");
const token = (agentId: string) => tables["agent_mcp_tokens"]?.find((t) => t["agent_id"] === agentId) as Row;

const hooks = () => vi.mocked(fetch).mock.calls;
const run = () => tables["room_runs"]?.[0] as Row;
const said = () => (tables["messages"] ?? []).map((m) => `${String(m["sender_name"])}: ${String(m["body"])}`);
const puk: Caller = { type: "agent", agentId: "a-puk", name: "PUK", role: "specialist", sponsorId: "gin" };
const romeo: Caller = { type: "agent", agentId: "a-romeo", name: "Romeo", role: "companion", sponsorId: "gin" };

/** Red writes a message; the room then plans the replies, as the open room does. */
async function redWrites(body = "Hello everyone") {
  const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body }).select().single();
  const messageId = String(data?.["id"]);
  await dispatchRoomWebhooks("r1", messageId);
  const { runId } = await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId);
  return { messageId, runId: runId ?? "" };
}

describe("a Sequential run with webhook, MCP server, Muse and API agents", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    redChat();
  });

  it("plans every enabled agent in the saved room order, and nobody is told when the message is saved", async () => {
    await redWrites();
    expect(run()["planned_member_ids"]).toEqual(["m-puk", "m-yuki", "m-romeo", "m-ani"]);
    expect(run()["active_member_ids"]).toEqual(["m-puk"]);
    expect(run()["parallel"]).toBe(false);
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
  });

  it("counts Max rounds across incoming agents: one round is four turns, two rounds are eight", async () => {
    await redWrites();
    expect(run()).toMatchObject({ planned_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-ani"], max_turns: 4 });
    redChat({ max_auto_turns: 2 });
    const { runId } = await redWrites();
    expect(run()).toMatchObject({ planned_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-ani", "m-puk", "m-yuki", "m-romeo", "m-ani"], max_turns: 8 });
    // The queue still hands out one turn at a time, in that order.
    expect(await advanceRun(runId)).toBe("external");
    await callTool(puk, "post_room_message", { body: "PUK's reply" });
    expect(await advanceRun(runId)).toBe("ran");
    expect(said()).toEqual(["Red: Hello everyone", "PUK: PUK's reply", "Yuki: Yuki's reply"]);
    expect(run()["status"]).toBe("running");
  });

  it("scales the anti-loop limit with the room's agents: an incoming agent's message still starts replies after five agent messages in a row", async () => {
    // Max rounds 2 with 4 enabled agents allows 8 agent messages in a row, not 2.
    redChat({ turn_mode: "mentioned", max_auto_turns: 2 });
    for (let i = 0; i < 4; i++) await query("messages").insert({ room_id: "r1", sender_kind: "agent", sender_member_id: "m-ani", sender_name: "Ani", body: `reply ${i}`, human_only: false, created_at: at(-4000 + i) });
    await callTool(puk, "post_room_message", { body: "@Yuki @Ani fifth in a row" });
    await background.find((b) => b.label === "agent-to-agent run")?.task();
    // Three turns are left before the limit of eight (five agent messages so far).
    expect(run()["planned_member_ids"]).toHaveLength(2);
  });

  it("counts the whole run of agent messages, so a limit above twelve still closes", async () => {
    // Max rounds 5 with 4 enabled agents allows 20 agent messages in a row.
    redChat({ turn_mode: "parallel", max_auto_turns: 5 });
    await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "go", human_only: false, created_at: at(-6000) });
    for (let i = 0; i < 19; i++) await query("messages").insert({ room_id: "r1", sender_kind: "agent", sender_member_id: "m-ani", sender_name: "Ani", body: `reply ${i}`, human_only: false, created_at: at(-4000 + i) });
    const last = await query("messages").insert({ room_id: "r1", sender_kind: "agent", sender_member_id: "m-ani", sender_name: "Ani", body: "twentieth", human_only: false, created_at: at(-3000) }).select().single();
    expect(await nonHumanStreak("r1", String(last.data?.["created_at"]))).toBe(20);
    // The twentieth agent message in a row starts nothing more.
    await callTool(puk, "post_room_message", { body: "Twenty-first" });
    await background.find((b) => b.label === "agent-to-agent run")?.task();
    expect(tables["room_runs"] ?? []).toHaveLength(0);
  });

  it("leaves a webhook that only fires on @mentions out of every round, unless the message mentions its agent", async () => {
    token("a-puk")["webhook_trigger"] = "mention";
    await redWrites();
    expect(run()["planned_member_ids"]).toEqual(["m-yuki", "m-romeo", "m-ani"]);
    expect(run()["active_member_ids"]).toEqual(["m-yuki"]);

    redChat({ max_auto_turns: 2 });
    token("a-puk")["webhook_trigger"] = "mention";
    await redWrites();
    expect(run()["planned_member_ids"]).toEqual(["m-yuki", "m-romeo", "m-ani", "m-yuki", "m-romeo", "m-ani"]);

    // Mentioned in the text of the message that starts the run: it keeps its turn, in room order.
    redChat();
    token("a-puk")["webhook_trigger"] = "mention";
    await redWrites("@PUK what do you think?");
    expect(run()["planned_member_ids"]).toEqual(["m-puk", "m-yuki", "m-romeo", "m-ani"]);

    // Mentioned through the saved mention list.
    redChat();
    token("a-puk")["webhook_trigger"] = "mention";
    const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "hi", mention_member_ids: ["m-puk"] }).select().single();
    await startOrchestration({ kind: "user", userId: "gin" }, "r1", String(data?.["id"]));
    expect(run()["planned_member_ids"]).toEqual(["m-puk", "m-yuki", "m-romeo", "m-ani"]);
  });

  it("keeps the turn of webhooks set to every message, of listening agents without a webhook and of Muse agents", async () => {
    // PUK's webhook fires for every message: unchanged.
    await redWrites();
    expect(run()["planned_member_ids"]).toEqual(["m-puk", "m-yuki", "m-romeo", "m-ani"]);

    // A listening agent with no webhook, and a Muse (even with a mention-only webhook saved).
    redChat();
    Object.assign(token("a-puk"), { webhook_url: null, webhook_trigger: "mention" });
    Object.assign(token("a-romeo"), { webhook_url: "https://romeo.example.com/hook", webhook_trigger: "mention" });
    await redWrites();
    expect(run()["planned_member_ids"]).toEqual(["m-puk", "m-yuki", "m-romeo", "m-ani"]);

    // A revoked token's old settings decide nothing.
    redChat();
    Object.assign(token("a-puk"), { webhook_trigger: "mention", token_revoked_at: at(-1) });
    await redWrites();
    expect(run()["planned_member_ids"]).toEqual(["m-puk", "m-yuki", "m-romeo", "m-ani"]);
  });

  it("fires the webhook only when the run reaches that agent's turn, with the triggering message", async () => {
    const { messageId, runId } = await redWrites();
    expect(hooks()).toHaveLength(0);
    expect(await advanceRun(runId)).toBe("external");
    expect(hooks()).toHaveLength(1);
    const [url, init] = hooks()[0] ?? [];
    expect(String(url)).toBe("https://puk.example.com/hook");
    const payload = JSON.parse(String((init as RequestInit).body)) as { event: string; room_id: string; message: { id: string; sender_name: string; body: string }; mentioned: boolean };
    expect(payload).toMatchObject({ event: "room.message", room_id: "r1", room_name: "RedChat", mentioned: false, message: { id: messageId, sender_kind: "user", sender_name: "Red", body: "Hello everyone" } });
    // The run is waiting for PUK, shown as the one replying, for at most 60 seconds.
    expect(run()["active_member_ids"]).toEqual(["m-puk"]);
    expect(run()["external_turn_started_at"]).toBe(at(0));
    expect(run()["claimed_until"]).toBe(at(60_000));
    // Asking again while waiting calls nobody and sends nothing twice.
    expect(await advanceRun(runId)).toBe("external");
    expect(hooks()).toHaveLength(1);
    expect(askRemoteMcp).not.toHaveBeenCalled();
  });

  it("a post on the agent's turn ends that turn and the next agent goes at once, with no competing run", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 35_000);
    const result = (await callTool(puk, "post_room_message", { body: "PUK's reply" })) as { posted: boolean };
    expect(result.posted).toBe(true);
    expect(run()).toMatchObject({ turns_used: 1, next_turn: 1, external_turn_started_at: null, claimed_until: null, status: "running" });
    // The post belongs to the run it answered: it starts no run of its own and announces nothing.
    expect(tables["room_runs"]).toHaveLength(1);
    expect(tables["messages"]?.[1]).toMatchObject({ sender_name: "PUK", run_id: runId });
    expect(background.map((b) => b.label)).toEqual(["sequential run"]);
    expect(hooks()).toHaveLength(1);
    // Yuki is next, straight away.
    expect(await advanceRun(runId)).toBe("ran");
    expect(askRemoteMcp).toHaveBeenCalledTimes(1);
    expect(said()).toEqual(["Red: Hello everyone", "PUK: PUK's reply", "Yuki: Yuki's reply"]);
  });

  it("goes through the whole queue in order: webhook, MCP server, Muse, API", async () => {
    const { runId } = await redWrites();
    expect(await advanceRun(runId)).toBe("external"); // PUK's turn
    await callTool(puk, "post_room_message", { body: "PUK's reply" });
    expect(await advanceRun(runId)).toBe("ran"); // Yuki
    // Romeo is asleep: it gets its wake-up email when its turn comes, not before.
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    expect(await advanceRun(runId)).toBe("external"); // Romeo's turn
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect(sendTemplateEmail.mock.calls[0]?.slice(0, 2)).toEqual(["muse-wake", "romeo@muse.ai"]);
    expect([MUSE_WAKE_SUBJECT, MUSE_WAKE_BODY]).toEqual(["AgentRoom wake-up", "New activity in AgentRoom."]);
    expect(hooks()).toHaveLength(1); // Romeo has no webhook; PUK is not told again
    expect(run()["active_member_ids"]).toEqual(["m-romeo"]);
    await callTool(romeo, "post_room_message", { body: "Romeo's reply" });
    expect(await advanceRun(runId)).toBe("ran"); // Ani
    expect(await advanceRun(runId)).toBe("finished");
    expect(run()).toMatchObject({ status: "done", turns_used: 4, next_turn: 4 });
    expect(said()).toEqual(["Red: Hello everyone", "PUK: PUK's reply", "Yuki: Yuki's reply", "Romeo: Romeo's reply", "Ani: Ani's reply"]);
  });

  it("moves on after 60 seconds without a post, and not a second earlier", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 59_999);
    expect(await advanceRun(runId)).toBe("external");
    expect(askRemoteMcp).not.toHaveBeenCalled();
    vi.setSystemTime(T0 + 60_000);
    expect(await advanceRun(runId)).toBe("ran");
    expect(askRemoteMcp).toHaveBeenCalledTimes(1);
    expect(run()).toMatchObject({ turns_used: 2, next_turn: 2, external_turn_started_at: null });
    expect(said()).toEqual(["Red: Hello everyone", "Yuki: Yuki's reply"]);
  });

  it("stores a late post without ending the next agent's turn", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId); // PUK's turn
    vi.setSystemTime(T0 + 61_000);
    await advanceRun(runId); // PUK timed out, Yuki answered
    expect(await advanceRun(runId)).toBe("external"); // Romeo's turn is open
    const before = { ...run() };
    const late = (await callTool(puk, "post_room_message", { body: "Sorry, I am late" })) as { posted: boolean };
    expect(late.posted).toBe(true);
    expect(said()).toContain("PUK: Sorry, I am late");
    // Romeo's turn is still open and nothing was counted twice.
    expect(run()).toMatchObject({ next_turn: before["next_turn"], turns_used: before["turns_used"], external_turn_started_at: before["external_turn_started_at"], active_member_ids: ["m-romeo"] });
    expect(tables["room_runs"]).toHaveLength(1);
    expect(await advanceRun(runId)).toBe("external");
    // Romeo then ends its own turn as usual.
    await callTool(romeo, "post_room_message", { body: "Romeo's reply" });
    expect(run()).toMatchObject({ turns_used: 3, next_turn: 3 });
  });

  it("treats a post after the 60 seconds as late even when nobody has moved the run on yet", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 90_000);
    await callTool(puk, "post_room_message", { body: "Too late" });
    // Stored as a late post; the call itself ends the timed-out turn, once, and the run is kept
    // moving in the background.
    expect(said()).toContain("PUK: Too late");
    expect(run()).toMatchObject({ turns_used: 1, next_turn: 1, external_turn_started_at: null });
    expect(background.map((b) => b.label)).toEqual(["sequential timeout sweep", "sequential run"]);
    expect(await advanceRun(runId)).toBe("ran"); // Yuki answers
    expect(run()).toMatchObject({ turns_used: 2, next_turn: 2 });
  });

  it("stores an out-of-turn post and two posts in one turn without advancing twice", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId); // PUK's turn
    await callTool(romeo, "post_room_message", { body: "Me first?" });
    expect(run()).toMatchObject({ turns_used: 0, next_turn: 1, active_member_ids: ["m-puk"] });
    await callTool(puk, "post_room_message", { body: "PUK's reply" });
    await callTool(puk, "post_room_message", { body: "One more thing" });
    expect(run()).toMatchObject({ turns_used: 1, next_turn: 1 });
    expect(tables["room_runs"]).toHaveLength(1);
    // The turn can be ended once only, whoever asks.
    expect(await finishExternalTurn(runId, 0)).toBe(false);
    expect(run()).toMatchObject({ turns_used: 1, next_turn: 1 });
    expect(said()).toEqual(["Red: Hello everyone", "Romeo: Me first?", "PUK: PUK's reply", "PUK: One more thing"]);
  });

  it("stops waiting when someone presses Stop", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    Object.assign(run(), { cancel_requested: true });
    expect(await advanceRun(runId)).toBe("finished");
    expect(run()["status"]).toBe("stopped");
    // A post after Stop is an ordinary message again: it ends nothing in the stopped run.
    await callTool(puk, "post_room_message", { body: "Anyone there?" });
    expect(run()).toMatchObject({ status: "stopped", turns_used: 0 });
  });

  it("an incoming agent's message outside any run still starts the room's replies, without itself in the queue", async () => {
    await callTool(puk, "post_room_message", { body: "Good morning" });
    expect(background.map((b) => b.label)).toEqual(["agent-to-agent run"]);
    await background[0]?.task();
    expect(run()["planned_member_ids"]).toEqual(["m-yuki", "m-romeo", "m-ani"]);
  });
});

describe("turn_id on a Sequential run's incoming turns", () => {
  const wait = (caller: Caller, sinceId = 0) => callTool(caller, "wait_for_messages", { since_id: sinceId, timeout_seconds: 0 }) as Promise<{ messages: { body: string }[]; turn_id?: string; timed_out: boolean }>;
  const payloads = () => hooks().map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    redChat();
  });

  it("puts turn_id in the webhook that announces the turn, next to the fields it always had", async () => {
    const { messageId, runId } = await redWrites();
    await advanceRun(runId);
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).toMatchObject({ event: "room.message", room_id: "r1", room_name: "RedChat", mentioned: false, turn_id: `${runId}:0`, message: { id: messageId, body: "Hello everyone" } });
    expect(payloads()[0]?.["turn_id"]).toBe(formatExternalTurnId(runId, 0));
  });

  it("leaves turn_id out of every webhook that announces no turn", async () => {
    redChat({ turn_mode: "mentioned" });
    const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "@PUK Hello" }).select().single();
    await dispatchRoomWebhooks("r1", String(data?.["id"]));
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).not.toHaveProperty("turn_id");
    expect(Object.keys(payloads()[0] ?? {})).toEqual(["event", "room_id", "room_name", "message", "mentioned", "recent_messages"]);
  });

  it("never puts turn_id or anything else in the Muse wake-up email", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    await callTool(puk, "post_room_message", { body: "PUK's reply" });
    await advanceRun(runId); // Yuki
    await advanceRun(runId); // Romeo's turn: asleep, so it is woken
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect(sendTemplateEmail.mock.calls[0]?.slice(0, 2)).toEqual(["muse-wake", "romeo@muse.ai"]);
    expect(JSON.stringify(sendTemplateEmail.mock.calls[0])).not.toContain(runId);
    expect(JSON.stringify(sendTemplateEmail.mock.calls[0])).not.toMatch(/turn_id|Hello everyone/);
    expect([MUSE_WAKE_SUBJECT, MUSE_WAKE_BODY]).toEqual(["AgentRoom wake-up", "New activity in AgentRoom."]);
    expect(read("src/lib/muse.server.ts")).not.toMatch(/turn_?id/i);
  });

  it("wait_for_messages names the open turn for the agent whose turn it is, and for nobody else", async () => {
    const { runId } = await redWrites();
    // Before the queue reaches anyone: no turn is open.
    expect(await wait(puk)).not.toHaveProperty("turn_id");
    await advanceRun(runId); // PUK's turn
    const mine = await wait(puk);
    expect(mine.turn_id).toBe(`${runId}:0`);
    expect(mine.messages.map((m) => m.body)).toEqual(["Hello everyone"]);
    expect(await wait(romeo)).not.toHaveProperty("turn_id");
    // Once PUK has posted, its turn is over and the field is gone.
    await callTool(puk, "post_room_message", { body: "PUK's reply", turn_id: mine.turn_id });
    expect(await wait(puk, 5)).not.toHaveProperty("turn_id");
    await advanceRun(runId); // Yuki
    await advanceRun(runId); // Romeo's turn
    expect((await wait(romeo)).turn_id).toBe(`${runId}:2`);
  });

  it("wait_for_messages carries no turn_id outside a Sequential queue", async () => {
    redChat({ turn_mode: "mentioned" });
    await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "@PUK Hello" });
    const result = await wait(puk);
    expect(result.messages).toHaveLength(1);
    expect(result).not.toHaveProperty("turn_id");
  });

  it("a post with the matching turn_id ends exactly that turn and the next agent goes", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 20_000);
    const result = (await callTool(puk, "post_room_message", { body: "PUK's reply", turn_id: `${runId}:0` })) as Record<string, unknown>;
    expect(result).toMatchObject({ posted: true });
    expect(result).not.toHaveProperty("stale_turn");
    expect(run()).toMatchObject({ turns_used: 1, next_turn: 1, external_turn_started_at: null, status: "running" });
    expect(tables["messages"]?.[1]).toMatchObject({ sender_name: "PUK", run_id: runId });
    expect(tables["room_runs"]).toHaveLength(1);
    expect(background.map((b) => b.label)).toEqual(["sequential run"]);
    expect(hooks()).toHaveLength(1);
    expect(await advanceRun(runId)).toBe("ran");
    expect(said()).toEqual(["Red: Hello everyone", "PUK: PUK's reply", "Yuki: Yuki's reply"]);
  });

  it("a late post with an expired turn_id is saved without ending the newer turn of the next agent", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId); // PUK's turn
    vi.setSystemTime(T0 + 61_000);
    await advanceRun(runId); // PUK timed out, Yuki answered
    expect(await advanceRun(runId)).toBe("external"); // Romeo's turn is open
    const before = { ...run() };
    background.length = 0;
    const sent = hooks().length;
    const late = (await callTool(puk, "post_room_message", { body: "Sorry, I am late", turn_id: `${runId}:0` })) as Record<string, unknown>;
    expect(late).toMatchObject({ posted: true, stale_turn: true });
    expect(said()).toContain("PUK: Sorry, I am late");
    expect(run()).toMatchObject({ next_turn: before["next_turn"], turns_used: before["turns_used"], external_turn_started_at: before["external_turn_started_at"], active_member_ids: ["m-romeo"], status: "running" });
    // No run of its own, nothing driven in the background, nobody told.
    expect(tables["room_runs"]).toHaveLength(1);
    expect(background).toHaveLength(0);
    expect(hooks()).toHaveLength(sent);
    expect(decideAutoPlan).not.toHaveBeenCalled();
    // Romeo's own turn still ends normally.
    await callTool(romeo, "post_room_message", { body: "Romeo's reply", turn_id: `${runId}:2` });
    expect(run()).toMatchObject({ turns_used: 3, next_turn: 3 });
  });

  it("an old turn_id never ends a newer turn that is open for the SAME agent", async () => {
    redChat({ max_auto_turns: 2 });
    Object.assign(token("a-romeo"), { token_revoked_at: at(-1) });
    (tables["room_members"] ?? []).find((m) => m["id"] === "m-romeo")!["enabled"] = false;
    const { runId } = await redWrites();
    expect(run()["planned_member_ids"]).toEqual(["m-puk", "m-yuki", "m-ani", "m-puk", "m-yuki", "m-ani"]);
    await advanceRun(runId); // PUK's first turn
    vi.setSystemTime(T0 + 61_000);
    expect(await advanceRun(runId)).toBe("ran"); // PUK timed out, Yuki
    expect(await advanceRun(runId)).toBe("ran"); // Ani
    expect(await advanceRun(runId)).toBe("external"); // PUK's second turn
    expect(run()).toMatchObject({ next_turn: 4, turns_used: 3 });
    background.length = 0;
    const late = (await callTool(puk, "post_room_message", { body: "My answer to round one", turn_id: `${runId}:0` })) as Record<string, unknown>;
    expect(late).toMatchObject({ posted: true, stale_turn: true });
    expect(run()).toMatchObject({ next_turn: 4, turns_used: 3, active_member_ids: ["m-puk"] });
    expect(run()["external_turn_started_at"]).not.toBeNull();
    expect(background).toHaveLength(0);
    // Without the identifier the same post would have ended the open turn, as it always did.
    const now = (await callTool(puk, "post_room_message", { body: "And round two", turn_id: `${runId}:3` })) as Record<string, unknown>;
    expect(now).not.toHaveProperty("stale_turn");
    expect(run()).toMatchObject({ next_turn: 4, turns_used: 4, external_turn_started_at: null });
  });

  it("a turn_id for a run that is over, or one that makes no sense, saves the message and starts nothing", async () => {
    for (const turnId of ["room_runs-99:0", "not a turn"]) {
      redChat();
      const result = (await callTool(puk, "post_room_message", { body: "Hello?", turn_id: turnId })) as Record<string, unknown>;
      expect(result).toMatchObject({ posted: true, stale_turn: true });
      expect(said()).toEqual(["PUK: Hello?"]);
      expect(tables["messages"]?.[0]).toMatchObject({ run_id: null });
      expect(background).toHaveLength(0);
      expect(tables["room_runs"]).toHaveLength(0);
      expect(hooks()).toHaveLength(0);
    }
  });

  it("a post without turn_id behaves exactly as before: on turn, out of turn and outside any run", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    await callTool(romeo, "post_room_message", { body: "Me first?" });
    expect(run()).toMatchObject({ turns_used: 0, next_turn: 1 });
    const result = (await callTool(puk, "post_room_message", { body: "PUK's reply" })) as Record<string, unknown>;
    expect(Object.keys(result)).toEqual(["posted", "id", "seq", "created_at"]);
    expect(run()).toMatchObject({ turns_used: 1, next_turn: 1 });
    // An empty turn_id counts as none.
    redChat();
    await callTool(puk, "post_room_message", { body: "Good morning", turn_id: "  " });
    expect(background.map((b) => b.label)).toEqual(["agent-to-agent run"]);
  });

  it("is offered as an optional field: at most 200 characters, never required", async () => {
    const mcp = read("src/lib/room-mcp.server.ts");
    expect(mcp).toContain("turn_id: z.string().trim().max(200).optional()");
    const { TOOLS } = await import("@/lib/room-mcp.server");
    const post = TOOLS.find((t) => t.name === "post_room_message");
    expect(post?.inputSchema).toMatchObject({ required: ["body"], properties: { turn_id: { type: "string", maxLength: 200 } } });
    await redWrites();
    await expect(callTool(puk, "post_room_message", { body: "x", turn_id: "a".repeat(201) })).rejects.toThrow();
  });
});

describe("recent_messages in room.message webhooks", () => {
  type RecentEntry = { id: string; seq: number; sender_kind: string; sender_name: string; body: string; created_at: string };
  type Payload = { event: string; room_id: string; room_name: string; mentioned: boolean; turn_id?: string; message: Record<string, unknown>; recent_messages: RecentEntry[] };
  const payloads = () => hooks().map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Payload);
  const historySelect = "id, seq, sender_kind, sender_name, body, created_at";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    redChat({ turn_mode: "mentioned" });
  });

  it("sends at most eight messages, oldest first and ending at the trigger, without human-only notices", async () => {
    for (let seq = 1; seq <= 10; seq++) {
      await query("messages").insert({
        id: `message-${seq}`,
        room_id: "r1",
        seq,
        sender_kind: "user",
        sender_member_id: "m-gin",
        sender_name: "Red",
        body: seq === 10 ? "x".repeat(1201) : `message ${seq}`,
        created_at: at(seq * 1000),
      });
    }
    await query("messages").insert({ id: "private-notice", room_id: "r1", seq: 11, sender_kind: "system", sender_name: "AgentRoom", body: "humans only", human_only: true, created_at: at(11_000) });
    await query("messages").insert({ id: "trigger", room_id: "r1", seq: 12, sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "@PUK latest", created_at: at(12_000) });

    await dispatchRoomWebhooks("r1", "trigger");

    expect(payloads()).toHaveLength(1);
    const recent = payloads()[0]?.recent_messages ?? [];
    expect(recent).toHaveLength(8);
    expect(recent.map((m) => m.id)).toEqual(["message-4", "message-5", "message-6", "message-7", "message-8", "message-9", "message-10", "trigger"]);
    expect(recent.at(-1)?.id).toBe("trigger");
    expect(recent.map((m) => m.seq)).toEqual([4, 5, 6, 7, 8, 9, 10, 12]);
    expect(recent.some((m) => m.id === "private-notice")).toBe(false);
    expect(recent.every((m) => !("human_only" in m))).toBe(true);
    expect(recent.find((m) => m.id === "message-10")?.body).toBe(`${"x".repeat(1200)}…`);
    expect(recent.find((m) => m.id === "message-4")?.body).toBe("message 4");
    expect(recent[0]).toEqual({ id: "message-4", seq: 4, sender_kind: "user", sender_name: "Red", body: "message 4", created_at: at(4000) });
  });

  it("reads history once for several targets and keeps the existing fields, turn_id and Authorization header", async () => {
    redChat({ turn_mode: "sequential" });
    Object.assign(token("a-puk"), { webhook_secret_enc: "encrypted" });
    vi.mocked(decryptJson).mockResolvedValue("hook-secret");
    const { messageId, runId } = await redWrites();
    await advanceRun(runId);

    expect(hooks()).toHaveLength(1);
    const [url, init] = hooks()[0] ?? [];
    expect(String(url)).toBe("https://puk.example.com/hook");
    expect(new Headers((init as RequestInit).headers).get("Content-Type")).toBe("application/json");
    expect(new Headers((init as RequestInit).headers).get("Authorization")).toBe("Bearer hook-secret");
    expect(payloads()[0]).toMatchObject({ event: "room.message", room_id: "r1", room_name: "RedChat", mentioned: false, turn_id: `${runId}:0`, message: { id: messageId, sender_kind: "user", sender_name: "Red", sender_role: null, body: "Hello everyone" } });
    expect(payloads()[0]?.recent_messages.map((m) => m.id)).toEqual([messageId]);

    // Two targets in one dispatch still share one history read and the same chronological entries.
    redChat({ turn_mode: "mentioned" });
    vi.mocked(fetch).mockClear();
    Object.assign(token("a-puk"), { webhook_secret_enc: "encrypted" });
    Object.assign(token("a-romeo"), { webhook_url: "https://romeo.example.com/hook", webhook_secret_enc: "encrypted", is_muse: false });
    vi.mocked(decryptJson).mockResolvedValue("hook-secret");
    await query("messages").insert({ id: "older", room_id: "r1", seq: 1, sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "older", created_at: at(-1000) });
    await query("messages").insert({ id: "trigger", room_id: "r1", seq: 2, sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "@everyone latest", created_at: at(0) });
    await dispatchRoomWebhooks("r1", "trigger");
    expect(hooks()).toHaveLength(2);
    expect(messageSelects.filter((fields) => fields === historySelect)).toHaveLength(1);
    for (const [index, payload] of payloads().entries()) {
      expect(payload.recent_messages.map((m) => m.id)).toEqual(["older", "trigger"]);
      expect(payload).not.toHaveProperty("turn_id");
      expect(new Headers((hooks()[index]?.[1] as RequestInit).headers).get("Authorization")).toBe("Bearer hook-secret");
    }
  });

  it("includes replies posted after the trigger in a later Sequential turn announcement", async () => {
    redChat({ turn_mode: "sequential", max_auto_turns: 2 });
    const { messageId, runId } = await redWrites();
    expect(run()["planned_member_ids"]).toHaveLength(8);
    await query("messages").insert([
      { id: "puk-round-1", room_id: "r1", seq: 2, sender_kind: "agent", sender_member_id: "m-puk", sender_name: "PUK", body: "PUK round 1", created_at: at(1000) },
      { id: "yuki-round-1", room_id: "r1", seq: 3, sender_kind: "agent", sender_member_id: "m-yuki", sender_name: "Yuki", body: "Yuki round 1", created_at: at(2000) },
      { id: "romeo-round-1", room_id: "r1", seq: 4, sender_kind: "agent", sender_member_id: "m-romeo", sender_name: "Romeo", body: "Romeo round 1", created_at: at(3000) },
      { id: "ani-round-1", room_id: "r1", seq: 5, sender_kind: "agent", sender_member_id: "m-ani", sender_name: "Ani", body: "Ani round 1", created_at: at(4000) },
      { id: "private-notice", room_id: "r1", seq: 6, sender_kind: "system", sender_member_id: null, sender_name: "AgentRoom", body: "humans only", human_only: true, created_at: at(5000) },
      { id: "yuki-round-2", room_id: "r1", seq: 7, sender_kind: "agent", sender_member_id: "m-yuki", sender_name: "Yuki", body: "Yuki round 2", created_at: at(6000) },
    ]);
    const turnId = `${runId}:5`;

    await releaseSequentialTurn("r1", messageId, "m-puk", turnId);

    expect(hooks()).toHaveLength(1);
    const payload = payloads()[0];
    expect(payload?.turn_id).toBe(turnId);
    expect(payload?.message).toMatchObject({ id: messageId, sender_name: "Red", body: "Hello everyone" });
    const recent = payload?.recent_messages ?? [];
    expect(recent.length).toBeLessThanOrEqual(8);
    expect(recent.map((m) => m.id)).toEqual([messageId, "puk-round-1", "yuki-round-1", "romeo-round-1", "ani-round-1", "yuki-round-2"]);
    expect(recent.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 7]);
    expect(recent.some((m) => m.id === "private-notice")).toBe(false);
    expect(recent.every((m) => !("human_only" in m))).toBe(true);
  });

  it("still delivers with an empty recent_messages array when the history read fails", async () => {
    await query("messages").insert({ id: "trigger", room_id: "r1", seq: 1, sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "@PUK latest", created_at: at(0) });
    from.mockImplementation((name: string) => {
      const chain = query(name);
      if (name !== "messages") return chain;
      const select = chain.select;
      return {
        ...chain,
        select: (fields?: string) => {
          if (fields !== historySelect) return select(fields);
          const failed = {
            eq: () => failed,
            lte: () => failed,
            order: () => failed,
            limit: () => failed,
            then: (resolve: (value: unknown) => void) => resolve({ data: null, error: { message: "read failed" } }),
          };
          return failed;
        },
      };
    });

    await dispatchRoomWebhooks("r1", "trigger");

    expect(hooks()).toHaveLength(1);
    expect(payloads()[0]?.recent_messages).toEqual([]);
    expect(payloads()[0]?.message).toMatchObject({ id: "trigger", body: "@PUK latest" });
  });
});

describe("timed-out turns move on with no room open in a browser", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    redChat();
  });

  it("ends an expired turn and produces the next agent's reply, from the server alone", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId); // PUK's turn; nobody asks again
    vi.setSystemTime(T0 + 60_000);
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 1 });
    // PUK's turn is over, Yuki has answered, and Romeo's turn is now open.
    expect(askRemoteMcp).toHaveBeenCalledTimes(1);
    expect(said()).toEqual(["Red: Hello everyone", "Yuki: Yuki's reply"]);
    expect(run()).toMatchObject({ turns_used: 2, next_turn: 3, active_member_ids: ["m-romeo"], status: "running" });
    expect(run()["external_turn_started_at"]).toBe(at(60_000));
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
  });

  it("finishes the whole queue through later sweeps when no incoming agent ever posts", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 60_000);
    await sweepExpiredExternalTurns();
    vi.setSystemTime(T0 + 120_000);
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 1 });
    expect(run()).toMatchObject({ status: "done", turns_used: 4, next_turn: 4 });
    expect(said()).toEqual(["Red: Hello everyone", "Yuki: Yuki's reply", "Ani: Ani's reply"]);
  });

  it("is idempotent: a second sweep, or one next to an open room, ends and calls nothing twice", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 60_000);
    const [a, b] = await Promise.all([sweepExpiredExternalTurns(), sweepExpiredExternalTurns()]);
    expect(a.advanced + b.advanced).toBe(1);
    expect(askRemoteMcp).toHaveBeenCalledTimes(1);
    expect(run()).toMatchObject({ turns_used: 2, next_turn: 3 });
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 0 });
    expect(askRemoteMcp).toHaveBeenCalledTimes(1);
    expect(said()).toEqual(["Red: Hello everyone", "Yuki: Yuki's reply"]);
  });

  it("drives nothing when someone else ended the turn first (finishExternalTurn returns false)", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 60_000);
    const real = rpc.getMockImplementation();
    const finishes: unknown[] = [];
    rpc.mockImplementation(async (fn: string, args: Row) => {
      if (fn !== "finish_external_turn") return real?.(fn, args);
      finishes.push(args);
      return { data: false, error: null }; // the open room's request won the race
    });
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 0 });
    expect(finishes).toEqual([{ p_run_id: runId, p_turn_index: 0 }]);
    expect(askRemoteMcp).not.toHaveBeenCalled();
    expect(run()).toMatchObject({ turns_used: 0, next_turn: 1 });
    expect(said()).toEqual(["Red: Hello everyone"]);
  });

  it("skips turns that have not timed out, stopped runs, finished runs and runs waiting for a called agent", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    rpc.mockClear();
    vi.setSystemTime(T0 + 59_999);
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 0 });
    expect(run()).toMatchObject({ turns_used: 0, next_turn: 1, external_turn_started_at: at(0) });

    vi.setSystemTime(T0 + 90_000);
    Object.assign(run(), { cancel_requested: true });
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 0 });
    expect(run()).toMatchObject({ turns_used: 0, next_turn: 1, external_turn_started_at: at(0) });
    Object.assign(run(), { cancel_requested: false, status: "failed" });
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 0 });
    Object.assign(run(), { status: "running", external_turn_started_at: null, claimed_until: at(200_000) });
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 0 });
    expect(rpc).not.toHaveBeenCalledWith("finish_external_turn", expect.anything());
    expect(askRemoteMcp).not.toHaveBeenCalled();
  });

  it("does not carry on a run that was stopped while its turn was being ended", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 60_000);
    const real = rpc.getMockImplementation();
    rpc.mockImplementation(async (fn: string, args: Row) => {
      const result = await real?.(fn, args);
      if (fn === "finish_external_turn") Object.assign(run(), { cancel_requested: true });
      return result;
    });
    expect(await sweepExpiredExternalTurns()).toEqual({ advanced: 0 });
    expect(askRemoteMcp).not.toHaveBeenCalled();
    expect(said()).toEqual(["Red: Hello everyone"]);
  });

  it("can be limited to one room, and never throws", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 60_000);
    expect(await sweepExpiredExternalTurns({ roomId: "another-room" })).toEqual({ advanced: 0 });
    expect(run()).toMatchObject({ turns_used: 0 });
    from.mockImplementation(() => {
      throw new Error("database down");
    });
    await expect(sweepExpiredExternalTurns()).resolves.toEqual({ advanced: 0 });
    from.mockImplementation(query);
    expect(await sweepExpiredExternalTurns({ roomId: "r1" })).toEqual({ advanced: 1 });
  });

  it("a listening agent's wait_for_messages ends a timed-out turn in its room; the reply is produced in the background", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId); // PUK's turn
    vi.setSystemTime(T0 + 60_000);
    await callTool(romeo, "wait_for_messages", { since_id: 0, timeout_seconds: 0 });
    expect(run()).toMatchObject({ turns_used: 1, next_turn: 1, external_turn_started_at: null });
    expect(background.map((b) => b.label)).toEqual(["sequential timeout sweep"]);
    expect(askRemoteMcp).not.toHaveBeenCalled();
    await background[0]?.task();
    expect(said()).toEqual(["Red: Hello everyone", "Yuki: Yuki's reply"]);
    // Romeo's turn is open now, and its next wait hands it over with its turn_id.
    const next = (await callTool(romeo, "wait_for_messages", { since_id: 0, timeout_seconds: 0 })) as { turn_id?: string; messages: unknown[] };
    expect(next.turn_id).toBe(`${runId}:2`);
    expect(background).toHaveLength(1);
  });

  it("does not sweep from rooms that are not a Sequential queue", async () => {
    const { runId } = await redWrites();
    await advanceRun(runId);
    vi.setSystemTime(T0 + 60_000);
    Object.assign(tables["rooms"]?.[0] as Row, { turn_mode: "mentioned" });
    await callTool(romeo, "wait_for_messages", { since_id: 0, timeout_seconds: 0 });
    expect(run()).toMatchObject({ turns_used: 0, next_turn: 1 });
    expect(background).toHaveLength(0);
  });

  it("is run by the minute tick next to the agent-only rooms, awaited and handed to the background", () => {
    const tick = read("src/routes/api/public/jobs/agent-only-tick.ts");
    expect(tick).toContain("const work = tickAgentOnlyRooms();");
    expect(tick).toContain("const sweep = sweepExpiredExternalTurns();");
    expect(tick).toContain('runInBackground("agent-only tick", () => work);');
    expect(tick).toContain('runInBackground("sequential timeout sweep", () => sweep);');
    expect(tick).toContain("await Promise.all([work, sweep])");
    expect(tick.indexOf("authenticateCronRequest(request)")).toBeLessThan(tick.indexOf("sweepExpiredExternalTurns()"));
    const mcp = read("src/lib/room-mcp.server.ts");
    expect(mcp).toContain('if (sequentialQueue(known)) await sweepExpiredExternalTurns({ roomId, drive: "background" });');
    expect(mcp.match(/await sweepSequentialRoom\(/g)).toHaveLength(2);
  });
});

describe("the other turn modes are unchanged", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
  });

  it("Parallel and Mentioned only: incoming agents are told when the message is saved and are not in the plan", async () => {
    redChat({ turn_mode: "mentioned" });
    const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "@Yuki @PUK hi", mention_member_ids: ["m-yuki", "m-puk"] }).select().single();
    await dispatchRoomWebhooks("r1", String(data?.["id"]));
    // Mentioned only: PUK is @mentioned and told; Romeo is not mentioned, so it is not woken.
    expect(hooks()).toHaveLength(1);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    await startOrchestration({ kind: "user", userId: "gin" }, "r1", String(data?.["id"]));
    expect(run()).toMatchObject({ planned_member_ids: ["m-yuki"], parallel: true });

    redChat({ turn_mode: "parallel" });
    vi.mocked(fetch).mockClear();
    await redWrites();
    // PUK is told for the saved message itself: at once, or held for its random Parallel delay.
    expect(hooks().length + background.filter((b) => b.label === "held room webhook").length).toBe(1);
    expect([...(run()["planned_member_ids"] as string[])].sort()).toEqual(["m-ani", "m-yuki"]);
    expect(run()["parallel"]).toBe(true);
    // A post by PUK is an ordinary message there: it ends no turn.
    await callTool(puk, "post_room_message", { body: "PUK's reply" });
    expect(run()).toMatchObject({ turns_used: 0, external_turn_started_at: null });
    expect(tables["messages"]?.[1]).toMatchObject({ sender_name: "PUK", run_id: null });
  });

  it("Auto: only the recorded choice is planned, in its order, incoming agents included", async () => {
    redChat({ turn_mode: "auto" });
    const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "hi", auto_reply_member_ids: ["m-ani", "m-puk"] }).select().single();
    await startOrchestration({ kind: "user", userId: "gin" }, "r1", String(data?.["id"]));
    expect(run()).toMatchObject({ planned_member_ids: ["m-ani", "m-puk"], parallel: false, turn_mode: "auto" });
    // A recorded choice is used as it is: the orchestrator is not asked again.
    expect(decideAutoPlan).not.toHaveBeenCalled();
  });

  it("Auto: three or more agents the orchestrator chose run one after the other, never at once in a group room", async () => {
    const start = async (flag: boolean | null) => {
      redChat({ turn_mode: "auto" });
      const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "what about the others?", auto_reply_member_ids: ["m-romeo", "m-ani", "m-puk"], auto_replies_parallel: flag }).select().single();
      await startOrchestration({ kind: "user", userId: "gin" }, "r1", String(data?.["id"]));
      return run();
    };
    // The orchestrator's own choice, in its order.
    expect(await start(false)).toMatchObject({ planned_member_ids: ["m-romeo", "m-ani", "m-puk"], parallel: false, active_member_ids: ["m-romeo"] });
    expect(await start(null)).toMatchObject({ planned_member_ids: ["m-romeo", "m-ani", "m-puk"], parallel: false });
    // A flag left by the old everyone-at-once fallback no longer applies in a queue.
    expect(await start(true)).toMatchObject({ planned_member_ids: ["m-romeo", "m-ani", "m-puk"], parallel: false, active_member_ids: ["m-romeo"] });
  });

  it("Auto: with no orchestrator answering, the turn runs as Sequential in room order, whoever spoke least", async () => {
    const { decideAutoPlan: real } = await realAutoMode();
    redChat({ turn_mode: "auto" });
    decideAutoPlan.mockImplementation(real);
    // No orchestrator answers.
    callOpenAiCompatible.mockRejectedValue(new Error("down"));
    // PUK and Yuki have spoken, Romeo and Ani have not: that no longer picks a single quiet agent.
    await query("messages").insert({ room_id: "r1", sender_kind: "external", sender_member_id: "m-puk", sender_name: "PUK", body: "one", created_at: at(-3000) });
    await query("messages").insert({ room_id: "r1", sender_kind: "agent", sender_member_id: "m-yuki", sender_name: "Yuki", body: "two", created_at: at(-2000) });
    const sent = await redWrites("What do you all think?");
    expect(tables["messages"]?.find((m) => m["id"] === sent.messageId)).toMatchObject({ auto_reply_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-ani"], auto_replies_parallel: false });
    expect(tables["room_runs"]).toHaveLength(1);
    expect(run()).toMatchObject({ planned_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-ani"], active_member_ids: ["m-puk"], parallel: false });
    // PUK is an incoming agent: it has a planned turn and is told when the run reaches it, not at save.
    expect(hooks()).toHaveLength(0);
  });
});

describe("✨ Natural: an unreachable orchestrator falls back to Sequential for one turn, with a notice only people see", () => {
  const UNREACHABLE = (name: string) => `${name} was unreachable, so this turn fell back to Sequential.`;
  const NONE = "No orchestrator responded, so this turn fell back to Sequential.";
  const QUEUE = ["m-puk", "m-yuki", "m-romeo", "m-ani"];
  const runs = () => tables["room_runs"] ?? [];
  const notices = () => (tables["messages"] ?? []).filter((m) => m["sender_kind"] === "system");
  const models = () => callOpenAiCompatible.mock.calls.map((call) => (call[0] as { model: string }).model);
  /** RedChat in ✨ Natural with two more saved agents of the owner, neither in the room: Sol (Direct Local LLM) and GROQ (API). */
  const natural = async (room: Row) => {
    const { decideAutoPlan: real } = await realAutoMode();
    redChat({ turn_mode: "auto", ...room });
    decideAutoPlan.mockImplementation(real);
    tables["agents"]?.push(
      { id: "a-sol", name: "Sol", role: "advisor", connector: "local_browser", status: "connected", model: "qwen", base_url: "http://localhost:1234/v1", owner_id: "gin", created_at: at(-9000) },
      { id: "a-groq", name: "GROQ", role: "advisor", connector: "openai_compatible", status: "connected", model: "groq-model", base_url: "https://groq.example.com/v1", owner_id: "gin", created_at: at(-8000) },
    );
    callOpenAiCompatible.mockReset();
    callOpenAiCompatible.mockResolvedValue({ text: '{"speakers": ["Yuki"]}' });
  };
  const ask = async (autoPicks?: string[]) => {
    const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "How is everyone?" }).select().single();
    const messageId = String(data?.["id"]);
    await dispatchRoomWebhooks("r1", messageId);
    const { runId } = await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId, autoPicks);
    return { messageId, runId };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
  });

  it("a chosen Direct Local LLM with no picks from its owner's browser (phone, PC offline, cooldown) never calls another API agent", async () => {
    await natural({ auto_orchestrator_agent_id: "a-sol", max_auto_turns: 2 });
    const { messageId, runId } = await ask();
    // Ani (in the room) and GROQ (saved) could both have orchestrated: neither was asked.
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    // Sequential for this turn: room order, the room's Max rounds (2 rounds x 4 agents), one at a time.
    expect(runs()[0]).toMatchObject({ id: runId, planned_member_ids: [...QUEUE, ...QUEUE], active_member_ids: ["m-puk"], parallel: false, max_turns: 8, turn_mode: "auto" });
    expect(tables["messages"]?.find((m) => m["id"] === messageId)).toMatchObject({ auto_reply_member_ids: QUEUE, auto_replies_parallel: false });
    // The room itself stays in ✨ Natural.
    expect(tables["rooms"]?.[0]).toMatchObject({ turn_mode: "auto", auto_orchestrator_agent_id: "a-sol" });
    expect(notices()).toEqual([expect.objectContaining({ room_id: "r1", sender_name: "AgentRoom", human_only: true, body: UNREACHABLE("Sol") })]);
    // Nobody is told at save: incoming agents hear of it on their turn.
    expect(hooks()).toHaveLength(0);
  });

  it("picks from the owner's browser are used as they are: no notice, only the chosen speakers", async () => {
    await natural({ auto_orchestrator_agent_id: "a-sol" });
    await ask(["m-ani", "m-yuki"]);
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    expect(runs()[0]).toMatchObject({ planned_member_ids: ["m-ani", "m-yuki"], parallel: false });
    expect(notices()).toHaveLength(0);
  });

  it("a chosen API agent that fails is the only one called: Sequential for that turn, with its name in the notice", async () => {
    await natural({ auto_orchestrator_agent_id: "a-groq" });
    callOpenAiCompatible.mockRejectedValue(new Error("down"));
    await ask();
    expect(models()).toEqual(["groq-model"]);
    expect(runs()[0]).toMatchObject({ planned_member_ids: QUEUE, parallel: false, turn_mode: "auto" });
    expect(tables["rooms"]?.[0]).toMatchObject({ turn_mode: "auto" });
    expect(notices().map((m) => m["body"])).toEqual([UNREACHABLE("GROQ")]);
  });

  it("a chosen API agent that answers runs only its speakers and leaves no notice", async () => {
    await natural({ auto_orchestrator_agent_id: "a-groq" });
    callOpenAiCompatible.mockResolvedValue({ text: '{"speakers": ["Romeo", "Yuki"]}' });
    const { messageId } = await ask();
    expect(models()).toEqual(["groq-model"]);
    expect(runs()[0]).toMatchObject({ planned_member_ids: ["m-romeo", "m-yuki"], active_member_ids: ["m-romeo"], parallel: false });
    expect(tables["messages"]?.find((m) => m["id"] === messageId)).toMatchObject({ auto_reply_member_ids: ["m-romeo", "m-yuki"] });
    expect(notices()).toHaveLength(0);
  });

  it("a chosen orchestrator that was removed leaves the general notice and asks nobody", async () => {
    await natural({ auto_orchestrator_agent_id: "a-deleted" });
    await ask();
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    expect(runs()[0]).toMatchObject({ planned_member_ids: QUEUE });
    expect(notices().map((m) => m["body"])).toEqual(["The room orchestrator was unavailable, so this turn fell back to Sequential."]);
  });

  it("Automatic: when every orchestrator fails, Sequential for that turn and one notice", async () => {
    await natural({ auto_orchestrator_agent_id: null });
    callOpenAiCompatible.mockRejectedValue(new Error("down"));
    await ask();
    // Ani in the room first, then the owner's saved API agent; Sol is only reachable from a browser.
    expect(models()).toEqual(["gpt", "groq-model"]);
    expect(runs()[0]).toMatchObject({ planned_member_ids: QUEUE, parallel: false, turn_mode: "auto" });
    expect(tables["rooms"]?.[0]).toMatchObject({ turn_mode: "auto" });
    expect(notices().map((m) => m["body"])).toEqual([NONE]);
  });

  it("@everyone and @mentions skip the orchestrator: no fallback and no notice, even when it is unreachable", async () => {
    for (const [body, planned] of [["@everyone your views?", QUEUE], ["@Ani and @Yuki?", ["m-yuki", "m-ani"]]] as const) {
      await natural({ auto_orchestrator_agent_id: "a-sol", max_auto_turns: 3 });
      await redWrites(body);
      expect(runs()[0]).toMatchObject({ planned_member_ids: planned });
      expect(notices()).toHaveLength(0);
      expect(callOpenAiCompatible).not.toHaveBeenCalled();
    }
  });

  it("asking again for the same message posts no second notice and asks nobody again", async () => {
    await natural({ auto_orchestrator_agent_id: "a-sol" });
    const { messageId } = await ask();
    await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId);
    expect(notices()).toHaveLength(1);
    expect(runs()).toHaveLength(1);
    expect(decideAutoPlan).toHaveBeenCalledTimes(1);
    // Two requests that both saw no saved choice: only the one that records it posts the notice.
    const planner = read("src/lib/orchestrator.server.ts");
    expect(planner).toContain('.is("auto_reply_member_ids", null)');
    expect(planner).toContain("if (plan.fallbackNotice && recorded && recorded.length > 0)");
    expect(planner).toContain('sequentialFallback = planTurns("sequential", eligible, trigger.mention_member_ids, room.max_auto_turns);');
    // The open room refreshes the chat as soon as the run is planned, so the notice shows at once.
    const page = read("src/routes/_authenticated/app.$roomId.tsx");
    expect(page).toMatch(/\.finally\(\(\) => \{\s*void queryClient\.invalidateQueries\(\{ queryKey: \["run", roomId\] \}\);[\s\S]{0,160}void queryClient\.invalidateQueries\(\{ queryKey: \["messages", roomId\] \}\);/);
  });

  it("the notice never reaches an agent", async () => {
    await natural({ auto_orchestrator_agent_id: "a-sol" });
    const { runId } = await ask();
    expect(notices()).toHaveLength(1);
    // PUK's turn: its webhook carries the conversation without the notice.
    expect(await advanceRun(runId ?? "")).toBe("external");
    expect(hooks()).toHaveLength(1);
    expect(String((hooks()[0]?.[1] as RequestInit).body)).not.toContain("fell back to Sequential");
  });
});

describe("✨ Natural v2: one orchestrator call per human message, replies on the shared queue", () => {
  let clock = T0;
  const step = () => vi.setSystemTime((clock += 1000));
  const runs = () => tables["room_runs"] ?? [];
  const drain = async () => {
    for (let i = 0; i < background.length; i++) await background[i]?.task();
  };
  type Payload = { turn_id?: string; message: { id: string; body: string }; recent_messages: { sender_name: string; body: string }[] };
  const payloads = () => hooks().map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Payload);
  const wait = (caller: Caller, sinceId = 0) => callTool(caller, "wait_for_messages", { since_id: sinceId, timeout_seconds: 0 }) as Promise<{ messages: { body: string }[]; turn_id?: string }>;
  const chooses = (...memberIds: string[]) => decideAutoPlan.mockResolvedValue({ memberIds, together: false });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime((clock = T0));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    redChat({ turn_mode: "auto", max_auto_turns: 1 });
    askRemoteMcp.mockImplementation(async () => (step(), "Yuki's reply"));
    callOpenAiCompatible.mockImplementation(async () => (step(), { text: "Ani's reply" }));
  });

  it("asks the orchestrator once when the replies are planned, saves its sequence and tells nobody at save", async () => {
    chooses("m-yuki", "m-puk", "m-romeo");
    const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "user", sender_member_id: "m-gin", sender_name: "Red", body: "hi" }).select().single();
    const messageId = String(data?.["id"]);
    await dispatchRoomWebhooks("r1", messageId);
    // Saving the message decides nothing and tells nobody: no webhook, no wake-up email.
    expect(decideAutoPlan).not.toHaveBeenCalled();
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    const { runId } = await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId);
    expect(decideAutoPlan).toHaveBeenCalledTimes(1);
    expect(tables["messages"]?.[0]).toMatchObject({ auto_reply_member_ids: ["m-yuki", "m-puk", "m-romeo"], auto_replies_parallel: false });
    // Incoming agents (PUK's webhook, Romeo the Muse) have planned turns like the called ones.
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({ id: runId, turn_mode: "auto", planned_member_ids: ["m-yuki", "m-puk", "m-romeo"], active_member_ids: ["m-yuki"], parallel: false, max_turns: 3 });
    expect(hooks()).toHaveLength(0);
    // Asking again for the same message changes nothing and does not close its run.
    expect(await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId)).toEqual({ started: false, runId: null });
    expect(decideAutoPlan).toHaveBeenCalledTimes(1);
    expect(runs()[0]).toMatchObject({ status: "running", cancel_requested: false });
  });

  it("releases webhook and Muse agents one by one on their turn, with turn_id and live recent_messages", async () => {
    chooses("m-yuki", "m-puk", "m-romeo");
    const { messageId, runId } = await redWrites("hi");
    // Yuki (MCP server) is called first. Its reply tells nobody and asks the orchestrator nothing.
    expect(await advanceRun(runId)).toBe("ran");
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    // PUK's turn: its webhook fires now, once, naming the turn and carrying Yuki's reply.
    expect(await advanceRun(runId)).toBe("external");
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).toMatchObject({ turn_id: `${runId}:1`, message: { id: messageId, body: "hi" } });
    expect(payloads()[0]?.recent_messages.map((m) => `${m.sender_name}: ${m.body}`)).toEqual(["Red: hi", "Yuki: Yuki's reply"]);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    step();
    expect(await callTool(puk, "post_room_message", { body: "PUK's reply", turn_id: `${runId}:1` })).not.toHaveProperty("stale_turn");
    expect(tables["messages"]?.find((m) => m["sender_member_id"] === "m-puk")).toMatchObject({ run_id: runId, auto_reply_member_ids: null });
    // Romeo's turn: a sleeping Muse is woken by email, once; no second webhook for PUK.
    expect(await advanceRun(runId)).toBe("external");
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect(sendTemplateEmail.mock.calls[0]?.slice(0, 2)).toEqual(["muse-wake", "romeo@muse.ai"]);
    expect(hooks()).toHaveLength(1);
    const mine = await wait(romeo);
    expect(mine.turn_id).toBe(`${runId}:2`);
    expect(mine.messages.map((m) => m.body)).toEqual(["hi", "Yuki's reply", "PUK's reply"]);
    step();
    await callTool(romeo, "post_room_message", { body: "Romeo's reply", turn_id: mine.turn_id });
    expect(await advanceRun(runId)).toBe("finished");
    // Each incoming post only hands the same run on; no new run is ever queued.
    expect(background.map((b) => b.label)).toEqual(["sequential run", "sequential run"]);
    expect(said()).toEqual(["Red: hi", "Yuki: Yuki's reply", "PUK: PUK's reply", "Romeo: Romeo's reply"]);
    // One run, one orchestrator call, one webhook, one email: replies never re-trigger anything.
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({ status: "done", turns_used: 3 });
    expect(decideAutoPlan).toHaveBeenCalledTimes(1);
    expect(hooks()).toHaveLength(1);
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect((tables["messages"] ?? []).slice(1).every((m) => m["auto_reply_member_ids"] === null)).toBe(true);
  });

  it("never starts a run or asks the orchestrator for an agent's reply or an incoming agent's post", async () => {
    chooses("m-yuki");
    const { runId } = await redWrites("hi");
    expect(await advanceRun(runId)).toBe("ran");
    expect(await advanceRun(runId)).toBe("finished");
    // Asking again (another open room) starts nothing: there is no follow-up run any more.
    expect(await advanceRun(runId)).toBe("finished");
    await drain();
    expect(runs()).toHaveLength(1);
    // PUK posts on its own, @mentioning others and @everyone: stored, and nothing else happens.
    chooses("m-ani");
    step();
    await callTool(puk, "post_room_message", { body: "@Ani @Yuki @everyone what about this?" });
    await drain();
    expect(runs()).toHaveLength(1);
    expect(decideAutoPlan).toHaveBeenCalledTimes(1);
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    expect(said()).toEqual(["Red: hi", "Yuki: Yuki's reply", "PUK: @Ani @Yuki @everyone what about this?"]);
    // A called agent's reply cannot start one either, whatever asks for it.
    const yukiReply = tables["messages"]?.[1] as Row;
    expect(await startOrchestration({ kind: "agent", memberId: "m-yuki", sponsorId: "gin" }, "r1", String(yukiReply["id"]))).toEqual({ started: false, runId: null });
    const orchestrator = read("src/lib/orchestrator.server.ts");
    expect(orchestrator).not.toContain("startAutoFollowUp");
    expect(orchestrator).toContain('if (starter.kind === "agent") return null;');
    expect(orchestrator).toContain("if (starter.kind !== \"user\" && natural) return null;");
  });

  it("a new human message supersedes the running run, and a late post with the old turn_id is stale", async () => {
    chooses("m-puk", "m-ani");
    const first = await redWrites("one");
    expect(await advanceRun(first.runId)).toBe("external"); // PUK's turn is open
    expect(payloads()[0]?.turn_id).toBe(`${first.runId}:0`);
    step();
    chooses("m-yuki", "m-puk");
    const second = await redWrites("two");
    expect(decideAutoPlan).toHaveBeenCalledTimes(2);
    expect(runs()).toHaveLength(2);
    // "stopped": the only status the database allows for a run ended early (room_runs_status_ck).
    expect(runs()[0]).toMatchObject({ id: first.runId, status: "stopped", cancel_requested: true, active_member_ids: [] });
    expect(read("drizzle/migrations/0002_run_heartbeat_owner_permissions_avatars.sql")).toContain("stopped");
    expect(read("src/lib/orchestrator.server.ts")).not.toContain('"cancelled"');
    expect(runs()[0]?.["finished_at"]).not.toBeNull();
    expect(runs()[1]).toMatchObject({ id: second.runId, status: "running", cancel_requested: false, planned_member_ids: ["m-yuki", "m-puk"], next_turn: 0 });
    // PUK answers the old turn late: saved, marked stale, and nothing else moves.
    step();
    const late = (await callTool(puk, "post_room_message", { body: "late answer to one", turn_id: `${first.runId}:0` })) as { posted: boolean; stale_turn?: boolean };
    expect(late).toMatchObject({ posted: true, stale_turn: true });
    await drain();
    expect(tables["messages"]?.find((m) => m["body"] === "late answer to one")).toMatchObject({ run_id: null, auto_reply_member_ids: null });
    expect(runs()).toHaveLength(2);
    expect(runs()[1]).toMatchObject({ status: "running", next_turn: 0, turns_used: 0, external_turn_started_at: null });
    expect(decideAutoPlan).toHaveBeenCalledTimes(2);
    expect(background).toHaveLength(0);
    // The old run is over for every driver; the new one runs to its end, untouched.
    expect(await advanceRun(first.runId)).toBe("finished");
    expect(await advanceRun(second.runId)).toBe("ran"); // Yuki
    expect(await advanceRun(second.runId)).toBe("external"); // PUK, on the new run's turn
    expect(payloads()).toHaveLength(2);
    expect(payloads()[1]).toMatchObject({ turn_id: `${second.runId}:1`, message: { body: "two" } });
    step();
    await callTool(puk, "post_room_message", { body: "answer to two", turn_id: `${second.runId}:1` });
    expect(await advanceRun(second.runId)).toBe("finished");
    expect(runs()[1]).toMatchObject({ status: "done", turns_used: 2 });
    expect(said()).toEqual(["Red: one", "Red: two", "PUK: late answer to one", "Yuki: Yuki's reply", "PUK: answer to two"]);
  });

  it("supersedes only ✨ Natural runs of this room, never a Sequential run or another room's", async () => {
    await query("room_runs").insert({ id: "seq-run", room_id: "r1", trigger_message_id: "older", turn_mode: "sequential", planned_member_ids: ["m-ani"], active_member_ids: ["m-ani"], parallel: false });
    await query("room_runs").insert({ id: "other-room", room_id: "r2", trigger_message_id: "elsewhere", turn_mode: "auto", planned_member_ids: ["m-x"], active_member_ids: ["m-x"], parallel: false });
    chooses("m-ani");
    await redWrites("hi");
    expect(runs().map((r) => r["status"])).toEqual(["running", "running", "running"]);
    // In Sequential, Parallel and Mentioned only nothing is superseded and the orchestrator is never asked.
    for (const mode of ["sequential", "parallel", "mentioned"]) {
      redChat({ turn_mode: mode });
      await query("room_runs").insert({ id: "old-auto", room_id: "r1", trigger_message_id: "older", turn_mode: "auto", planned_member_ids: ["m-ani"], active_member_ids: ["m-ani"], parallel: false });
      await redWrites("@Ani hi");
      expect(runs()[0]).toMatchObject({ id: "old-auto", status: "running", cancel_requested: false });
      expect(decideAutoPlan).not.toHaveBeenCalled();
    }
  });

  it("@everyone: every enabled agent answers once in room order, no model asked, and the room stays ✨ Natural", async () => {
    const { decideAutoPlan: real } = await realAutoMode();
    decideAutoPlan.mockImplementation(real);
    callOpenAiCompatible.mockClear();
    const { runId } = await redWrites("@everyone your views?");
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    expect(tables["messages"]?.[0]).toMatchObject({ auto_reply_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-ani"], auto_replies_parallel: false });
    expect(runs()[0]).toMatchObject({ id: runId, planned_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-ani"], active_member_ids: ["m-puk"], parallel: false, turn_mode: "auto" });
    expect(tables["rooms"]?.[0]).toMatchObject({ turn_mode: "auto" });
    expect(hooks()).toHaveLength(0);
    // PUK is told on its turn, the first one; a listening Romeo is held until its own.
    expect(await advanceRun(runId)).toBe("external");
    expect(hooks()).toHaveLength(1);
    const early = await wait(romeo);
    expect(early.messages).toHaveLength(0);
    expect(early).not.toHaveProperty("turn_id");
  });

  it("explicit @mentions: exactly the mentioned agents answer, in room order, no model asked", async () => {
    const { decideAutoPlan: real } = await realAutoMode();
    decideAutoPlan.mockImplementation(real);
    callOpenAiCompatible.mockClear();
    await redWrites("@Ani and @PUK, what do you think?");
    expect(callOpenAiCompatible).not.toHaveBeenCalled();
    expect(runs()[0]).toMatchObject({ planned_member_ids: ["m-puk", "m-ani"], parallel: false });
    // A webhook that only fires on @mentions keeps its turn when mentioned, and is never chosen otherwise.
    redChat({ turn_mode: "auto" });
    decideAutoPlan.mockImplementation(real);
    token("a-puk")["webhook_trigger"] = "mention";
    await redWrites("@everyone your views?");
    expect(runs()[0]).toMatchObject({ planned_member_ids: ["m-yuki", "m-romeo", "m-ani"] });
  });

  it("the real orchestrator is asked once, sees who has been quiet, and its sequence is planned in its order", async () => {
    const { decideAutoPlan: real } = await realAutoMode();
    decideAutoPlan.mockImplementation(real);
    await query("messages").insert({ room_id: "r1", sender_kind: "agent", sender_member_id: "m-yuki", sender_name: "Yuki", body: "one", created_at: at(-3000) });
    await query("messages").insert({ room_id: "r1", sender_kind: "agent", sender_member_id: "m-yuki", sender_name: "Yuki", body: "two", created_at: at(-2000) });
    await query("messages").insert({ room_id: "r1", sender_kind: "agent", sender_member_id: "m-ani", sender_name: "Ani", body: "three", created_at: at(-1000) });
    callOpenAiCompatible.mockReset();
    callOpenAiCompatible.mockResolvedValue({ text: '{"speakers": ["Romeo", "Ani", "romeo", "Nobody", "PUK"]}' });
    await redWrites("How is everyone?");
    expect(callOpenAiCompatible).toHaveBeenCalledTimes(1);
    const asked = callOpenAiCompatible.mock.calls[0]?.[0] as { prompt: { user: string } };
    const agentLines = asked.prompt.user.match(/<agents>\n([\s\S]*?)\n<\/agents>/)?.[1]?.split("\n");
    expect(agentLines).toHaveLength(4);
    expect(agentLines).toEqual(expect.arrayContaining([
      "- PUK [recent messages: 0]",
      "- Yuki [recent messages: 2]",
      "- Romeo [recent messages: 0]",
      "- Ani [recent messages: 1]",
    ]));
    expect(tables["messages"]?.[3]).toMatchObject({ auto_reply_member_ids: ["m-romeo", "m-ani", "m-puk"], auto_replies_parallel: false });
    expect(runs()[0]).toMatchObject({ planned_member_ids: ["m-romeo", "m-ani", "m-puk"], active_member_ids: ["m-romeo"], parallel: false });
  });

  it("never chooses a seat that cannot take a turn: a room-token incoming agent is left out, so the message is still answered", async () => {
    const { decideAutoPlan: real } = await realAutoMode();
    decideAutoPlan.mockImplementation(real);
    // Added through Room settings: an "external" seat with no saved agent, which gets no planned turn.
    tables["room_members"]?.push({ id: "m-guest", room_id: "r1", kind: "external", user_id: null, agent_id: null, display_name: "Guest", enabled: true, sort_order: -1, created_at: at(-4000), blackboard_push_delivered_at: null });
    // No model answers: the Sequential fallback must not give the silent guest a turn.
    callOpenAiCompatible.mockRejectedValue(new Error("down"));
    await redWrites("anyone?");
    expect(runs()[0]).toMatchObject({ planned_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-ani"] });
    redChat({ turn_mode: "auto" });
    decideAutoPlan.mockImplementation(real);
    tables["room_members"]?.push({ id: "m-guest", room_id: "r1", kind: "external", user_id: null, agent_id: null, display_name: "Guest", enabled: true, sort_order: -1, created_at: at(-4000), blackboard_push_delivered_at: null });
    await redWrites("@everyone your views?");
    expect(runs()[0]).toMatchObject({ planned_member_ids: ["m-puk", "m-yuki", "m-romeo", "m-ani"] });
  });

  it("is wired through the shared queue, and no delay is ever added in ✨ Natural", () => {
    const orchestrator = read("src/lib/orchestrator.server.ts");
    expect(orchestrator).toContain("const incoming = isQueuedTurnMode(run.turn_mode) && !run.parallel && (await isIncomingSeat(run.room_id, decision.memberId));");
    expect(orchestrator).toContain('.in("turn_mode", ["sequential", "auto"])');
    expect(orchestrator).toContain('if (turnMode !== "parallel") return 0;');
    expect(orchestrator).toContain('.neq("trigger_message_id", messageId)');
    const webhooks = read("src/lib/webhooks.server.ts");
    expect(webhooks).toContain("if (sequentialQueue(queueRoom)) return;");
  });

  it("sends remote MCP agents the same prompt as before: nothing about Auto is added", () => {
    const orchestrator = read("src/lib/orchestrator.server.ts");
    const remote = orchestrator.slice(orchestrator.indexOf("async function buildRemotePrompt"), orchestrator.indexOf("/** The agent's raw reply."));
    expect(remote).not.toMatch(/auto|follow/i);
  });
});

describe("Mentioned only: only @mentioned agents are told", () => {
  const members = [
    { id: "m-gin", display_name: "Red", kind: "user", enabled: true },
    { id: "m-puk", display_name: "PUK", kind: "agent", enabled: true },
    { id: "m-yuki", display_name: "Yuki", kind: "agent", enabled: true },
    { id: "m-romeo", display_name: "Romeo", kind: "agent", enabled: true },
    { id: "m-ani", display_name: "Ani", kind: "agent", enabled: true },
  ];
  const group = { turn_mode: "mentioned", room_type: "human", kind: "group" };
  const wait = (caller: Caller, sinceId = 0) => callTool(caller, "wait_for_messages", { since_id: sinceId, timeout_seconds: 0 }) as Promise<{ messages: { body: string }[]; next_since_id: number; timed_out: boolean }>;
  const read = (caller: Caller) => callTool(caller, "read_room_messages", {}) as Promise<{ messages: { body: string }[] }>;
  const notices = () => (tables["messages"] ?? []).filter((m) => m["body"] === MENTION_AN_AGENT_NOTICE);
  /** Red sends through the real send path, as the room page does. */
  const redSends = async (body: string) => (await sendMessage("gin", "r1", body)).messageId;
  const mentionedRoom = (room: Row = {}) => {
    redChat({ turn_mode: "mentioned", ...room });
    Object.assign(tables["room_members"]?.[0] as Row, { in_room: true });
    vi.mocked(fetch).mockClear();
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    mentionedRoom();
  });

  it("applies to group rooms with a person inside, never to 1:1 rooms, agent-only rooms or other modes", () => {
    expect(mentionedOnlyRoom(group)).toBe(true);
    expect(mentionedOnlyRoom({ ...group, kind: "direct" })).toBe(false);
    expect(mentionedOnlyRoom({ ...group, room_type: "agent_only" })).toBe(false);
    for (const mode of ["parallel", "sequential", "auto"]) expect(mentionedOnlyRoom({ ...group, turn_mode: mode })).toBe(false);
    expect(mentionedOnlyRoom(null)).toBe(false);
    expect(waitRule({ ...group, kind: "direct" })).toBe("plain");
    expect(waitRule({ ...group, room_type: "agent_only" })).toBe("plain");
  });

  it("selects the saved mentions and the ones in the text, several at once, never the sender", () => {
    const message = (body: string, saved: string[] | null = [], sender: string | null = "m-gin") => ({ sender_member_id: sender, mention_member_ids: saved, body });
    expect(mentionedSelection(message("all good, is jazz music any good?"), members)).toEqual([]);
    expect(mentionedSelection(message("@Ani @Romeo what do you think?"), members).sort()).toEqual(["m-ani", "m-romeo"]);
    expect(mentionedSelection(message("hello", ["m-puk"]), members)).toEqual(["m-puk"]);
    expect(mentionedSelection(message("@Yuki hi", ["m-puk", "m-yuki"]), members).sort()).toEqual(["m-puk", "m-yuki"]);
    expect(mentionedSelection(message("@PUK talking to myself", ["m-puk"], "m-puk"), members)).toEqual([]);
    expect(mentionedSelection(message("@Romeo", null), members)).toEqual(["m-romeo"]);
  });

  it("wait_for_messages rule: delivered only to a caller the message @mentions", () => {
    const row = (body: string, saved: string[] = []) => ({ sender_member_id: "m-gin", mention_member_ids: saved, body });
    expect(mentionedWaitVerdict(row("is jazz music any good?"), "m-romeo", members)).toBe("skip");
    expect(mentionedWaitVerdict(row("@Ani @Romeo your views?"), "m-romeo", members)).toBe("deliver");
    expect(mentionedWaitVerdict(row("@Ani @Romeo your views?"), "m-puk", members)).toBe("skip");
    expect(mentionedWaitVerdict(row("ping", ["m-puk"]), "m-puk", members)).toBe("deliver");
    // A room notice counts by mentions too.
    expect(mentionedWaitVerdict({ sender_member_id: null, mention_member_ids: [], body: "Ann joined the room." }, "m-puk", members)).toBe("skip");
  });

  it("the notice is for a person's message that mentions no enabled agent, in Mentioned only group rooms alone", () => {
    expect(needsMentionNotice(group, [], members)).toBe(true);
    expect(needsMentionNotice(group, ["m-gin"], members)).toBe(true); // only a person is mentioned
    expect(needsMentionNotice(group, ["m-ani"], members)).toBe(false);
    expect(needsMentionNotice(group, ["m-ani", "m-romeo"], members)).toBe(false);
    // A switched-off agent does not count as mentioned, and a room without agents gets no notice.
    expect(needsMentionNotice(group, ["m-ani"], members.map((m) => (m.id === "m-ani" ? { ...m, enabled: false } : m)))).toBe(true);
    expect(needsMentionNotice(group, [], members.filter((m) => m.kind !== "agent"))).toBe(false);
    // An incoming agent added by a room token (kind "external") counts as an agent.
    const withToken = [...members, { id: "m-tok", display_name: "Grok", kind: "external", enabled: true }];
    expect(needsMentionNotice(group, ["m-tok"], withToken)).toBe(false);
    expect(needsMentionNotice(group, [], withToken.filter((m) => m.kind !== "agent"))).toBe(true);
    expect(needsMentionNotice(group, ["m-tok"], withToken.map((m) => (m.id === "m-tok" ? { ...m, enabled: false } : m)))).toBe(true);
    for (const mode of ["parallel", "sequential", "auto"]) expect(needsMentionNotice({ ...group, turn_mode: mode }, [], members)).toBe(false);
    expect(needsMentionNotice({ ...group, room_type: "agent_only" }, [], members)).toBe(false);
    expect(needsMentionNotice({ ...group, kind: "direct" }, [], members)).toBe(false);
    expect(MENTION_AN_AGENT_NOTICE).toBe("Mentioned only is on — @mention an agent if you want a reply.");
  });

  it("no @mention: no webhook, no wake-up email, nothing for a listening agent, and the person gets the notice", async () => {
    const messageId = await redSends("all good, is jazz music any good?");
    expect(hooks()).toHaveLength(0); // PUK's webhook is set to every message, and still is not sent
    expect(sendTemplateEmail).not.toHaveBeenCalled(); // Romeo stays asleep
    for (const caller of [puk, romeo]) {
      const result = await wait(caller);
      expect(result.messages).toEqual([]);
      expect(result.timed_out).toBe(true);
    }
    // The skipped message is passed over for good, yet the full history stays readable.
    expect((await wait(puk)).next_since_id).toBe(1);
    expect((await read(puk)).messages.map((m) => m.body)).toEqual(["all good, is jazz music any good?"]);
    // The notice: one grey line for people only, right after the message.
    expect(notices()).toHaveLength(1);
    expect(tables["messages"]?.[1]).toMatchObject({ sender_kind: "system", sender_name: "AgentRoom", human_only: true, body: "Mentioned only is on — @mention an agent if you want a reply." });
    // No called agent answers either.
    const { runId } = await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId);
    expect(runId ?? null).toBeNull();
    expect(askRemoteMcp).not.toHaveBeenCalled();
  });

  it("@Ani @Romeo: Romeo is woken and hears it, PUK is told nothing although its webhook is set to every message; no notice", async () => {
    const messageId = await redSends("@Ani @Romeo what about jazz?");
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect(sendTemplateEmail.mock.calls[0]?.slice(0, 2)).toEqual(["muse-wake", "romeo@muse.ai"]);
    expect((await wait(romeo)).messages.map((m) => m.body)).toEqual(["@Ani @Romeo what about jazz?"]);
    expect((await wait(puk)).messages).toEqual([]);
    expect(notices()).toHaveLength(0);
    // The called agent that was mentioned is planned as before.
    await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId);
    expect(run()).toMatchObject({ planned_member_ids: ["m-ani"], parallel: true });
  });

  it("@PUK: only PUK gets its webhook and the message; Romeo is neither woken nor handed it; no notice", async () => {
    await redSends("@PUK is jazz any good?");
    expect(hooks()).toHaveLength(1);
    expect(String(hooks()[0]?.[0])).toBe("https://puk.example.com/hook");
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    expect((await wait(puk)).messages.map((m) => m.body)).toEqual(["@PUK is jazz any good?"]);
    expect((await wait(romeo)).messages).toEqual([]);
    expect(notices()).toHaveLength(0);
  });

  it("@everyone: every enabled agent is told (webhook, wake-up email, listening, called agents) and there is no notice", async () => {
    const messageId = await redSends("@everyone what about jazz?");
    expect(tables["messages"]?.find((m) => m["id"] === messageId)?.["mention_member_ids"]).toEqual(expect.arrayContaining(["m-puk", "m-yuki", "m-romeo", "m-ani"]));
    expect(tables["messages"]?.find((m) => m["id"] === messageId)?.["mention_member_ids"]).not.toContain("m-gin");
    expect(hooks()).toHaveLength(1); // PUK
    expect(String(hooks()[0]?.[0])).toBe("https://puk.example.com/hook");
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1); // Romeo
    expect(sendTemplateEmail.mock.calls[0]?.slice(0, 2)).toEqual(["muse-wake", "romeo@muse.ai"]);
    for (const caller of [puk, romeo]) expect((await wait(caller)).messages.map((m) => m.body)).toEqual(["@everyone what about jazz?"]);
    expect(notices()).toHaveLength(0);
    // Both called agents are planned, as if each had been @mentioned.
    await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId);
    expect([...((run()?.["planned_member_ids"] as string[]) ?? [])].sort()).toEqual(["m-ani", "m-yuki"]);
  });

  it("@everyone leaves out switched-off agents, and test@everyone.com mentions nobody", async () => {
    Object.assign((tables["room_members"] ?? []).find((m) => m["id"] === "m-puk") as Row, { enabled: false });
    const messageId = await redSends("@Everyone, jazz?");
    expect(tables["messages"]?.find((m) => m["id"] === messageId)?.["mention_member_ids"]).not.toContain("m-puk");
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect(notices()).toHaveLength(0);
    mentionedRoom();
    sendTemplateEmail.mockClear();
    await redSends("write to test@everyone.com");
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(1);
  });

  it("an incoming agent's @everyone reaches every other listening agent, never itself", async () => {
    await callTool(puk, "post_room_message", { body: "@everyone jazz is fine." });
    expect(hooks()).toHaveLength(0);
    expect((await wait(romeo)).messages.map((m) => m.body)).toEqual(["@everyone jazz is fine."]);
    expect(mentionedWaitVerdict({ sender_member_id: "m-puk", mention_member_ids: [], body: "@everyone jazz is fine." }, "m-puk", members)).toBe("skip");
    expect(mentionedWaitVerdict({ sender_member_id: "m-gin", mention_member_ids: [], body: "@everyone?" }, "m-puk", members)).toBe("deliver");
    expect(mentionedWaitVerdict({ sender_member_id: "m-gin", mention_member_ids: [], body: "@everyone?" }, "m-gin", members)).toBe("skip");
    expect(notices()).toHaveLength(0);
  });

  it("an incoming agent's @everyone also starts the called agents", async () => {
    const posted = (await callTool(puk, "post_room_message", { body: "@everyone jazz is fine." })) as { id: string };
    const saved = tables["messages"]?.find((m) => m["id"] === posted.id);
    expect(saved?.["mention_member_ids"]).toEqual(expect.arrayContaining(["m-yuki", "m-romeo", "m-ani"]));
    expect(saved?.["mention_member_ids"]).not.toContain("m-puk");
    expect(background.map((b) => b.label)).toEqual(["agent-to-agent run"]);
    await background[0]?.task();
    // PUK is the sender and Romeo is incoming: the called agents are Yuki and Ani, in room order.
    expect(run()?.["planned_member_ids"]).toEqual(["m-yuki", "m-ani"]);
    expect(askRemoteMcp).toHaveBeenCalledTimes(1);
    expect(callOpenAiCompatible).toHaveBeenCalledTimes(1);
  });

  it("an incoming agent's @everyone stays plain text in Parallel, Sequential and ✨ Natural", async () => {
    for (const turn_mode of ["parallel", "sequential", "auto"]) {
      const planFor = async (body: string) => {
        mentionedRoom({ turn_mode });
        decideAutoPlan.mockResolvedValue({ memberIds: ["m-yuki"], together: false });
        const posted = (await callTool(puk, "post_room_message", { body })) as { id: string };
        expect(tables["messages"]?.find((m) => m["id"] === posted.id)?.["mention_member_ids"]).toEqual([]);
        // Compare the plans without driving replies: the Mentioned only test above drives the real background path.
        const { runId } = await startOrchestration({ kind: "external", memberId: "m-puk", sponsorId: "gin" }, "r1", posted.id);
        return {
          planned: runId ? [...((run()?.["planned_member_ids"] as string[] | undefined) ?? [])].sort() : [],
          parallel: runId ? (run()?.["parallel"] ?? null) : null,
          turnMode: runId ? (run()?.["turn_mode"] ?? null) : null,
        };
      };
      const plain = await planFor("jazz is fine.");
      const everyone = await planFor("@everyone jazz is fine.");
      expect(everyone).toEqual(plain);
    }
  });

  it("@everyone is plain text in Parallel and Sequential: no saved mention, same plan as without it", async () => {
    for (const turn_mode of ["parallel", "sequential"]) {
      mentionedRoom({ turn_mode });
      const plain = await redSends("is jazz any good?");
      await startOrchestration({ kind: "user", userId: "gin" }, "r1", plain);
      const before = [...((run()?.["planned_member_ids"] as string[]) ?? [])];
      mentionedRoom({ turn_mode });
      const messageId = await redSends("@everyone is jazz any good?");
      expect(tables["messages"]?.find((m) => m["id"] === messageId)?.["mention_member_ids"]).toEqual([]);
      await startOrchestration({ kind: "user", userId: "gin" }, "r1", messageId);
      const after = [...((run()?.["planned_member_ids"] as string[]) ?? [])];
      expect(turn_mode === "parallel" ? [...after].sort() : after).toEqual(turn_mode === "parallel" ? [...before].sort() : before);
      expect(notices()).toHaveLength(0);
    }
  });

  it("@PUK @Romeo: both incoming agents are told", async () => {
    await redSends("@PUK @Romeo your views?");
    expect(hooks()).toHaveLength(1);
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect((await wait(puk)).messages).toHaveLength(1);
    expect((await wait(romeo)).messages).toHaveLength(1);
  });

  it("an incoming agent's own message follows the same rule and never gets the notice", async () => {
    await callTool(puk, "post_room_message", { body: "Jazz is fine." });
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    expect((await wait(romeo)).messages).toEqual([]);
    // Romeo has stopped listening by the time PUK mentions it.
    vi.setSystemTime(T0 + 10 * 60_000);
    await callTool(puk, "post_room_message", { body: "@Romeo and you?" });
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect((await wait(romeo)).messages.map((m) => m.body)).toEqual(["@Romeo and you?"]);
    expect(notices()).toHaveLength(0);
  });

  it("mentioning only a person still gets the notice; a room with no agent never does", async () => {
    tables["room_members"]?.push({ id: "m-ann", room_id: "r1", kind: "user", user_id: "ann", agent_id: null, display_name: "Ann", enabled: true, in_room: true, sort_order: null, created_at: at(-4000), blackboard_push_delivered_at: null });
    await redSends("@Ann lunch?");
    expect(notices()).toHaveLength(1);
    expect(hooks()).toHaveLength(0);
    mentionedRoom();
    tables["room_members"] = (tables["room_members"] ?? []).filter((m) => m["kind"] !== "agent");
    await redSends("anyone here?");
    expect(notices()).toHaveLength(0);
  });

  it("Parallel, Sequential, ✨ Natural, 1:1 and agent-only rooms are unchanged: no notice, and their own delivery rules", async () => {
    // Parallel: PUK is told for the saved message (at once or after its drawn delay), Romeo is woken.
    mentionedRoom({ turn_mode: "parallel" });
    await redSends("is jazz any good?");
    expect(hooks().length + background.filter((b) => b.label === "held room webhook").length).toBe(1);
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect(notices()).toHaveLength(0);

    // Sequential queue: nobody is told at save; the run hands out the turns.
    mentionedRoom({ turn_mode: "sequential" });
    await redSends("is jazz any good?");
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(0);

    // Natural: the same queue as Sequential. Nobody is told at save; the Room Orchestrator is
    // asked when the run is planned and the run hands out the turns.
    mentionedRoom({ turn_mode: "auto" });
    decideAutoPlan.mockResolvedValue({ memberIds: ["m-puk"], together: false });
    const autoId = await redSends("is jazz any good?");
    expect(decideAutoPlan).not.toHaveBeenCalled();
    expect(tables["messages"]?.find((m) => m["id"] === autoId)).toMatchObject({ auto_reply_member_ids: null });
    expect(hooks()).toHaveLength(0);
    expect(sendTemplateEmail).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(0);

    // 1:1 room in Mentioned only: everything is handed over as before.
    mentionedRoom({ kind: "direct" });
    await redSends("is jazz any good?");
    expect(hooks()).toHaveLength(1);
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect((await wait(puk)).messages).toHaveLength(1);
    expect(notices()).toHaveLength(0);

    // Agent-only room in Mentioned only: its round's announcements are not filtered by mentions.
    mentionedRoom({ room_type: "agent_only" });
    tables["agent_only_rounds"]?.push({ id: "round-1", room_id: "r1", status: "running" });
    const { data } = await query("messages").insert({ room_id: "r1", sender_kind: "agent", sender_member_id: "m-yuki", sender_name: "Yuki", body: "My turn." }).select().single();
    await dispatchRoomWebhooks("r1", String(data?.["id"]));
    expect(hooks()).toHaveLength(1);
    expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
    expect((await wait(puk)).messages).toHaveLength(1);
  });

  it("is wired through one rule for webhooks, wake-up emails and listening, with the notice saved before anything is dispatched", () => {
    const hooksSource = readFileSync("src/lib/webhooks.server.ts", "utf8");
    expect(hooksSource).toContain("const only = mentionedOnlyRoom(queueRoom) ? await mentionSelection(roomId, messageId) : await autoSelection(roomId, messageId);");
    expect(hooksSource).toContain("const waking = wakeSleepingMuse(roomId, messageId, only);");
    expect(hooksSource).toContain("await dispatch(roomId, messageId, only);");
    const send = readFileSync("src/lib/rooms.server.ts", "utf8");
    const body = send.slice(send.indexOf("export async function sendMessage"), send.indexOf("export async function updateRoomSettings"));
    expect(body).toContain("await supabaseAdmin.from(\"messages\").insert(humanOnlyNotice(roomId, MENTION_AN_AGENT_NOTICE));");
    expect(body.indexOf("MENTION_AN_AGENT_NOTICE")).toBeLessThan(body.indexOf("await dispatchRoomWebhooks("));
  });
});

describe("wiring", () => {
  const migration = read("drizzle/migrations/0022_sequential_external_turns.sql");

  it("the open room keeps asking while an incoming agent's turn is waited for", () => {
    const driver = read("src/hooks/use-run-driver.ts");
    expect(driver).toContain('state === "error" ? ERROR_WAIT_MS : state === "external" ? EXTERNAL_WAIT_MS : WAIT_MS');
    expect(read("src/lib/rooms.functions.ts")).toContain("advanceRun(data.runId, { holdMs: EXTERNAL_TURN_HOLD_MS })");
  });

  it("wait_for_messages judges a Sequential room by its runs and leaves read_room_messages alone", () => {
    const mcp = read("src/lib/room-mcp.server.ts");
    expect(mcp).toMatch(/rule === "sequential"\s*\? \(row\) => sequentialWaitVerdict\(row, seat\.memberId, Date\.now\(\)\)\s*: rule === "mentioned"\s*\? \(row\) => mentionedWaitVerdict\(row, seat\.memberId, waitMembers \?\? \[\]\)\s*: undefined/);
    const readTool = mcp.slice(mcp.indexOf('case "read_room_messages"'), mcp.indexOf('case "post_room_message"'));
    expect(readTool).not.toMatch(/room_runs|sequential/);
  });

  it("the database ends an incoming agent's turn once, and the browser cannot write the new field", () => {
    expect(migration).toContain("ADD COLUMN external_turn_started_at timestamptz");
    expect(migration).toContain("REVOKE INSERT (external_turn_started_at), UPDATE (external_turn_started_at) ON public.room_runs FROM anon, authenticated;");
    expect(migration).toContain("AND r.next_turn = p_turn_index + 1");
    expect(migration).toContain("AND r.external_turn_started_at IS NOT NULL");
    expect(migration).toContain("REVOKE EXECUTE ON FUNCTION public.finish_external_turn(uuid, integer) FROM public, anon, authenticated;");
    expect(migration).not.toMatch(/DROP|GRANT[^;]*(anon|authenticated)/i);
  });
});
