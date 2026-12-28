import { describe, expect, it } from "vitest";
import { leftOutByMention, parallelWaitVerdict, sequentialWaitVerdict } from "@/lib/listening";
import { mentionScopedRoom, mentionTargets, planTurns } from "@/lib/turns";

const yuki = { memberId: "m-yuki", name: "Yuki" };
const ani = { memberId: "m-ani", name: "Ani" };
const puk = { memberId: "m-puk", name: "Puk" };
const all = [yuki, ani, puk];

const members = [
  { id: "m-red", display_name: "Red", kind: "user", enabled: true },
  { id: "m-yuki", display_name: "Yuki", kind: "agent", enabled: true },
  { id: "m-ani", display_name: "Ani", kind: "agent", enabled: true },
  { id: "m-puk", display_name: "Puk", kind: "agent", enabled: true },
  { id: "m-off", display_name: "Off", kind: "agent", enabled: false },
];

const sequential = { turn_mode: "sequential", room_type: "human", kind: "group" };
const parallel = { turn_mode: "parallel", room_type: "human", kind: "group" };

const person = (body: string, mention_member_ids: string[] = []) => ({
  sender_kind: "user",
  sender_member_id: "m-red",
  mention_member_ids,
  body,
});

describe("mentionTargets", () => {
  it("names the enabled agents a person @mentions in Sequential and Parallel group rooms", () => {
    expect(mentionTargets(sequential, person("@Puk hello", ["m-puk"]), members)).toEqual(["m-puk"]);
    expect(mentionTargets(parallel, person("@Yuki @Ani hello"), members)).toEqual(["m-yuki", "m-ani"]);
  });

  it("is empty when no enabled agent is mentioned, for @everyone, and for a message not written by a person", () => {
    expect(mentionTargets(sequential, person("hello"), members)).toEqual([]);
    expect(mentionTargets(parallel, person("@Red look"), members)).toEqual([]);
    expect(mentionTargets(sequential, person("@Off look", ["m-off"]), members)).toEqual([]);
    expect(mentionTargets(parallel, person("@everyone @Yuki"), members)).toEqual([]);
    expect(mentionTargets(sequential, { ...person("@Yuki"), sender_kind: "external", sender_member_id: "m-puk" }, members)).toEqual([]);
  });

  it("does not apply to 1:1 rooms, agent-only rooms, Mentioned only or Natural", () => {
    expect(mentionScopedRoom({ ...sequential, kind: "direct" })).toBe(false);
    expect(mentionScopedRoom({ ...parallel, room_type: "agent_only" })).toBe(false);
    expect(mentionTargets({ ...sequential, kind: "direct" }, person("@Yuki"), members)).toEqual([]);
    expect(mentionTargets({ ...parallel, room_type: "agent_only" }, person("@Yuki"), members)).toEqual([]);
    expect(mentionTargets({ ...sequential, turn_mode: "mentioned" }, person("@Yuki"), members)).toEqual([]);
    expect(mentionTargets({ ...sequential, turn_mode: "auto" }, person("@Yuki"), members)).toEqual([]);
  });
});

describe("planTurns with a person's @mentions", () => {
  it("Sequential + one @mention: only that agent replies, once, even with several Max rounds", () => {
    const plan = planTurns("sequential", all, ["m-puk"], 3);
    expect(plan.parallel).toBe(false);
    expect(plan.turns).toEqual([puk]);
  });

  it("Sequential + several @mentions: only those agents reply, in room order, once each", () => {
    expect(planTurns("sequential", all, ["m-puk", "m-yuki"], 2).turns).toEqual([yuki, puk]);
    expect(planTurns("sequential", [puk, ani, yuki], ["m-yuki", "m-puk"], 5).turns).toEqual([puk, yuki]);
  });

  it("Sequential without a targeted enabled agent keeps Max rounds", () => {
    expect(planTurns("sequential", all, [], 2).turns).toEqual([...all, ...all]);
    // A mention of a person or a switched-off agent is not among the enabled agents.
    expect(planTurns("sequential", all, ["m-red"], 1).turns).toEqual(all);
    expect(planTurns("sequential", all, ["m-off"], 1).turns).toEqual(all);
  });

  it("Parallel + @mention: only the mentioned enabled agents reply, in parallel, once each", () => {
    const plan = planTurns("parallel", all, ["m-ani"], 1);
    expect(plan.parallel).toBe(true);
    expect(plan.turns).toEqual([ani]);
    expect(planTurns("parallel", all, ["m-puk", "m-yuki"], 1).turns).toEqual([yuki, puk]);
  });

  it("Parallel without a targeted enabled agent answers with every enabled agent", () => {
    expect(planTurns("parallel", all, [], 1).turns).toEqual(all);
    expect(planTurns("parallel", all, ["m-red"], 1).turns).toEqual(all);
  });
});

describe("listening agents and a person's @mentions", () => {
  const t0 = Date.parse("2026-12-28T10:00:00Z");
  const at = new Date(t0).toISOString();

  it("Parallel: an unmentioned listening agent skips the message, a mentioned one gets it after its release", () => {
    const row = { ...person("@Yuki hi", ["m-yuki"]), release_delays_ms: { "m-puk": 0, "m-yuki": 4000 }, created_at: at, trigger_message: null };
    const ctx = { room: parallel, members };
    expect(parallelWaitVerdict(row, "m-puk", t0 + 10_000, ctx)).toBe("skip");
    expect(parallelWaitVerdict(row, "m-yuki", t0 + 1000, ctx)).toBe("pending");
    expect(parallelWaitVerdict(row, "m-yuki", t0 + 4000, ctx)).toBe("deliver");
  });

  it("Parallel: no mention, @everyone, or a mention of a person leaves the usual release rule", () => {
    const ctx = { room: parallel, members };
    for (const body of ["hi", "@everyone hi", "@Red hi"]) {
      const row = { ...person(body), release_delays_ms: { "m-puk": 0 }, created_at: at };
      expect(parallelWaitVerdict(row, "m-puk", t0, ctx)).toBe("deliver");
    }
  });

  it("Parallel: a reply in the run started by a targeted message is skipped by an unmentioned agent", () => {
    const reply = {
      sender_kind: "agent",
      sender_member_id: "m-yuki",
      mention_member_ids: [],
      body: "Here I am",
      release_delays_ms: null,
      created_at: at,
      trigger_message: person("@Yuki hi", ["m-yuki"]),
    };
    const ctx = { room: parallel, members };
    expect(parallelWaitVerdict(reply, "m-puk", t0, ctx)).toBe("skip");
    expect(parallelWaitVerdict(reply, "m-ani", t0, ctx)).toBe("skip");
    expect(parallelWaitVerdict(reply, "m-yuki", t0, ctx)).toBe("deliver");
  });

  const run = (planned: string[], next: number) => ({
    turn_mode: "sequential",
    status: "running",
    cancel_requested: false,
    planned_member_ids: planned,
    next_turn: next,
    external_turn_started_at: null,
  });

  it("Sequential: an unmentioned listening agent skips a targeted message; a mentioned one waits for its turn", () => {
    const ctx = { room: sequential, members };
    const row = {
      ...person("@Yuki @Ani hi", ["m-yuki", "m-ani"]),
      created_at: at,
      trigger_run: run(["m-yuki", "m-ani"], 1),
      reply_run: null,
      trigger_message: null,
    };
    expect(sequentialWaitVerdict(row, "m-puk", t0, ctx)).toBe("skip");
    expect(sequentialWaitVerdict(row, "m-yuki", t0, ctx)).toBe("deliver");
    expect(sequentialWaitVerdict(row, "m-ani", t0, ctx)).toBe("pending");
    const later = { ...row, trigger_run: run(["m-yuki", "m-ani"], 2) };
    expect(sequentialWaitVerdict(later, "m-ani", t0, ctx)).toBe("deliver");
    expect(sequentialWaitVerdict(later, "m-puk", t0, ctx)).toBe("skip");
  });

  it("Sequential: before any run exists, an unmentioned agent skips a targeted message instead of waiting", () => {
    const ctx = { room: sequential, members };
    const row = { ...person("@Yuki hi", ["m-yuki"]), created_at: at, trigger_run: null, reply_run: null };
    expect(sequentialWaitVerdict(row, "m-puk", t0, ctx)).toBe("skip");
    expect(sequentialWaitVerdict(row, "m-yuki", t0, ctx)).toBe("pending");
  });

  it("Sequential: a message with no targeted mention keeps the queue for everyone", () => {
    const ctx = { room: sequential, members };
    const row = { ...person("hi"), created_at: at, trigger_run: run(["m-yuki", "m-ani", "m-puk"], 1), reply_run: null };
    expect(sequentialWaitVerdict(row, "m-puk", t0, ctx)).toBe("pending");
    expect(leftOutByMention(sequential, person("@everyone @Yuki"), "m-puk", members)).toBe(false);
  });
});

describe("webhook filtering follows the same targets", () => {
  it("a Parallel or Sequential message that mentions only Yuki does not select Puk", () => {
    const targets = mentionTargets(parallel, person("@Yuki hi", ["m-yuki"]), members);
    expect(targets).toEqual(["m-yuki"]);
    expect(targets.includes("m-puk")).toBe(false);
    expect(mentionTargets(sequential, person("@Puk hi", ["m-puk"]), members)).toEqual(["m-puk"]);
  });
});
