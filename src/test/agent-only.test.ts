import { describe, expect, it } from "vitest";
import {
  applyGoalSignal,
  clampCadenceDays,
  clampRoundMinutes,
  clampTurnsPerAgent,
  decideAfterAttempt,
  decideRoundStep,
  detectGoalSignal,
  isGoalUnanimous,
  isRoundDue,
  nextRoundAt,
  remoteRoundLines,
  ROUND_CLAIM_MS,
  ROUND_TURN_TIMEOUT_MS,
  roundDeadline,
  roundInstructions,
  roundTurnLimit,
  stripGoalSignal,
  type RoundProgress,
} from "@/lib/agent-only";

const at = (iso: string) => new Date(iso);
const now = at("2026-12-23T12:00:00Z");

describe("cadence scheduling", () => {
  it("schedules the next round one cadence after the one just used", () => {
    expect(nextRoundAt(at("2026-12-23T12:00:00Z"), 7, now).toISOString()).toBe("2026-12-30T12:00:00.000Z");
    expect(nextRoundAt(at("2026-12-23T12:00:00Z"), 1, now).toISOString()).toBe("2026-12-24T12:00:00.000Z");
  });

  it("counts from now for a new room, and skips a backlog after a long pause", () => {
    expect(nextRoundAt(null, 7, now).toISOString()).toBe("2026-12-30T12:00:00.000Z");
    // Due three weeks ago on a weekly cadence: one next round in the future, same weekday and hour.
    expect(nextRoundAt(at("2026-12-02T09:00:00Z"), 7, now).toISOString()).toBe("2026-12-30T09:00:00.000Z");
  });

  it("a round is due only in an agent-only room that is not paused, once its time has come", () => {
    const room = { roomType: "agent_only", paused: false, nextRoundAt: "2026-12-23T11:59:00Z" };
    expect(isRoundDue(room, now)).toBe(true);
    expect(isRoundDue({ ...room, nextRoundAt: "2026-12-23T12:01:00Z" }, now)).toBe(false);
    expect(isRoundDue({ ...room, paused: true }, now)).toBe(false);
    expect(isRoundDue({ ...room, roomType: "human" }, now)).toBe(false);
    expect(isRoundDue({ ...room, nextRoundAt: null }, now)).toBe(false);
  });

  it("keeps settings inside their limits", () => {
    expect(clampCadenceDays(0)).toBe(1);
    expect(clampCadenceDays(90)).toBe(30);
    expect(clampTurnsPerAgent(null)).toBeNull();
    expect(clampTurnsPerAgent(4)).toBe(4);
    expect(clampTurnsPerAgent(99)).toBe(20);
    expect(clampRoundMinutes(1)).toBe(5);
    expect(clampRoundMinutes(600)).toBe(60);
    expect(roundDeadline(now, 30).toISOString()).toBe("2026-12-23T12:30:00.000Z");
  });
});

const round: RoundProgress = {
  status: "running",
  memberIds: ["a", "b", "c"],
  turnsPerAgent: 4,
  turnsTaken: 0,
  claimedMemberId: null,
  claimedUntil: null,
  deadlineAt: "2026-12-23T12:30:00Z",
};
const t = now.getTime();

describe("turn and time limits", () => {
  it("hands out one turn at a time, round-robin", () => {
    expect(decideRoundStep(round, t)).toEqual({ action: "turn", memberId: "a", turnIndex: 0 });
    expect(decideRoundStep({ ...round, turnsTaken: 1 }, t)).toEqual({ action: "turn", memberId: "b", turnIndex: 1 });
    expect(decideRoundStep({ ...round, turnsTaken: 3 }, t)).toEqual({ action: "turn", memberId: "a", turnIndex: 3 });
  });

  it("waits while a turn is being produced, so two callers never run the same turn", () => {
    expect(decideRoundStep({ ...round, claimedMemberId: "a", claimedUntil: "2026-12-23T12:02:00Z" }, t)).toEqual({ action: "wait" });
  });

  it("ends at the turn limit: 4 turns per agent with 3 agents is 12 turns", () => {
    expect(roundTurnLimit(4, 3)).toBe(12);
    expect(decideRoundStep({ ...round, turnsTaken: 11 }, t)).toEqual({ action: "turn", memberId: "c", turnIndex: 11 });
    expect(decideRoundStep({ ...round, turnsTaken: 12 }, t)).toEqual({ action: "end", status: "turn_limit" });
  });

  it("unlimited turns never hit a turn limit, but the time limit always ends the round", () => {
    const unlimited = { ...round, turnsPerAgent: null, turnsTaken: 500 };
    expect(roundTurnLimit(null, 3)).toBeNull();
    expect(decideRoundStep(unlimited, t)).toEqual({ action: "turn", memberId: "c", turnIndex: 500 });
    expect(decideRoundStep(unlimited, Date.parse("2026-12-23T12:30:00Z"))).toEqual({ action: "end", status: "time_limit" });
    expect(decideRoundStep(round, Date.parse("2026-12-23T12:31:00Z"))).toEqual({ action: "end", status: "time_limit" });
  });

  it("reserves a turn for 60 seconds and gives each attempt 50 seconds to answer", () => {
    expect(ROUND_CLAIM_MS).toBe(60_000);
    expect(ROUND_TURN_TIMEOUT_MS).toBe(50_000);
    expect(ROUND_TURN_TIMEOUT_MS).toBeLessThan(ROUND_CLAIM_MS);
  });

  it("retries a turn that never finished once, with the same agent", () => {
    const expired = { ...round, claimedMemberId: "a", claimedUntil: "2026-12-23T11:59:00Z" };
    expect(decideRoundStep(expired, t)).toEqual({ action: "retry", memberId: "a" });
    expect(decideRoundStep({ ...expired, turnRetries: 0 }, t)).toEqual({ action: "retry", memberId: "a" });
  });

  it("counts a turn that never finished as lost after its retry, so one slow agent cannot stall the round", () => {
    const expired = { ...round, claimedMemberId: "a", claimedUntil: "2026-12-23T11:59:00Z" };
    expect(decideRoundStep({ ...expired, turnRetries: 1 }, t)).toEqual({ action: "lost", memberId: "a" });
    expect(decideRoundStep({ ...expired, turnRetries: 2 }, t)).toEqual({ action: "lost", memberId: "a" });
  });

  it("still waits for a live claim, retried or not, and the time limit still wins over a retry", () => {
    const live = { ...round, claimedMemberId: "a", claimedUntil: "2026-12-23T12:02:00Z" };
    expect(decideRoundStep(live, t)).toEqual({ action: "wait" });
    expect(decideRoundStep({ ...live, turnRetries: 1 }, t)).toEqual({ action: "wait" });
    expect(decideRoundStep({ ...round, claimedMemberId: "a", claimedUntil: "2026-12-23T12:29:00Z" }, Date.parse("2026-12-23T12:31:00Z"))).toEqual({ action: "end", status: "time_limit" });
  });

  it("after an attempt: a reply counts the turn and resets the retry", () => {
    expect(decideAfterAttempt("replied", 0)).toEqual({ countTurn: true, turnRetries: 0, lostNotice: false });
    expect(decideAfterAttempt("replied", 1)).toEqual({ countTurn: true, turnRetries: 0, lostNotice: false });
  });

  it("after an attempt: the first passing failure keeps the turn for the same agent and says nothing", () => {
    expect(decideAfterAttempt("failed", 0)).toEqual({ countTurn: false, turnRetries: 1, lostNotice: false });
  });

  it("after an attempt: the second passing failure passes the turn on and says so", () => {
    expect(decideAfterAttempt("failed", 1)).toEqual({ countTurn: true, turnRetries: 0, lostNotice: true });
  });

  it("after an attempt: a switched-off agent, a sign-in problem or a dropped reply is never retried", () => {
    for (const attempt of ["skipped", "auth", "dropped"] as const) {
      for (const retries of [0, 1]) {
        expect(decideAfterAttempt(attempt, retries)).toEqual({ countTurn: true, turnRetries: 0, lostNotice: false });
      }
    }
  });

  it("does nothing for a round that is over, and ends one with nobody to call", () => {
    expect(decideRoundStep({ ...round, status: "stopped" }, t)).toEqual({ action: "finished" });
    expect(decideRoundStep({ ...round, memberIds: [] }, t)).toEqual({ action: "end", status: "no_agents" });
  });
});

describe("unanimous goal consensus", () => {
  it("reads the goal markers", () => {
    expect(detectGoalSignal("We found it. [GOAL_REACHED]")).toBe("reached");
    expect(detectGoalSignal("done @goal-reached")).toBe("reached");
    expect(detectGoalSignal("[goal reached]")).toBe("reached");
    expect(detectGoalSignal("Not yet. [GOAL_NOT_REACHED]")).toBe("not_reached");
    expect(detectGoalSignal("I think the goal is reached")).toBeNull();
    expect(stripGoalSignal("We found it. [GOAL_REACHED]")).toBe("We found it.");
    expect(stripGoalSignal("[GOAL_REACHED]")).toBe("I agree: the goal is reached.");
  });

  it("one agent declaring the goal reached is not enough", () => {
    const agreed = applyGoalSignal([], "a", "reached");
    expect(agreed).toEqual(["a"]);
    expect(isGoalUnanimous(agreed, ["a", "b", "c"])).toBe(false);
  });

  it("is reached only when every enabled agent has agreed", () => {
    let agreed = applyGoalSignal([], "a", "reached");
    agreed = applyGoalSignal(agreed, "b", "reached");
    expect(isGoalUnanimous(agreed, ["a", "b", "c"])).toBe(false);
    agreed = applyGoalSignal(agreed, "c", "reached");
    expect(isGoalUnanimous(agreed, ["a", "b", "c"])).toBe(true);
  });

  it("an agent that says nothing about the goal has not agreed, and the round keeps going", () => {
    let agreed = applyGoalSignal([], "a", "reached");
    agreed = applyGoalSignal(agreed, "b", null);
    expect(agreed).toEqual(["a"]);
    expect(isGoalUnanimous(agreed, ["a", "b"])).toBe(false);
    // Still running and under its limits: the next turn is handed out.
    expect(decideRoundStep({ ...round, memberIds: ["a", "b"], turnsTaken: 2 }, t).action).toBe("turn");
  });

  it("an agent can take its agreement back, and agreeing twice counts once", () => {
    let agreed = applyGoalSignal(["a", "b"], "a", "not_reached");
    expect(agreed).toEqual(["b"]);
    agreed = applyGoalSignal(agreed, "b", "reached");
    expect(agreed).toEqual(["b"]);
  });

  it("counts enabled agents only: a switched-off agent is not waited for, and an empty room never agrees", () => {
    expect(isGoalUnanimous(["a", "b"], ["a", "b"])).toBe(true);
    expect(isGoalUnanimous(["a"], ["a", "b"])).toBe(false);
    expect(isGoalUnanimous([], [])).toBe(false);
  });

  it("tells agents how to signal, and asks the others to confirm once one has agreed", () => {
    const first = roundInstructions({ goal: "Find the right gift for Red", agreedNames: [], selfAgreed: false }).join(" ");
    expect(first).toContain("Find the right gift for Red");
    expect(first).toContain("[GOAL_REACHED]");
    expect(first).toContain("only when every agent has agreed");
    const pending = roundInstructions({ goal: "Find the right gift for Red", agreedNames: ["Yuki"], selfAgreed: false }).join(" ");
    expect(pending).toContain("Yuki says the goal is reached. If you agree, include [GOAL_REACHED]");
    // No goal: no markers are taught at all.
    expect(roundInstructions({ goal: null, agreedNames: [], selfAgreed: false }).join(" ")).not.toContain("GOAL_REACHED");
  });

  it("keeps remote MCP prompts light: the goal once, at the agent's first turn of the round", () => {
    const goal = "Find the right gift for Red";
    expect(remoteRoundLines({ goal, firstTurn: true, agreedNames: [], selfAgreed: false })).toHaveLength(1);
    expect(remoteRoundLines({ goal, firstTurn: false, agreedNames: [], selfAgreed: false })).toEqual([]);
    expect(remoteRoundLines({ goal, firstTurn: false, agreedNames: ["Ani"], selfAgreed: false })).toEqual([
      "(Ani says the goal is reached. If you agree, include [GOAL_REACHED] in your reply; if not, say what is still missing.)",
    ]);
    expect(remoteRoundLines({ goal, firstTurn: false, agreedNames: ["Ani"], selfAgreed: true })).toEqual([]);
  });
});
