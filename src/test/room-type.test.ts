import { beforeEach, describe, expect, it, vi } from "vitest";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn() }));
vi.mock("@/lib/crypto.server", () => ({ randomToken: vi.fn(() => "invite-token-abcdefgh") }));

import { enterNotice, humansInside, leaveNotice, leaveScheduleDefaults, planEnter, planLeave, SCHEDULE_REQUIRED_ERROR, type RoomTypeState, type Seat } from "@/lib/room-type";
import { acceptInvite, createInvite, createRoom, enterRoom, removeMember, sendMessage } from "@/lib/rooms.server";

const now = new Date("2026-12-23T12:00:00Z");
const DAY = 24 * 60 * 60_000;
const human: RoomTypeState = { room_type: "human", initial_room_type: "human", cadence_days: 7, turns_per_agent: null, round_minutes: 30 };
const agentOnly: RoomTypeState = { room_type: "agent_only", initial_room_type: "agent_only", cadence_days: 3, turns_per_agent: 6, round_minutes: 15 };
const seat = (id: string, in_room = true, kind = "user"): Seat => ({ id, kind, in_room });

describe("who is inside a room", () => {
  it("counts only people who are inside, never agents or observers", () => {
    const members = [seat("owner", false), seat("ann"), seat("bob"), seat("yuki", true, "agent")];
    expect(humansInside(members)).toBe(2);
    expect(humansInside(members, "ann")).toBe(1);
  });
});

describe("a human entering", () => {
  it("turns an agent-only room into a human room, stops the schedule and the running round", () => {
    expect(planEnter(agentOnly)).toEqual({ becomesHuman: true, roomPatch: { room_type: "human", next_round_at: null }, stopRound: true });
  });

  it("leaves the saved cadence, turns, time limit, goal and original type untouched", () => {
    const patch = planEnter(agentOnly).roomPatch ?? {};
    expect(Object.keys(patch).sort()).toEqual(["next_round_at", "room_type"]);
  });

  it("changes nothing in a room that is already a human room", () => {
    expect(planEnter(human)).toEqual({ becomesHuman: false, roomPatch: null, stopRound: false });
  });

  it("says so in the room", () => {
    expect(enterNotice("Gin", "entered", true)).toBe("Gin entered the room. Switched to a human room; agent-only schedule stopped.");
    expect(enterNotice("Ann", "joined", false)).toBe("Ann joined the room.");
  });
});

describe("a human leaving", () => {
  it("keeps a human room human while someone else is still inside", () => {
    const members = [seat("owner"), seat("ann")];
    expect(planLeave({ room: human, members, memberId: "ann", now })).toEqual({ outcome: "stays_human" });
    expect(planLeave({ room: human, members, memberId: "owner", now })).toEqual({ outcome: "stays_human" });
  });

  it("asks for cadence, turns and time limit when the last human leaves a room created as a human room", () => {
    expect(planLeave({ room: human, members: [seat("owner")], memberId: "owner", now })).toEqual({ outcome: "needs_schedule" });
  });

  it("converts to agent-only with the schedule that was given, counting the next round from now", () => {
    const plan = planLeave({ room: human, members: [seat("owner")], memberId: "owner", schedule: { cadenceDays: 2, turnsPerAgent: 5, roundMinutes: 60 }, now });
    expect(plan).toEqual({
      outcome: "to_agent_only",
      reused: false,
      roomPatch: { room_type: "agent_only", cadence_days: 2, turns_per_agent: 5, round_minutes: 60, schedule_paused: false, next_round_at: new Date(now.getTime() + 2 * DAY).toISOString() },
    });
  });

  it("accepts Unlimited turns and keeps the schedule within its limits", () => {
    const plan = planLeave({ room: human, members: [seat("owner")], memberId: "owner", schedule: { cadenceDays: 99, turnsPerAgent: null, roundMinutes: 500 }, now });
    expect(plan.outcome === "to_agent_only" && plan.roomPatch).toMatchObject({ cadence_days: 30, turns_per_agent: null, round_minutes: 60 });
  });

  it("reuses the saved schedule without asking when the room was created as agent-only", () => {
    const backToAgents = { ...agentOnly, room_type: "human" };
    const plan = planLeave({ room: backToAgents, members: [seat("owner"), seat("yuki", true, "agent")], memberId: "owner", now });
    expect(plan).toEqual({
      outcome: "to_agent_only",
      reused: true,
      roomPatch: { room_type: "agent_only", cadence_days: 3, turns_per_agent: 6, round_minutes: 15, schedule_paused: false, next_round_at: new Date(now.getTime() + 3 * DAY).toISOString() },
    });
    // Even a schedule sent along is ignored: the saved one wins.
    const sent = planLeave({ room: backToAgents, members: [seat("owner")], memberId: "owner", schedule: { cadenceDays: 1, turnsPerAgent: 1, roundMinutes: 5 }, now });
    expect(sent.outcome === "to_agent_only" && sent.roomPatch.cadence_days).toBe(3);
  });

  it("applies the same rule when the owner removes the last invited human while observing", () => {
    const members = [seat("owner", false), seat("ann")];
    expect(planLeave({ room: human, members, memberId: "ann", now })).toEqual({ outcome: "needs_schedule" });
  });

  it("changes nothing when an observer leaves, or in an agent-only room", () => {
    expect(planLeave({ room: human, members: [seat("owner", false), seat("ann")], memberId: "owner", now })).toEqual({ outcome: "unchanged" });
    expect(planLeave({ room: agentOnly, members: [seat("owner", false)], memberId: "owner", now })).toEqual({ outcome: "unchanged" });
  });

  it("prefills the schedule form from what the room has saved", () => {
    expect(leaveScheduleDefaults({ ...human, cadence_days: 14, turns_per_agent: 3, round_minutes: 60 })).toEqual({ cadenceDays: 14, turnsPerAgent: 3, roundMinutes: 60 });
  });

  it("explains the switch in the room", () => {
    const plan = planLeave({ room: { ...agentOnly, room_type: "human" }, members: [seat("owner")], memberId: "owner", now });
    expect(leaveNotice("Gin", "stepped_out", plan)).toBe(
      "Gin left the conversation. No human is inside any more: the room returned to agent-only mode with its saved schedule (every 3 days, 6 turns per agent, up to 15 minutes a round).",
    );
    expect(leaveNotice("Ann", "left", { outcome: "stays_human" })).toBe("Ann left the room.");
    expect(leaveNotice("Ann", "removed", { outcome: "stays_human" })).toBe("Ann was removed from the room.");
  });
});

// ---- The same rules through the server functions, on a small in-memory database ----

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

function database(tables: Tables) {
  let seq = 0;
  from.mockImplementation((name: string) => {
    const rows = (tables[name] ??= []);
    let op: "select" | "update" | "delete" | "insert" = "select";
    let patch: Row = {};
    let inserted: Row[] = [];
    const tests: ((r: Row) => boolean)[] = [];
    const run = () => {
      if (op === "insert") return inserted;
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (op === "update") for (const r of hit) Object.assign(r, patch);
      if (op === "delete") for (const r of hit) rows.splice(rows.indexOf(r), 1);
      return hit;
    };
    const chain = {
      select: () => chain,
      order: () => chain,
      update: (p: Row) => ((op = "update"), (patch = p), chain),
      delete: () => ((op = "delete"), chain),
      insert: (r: Row | Row[]) => {
        op = "insert";
        inserted = (Array.isArray(r) ? r : [r]).map((x) => ({ id: `${name}-${++seq}`, ...(name === "room_members" ? { in_room: true } : {}), ...x }));
        rows.push(...inserted);
        return chain;
      },
      eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
      neq: (k: string, v: unknown) => (tests.push((r) => r[k] !== v), chain),
      is: (k: string, v: unknown) => (tests.push((r) => (r[k] ?? null) === v), chain),
      in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), chain),
      gt: (k: string, v: string) => (tests.push((r) => String(r[k]) > v), chain),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: run(), error: null }),
    };
    return chain;
  });
  return tables;
}

const schedule = { cadence_days: 7, turns_per_agent: 4, round_minutes: 30, schedule_paused: false, goal_note_id: "goal-note" };
function agentOnlyRoom() {
  return database({
    profiles: [{ id: "ann", display_name: "Ann" }],
    rooms: [{ id: "r1", name: "Gifts", created_by: "gin", room_type: "agent_only", initial_room_type: "agent_only", next_round_at: "2026-12-30T12:00:00Z", ...schedule }],
    room_members: [{ id: "m-gin", room_id: "r1", kind: "user", user_id: "gin", display_name: "Gin", in_room: false }],
    agent_only_rounds: [{ id: "round-1", room_id: "r1", status: "running" }],
    room_invites: [],
    room_runs: [],
    messages: [],
  });
}
function humanRoom(initial: "human" | "agent_only", people: Row[]) {
  return database({
    rooms: [{ id: "r1", name: "Lab", created_by: "gin", room_type: "human", initial_room_type: initial, next_round_at: null, ...schedule }],
    room_members: people.map((p) => ({ room_id: "r1", kind: "user", in_room: true, ...p })),
    room_runs: [{ id: "run-1", room_id: "r1", status: "running" }],
    agent_only_rounds: [],
    messages: [],
  });
}
const gin = { id: "m-gin", user_id: "gin", display_name: "Gin" };
const ann = { id: "m-ann", user_id: "ann", display_name: "Ann" };
const lastMessage = (db: Tables) => String(db["messages"]?.at(-1)?.["body"]);

describe("room type on the server", () => {
  beforeEach(() => vi.resetAllMocks());

  it("creates an agent-only room with its owner observing, and a human room with its owner inside", async () => {
    const db = database({ profiles: [{ id: "gin", display_name: "Gin" }], rooms: [], room_members: [], agents: [] });
    await createRoom("gin", { name: "Gifts", kind: "group", agentIds: [], agentOnly: { cadenceDays: 7, turnsPerAgent: 4, roundMinutes: 30 } });
    await createRoom("gin", { name: "Lab", kind: "group", agentIds: [] });
    expect(db["rooms"]?.[0]).toMatchObject({ room_type: "agent_only", initial_room_type: "agent_only" });
    expect(db["rooms"]?.[1]?.["room_type"]).toBeUndefined(); // the database default: human
    expect(db["room_members"]?.map((m) => m["in_room"])).toEqual([false, true]);
  });

  it("keeps an agent-only room agent-only while an invite link is unused", async () => {
    const db = agentOnlyRoom();
    await createInvite("gin", "r1");
    expect(db["room_invites"]).toHaveLength(1);
    expect(db["rooms"]?.[0]).toMatchObject({ room_type: "agent_only", next_round_at: "2026-12-30T12:00:00Z" });
    expect(db["agent_only_rounds"]?.[0]?.["status"]).toBe("running");
  });

  it("converts to a human room when the invited person actually joins", async () => {
    const db = agentOnlyRoom();
    db["room_invites"]?.push({ id: "inv", room_id: "r1", token: "tok-1234567890", used_at: null, revoked_at: null, expires_at: "2999-01-01T00:00:00Z" });
    await acceptInvite("ann", "tok-1234567890");
    expect(db["rooms"]?.[0]).toMatchObject({ room_type: "human", next_round_at: null, initial_room_type: "agent_only", ...schedule });
    expect(db["agent_only_rounds"]?.[0]?.["status"]).toBe("stopped");
    expect(db["room_members"]?.find((m) => m["user_id"] === "ann")?.["in_room"]).toBe(true);
    expect(lastMessage(db)).toBe("Ann joined the room. Switched to a human room; agent-only schedule stopped.");
  });

  it("Enter room puts the owner inside, converts the room, stops the round and keeps the saved schedule", async () => {
    const db = agentOnlyRoom();
    await expect(enterRoom("gin", "r1")).resolves.toEqual({ becameHuman: true });
    expect(db["room_members"]?.[0]?.["in_room"]).toBe(true);
    expect(db["rooms"]?.[0]).toMatchObject({ room_type: "human", next_round_at: null, initial_room_type: "agent_only", ...schedule });
    expect(db["agent_only_rounds"]?.[0]).toMatchObject({ status: "stopped", finished_at: expect.any(String) });
    expect(lastMessage(db)).toBe("Gin entered the room. Switched to a human room; agent-only schedule stopped.");
  });

  it("only someone inside may write", async () => {
    humanRoom("human", [{ ...gin, in_room: false }, ann]);
    await expect(sendMessage("gin", "r1", "hello")).rejects.toThrow(/Enter room/);
  });

  it("an invited person leaving while the owner is inside loses their seat and the room stays human", async () => {
    const db = humanRoom("human", [gin, ann]);
    await expect(removeMember("ann", "m-ann")).resolves.toEqual({ left: true, becameAgentOnly: false });
    expect(db["room_members"]?.map((m) => m["id"])).toEqual(["m-gin"]);
    expect(db["rooms"]?.[0]?.["room_type"]).toBe("human");
    expect(db["room_runs"]?.[0]?.["status"]).toBe("running");
  });

  it("the owner leaving only steps out and keeps the room", async () => {
    const db = humanRoom("human", [gin, ann]);
    await expect(removeMember("gin", "m-gin")).resolves.toEqual({ left: false, becameAgentOnly: false });
    expect(db["room_members"]?.find((m) => m["id"] === "m-gin")).toMatchObject({ in_room: false, user_id: "gin" });
    expect(db["rooms"]?.[0]?.["room_type"]).toBe("human");
  });

  it("refuses the last human of a human-created room without a schedule, and nobody leaves", async () => {
    const db = humanRoom("human", [gin]);
    await expect(removeMember("gin", "m-gin")).rejects.toThrow(SCHEDULE_REQUIRED_ERROR);
    expect(db["room_members"]?.[0]?.["in_room"]).toBe(true);
    expect(db["rooms"]?.[0]?.["room_type"]).toBe("human");
  });

  it("converts to agent-only with the given schedule and cancels replies in progress", async () => {
    const db = humanRoom("human", [gin]);
    await expect(removeMember("gin", "m-gin", { cadenceDays: 1, turnsPerAgent: null, roundMinutes: 15 })).resolves.toEqual({ left: false, becameAgentOnly: true });
    expect(db["rooms"]?.[0]).toMatchObject({ room_type: "agent_only", initial_room_type: "human", cadence_days: 1, turns_per_agent: null, round_minutes: 15, schedule_paused: false, next_round_at: expect.any(String) });
    expect(db["room_runs"]?.[0]).toMatchObject({ status: "stopped", cancel_requested: true });
    expect(lastMessage(db)).toMatch(/^Gin left the conversation\. No human is inside any more: switched to an agent-only room \(every day, unlimited turns, up to 15 minutes a round\)\.$/);
  });

  it("a room created as agent-only goes back with its saved schedule, without asking", async () => {
    const db = humanRoom("agent_only", [gin]);
    await expect(removeMember("gin", "m-gin")).resolves.toEqual({ left: false, becameAgentOnly: true });
    expect(db["rooms"]?.[0]).toMatchObject({ room_type: "agent_only", cadence_days: 7, turns_per_agent: 4, round_minutes: 30, schedule_paused: false, next_round_at: expect.any(String) });
    expect(lastMessage(db)).toMatch(/returned to agent-only mode with its saved schedule/);
  });

  it("the owner removing the last invited human while observing follows the same rule", async () => {
    const db = humanRoom("human", [{ ...gin, in_room: false }, ann]);
    await expect(removeMember("gin", "m-ann")).rejects.toThrow(SCHEDULE_REQUIRED_ERROR);
    expect(db["room_members"]).toHaveLength(2);
    await expect(removeMember("gin", "m-ann", { cadenceDays: 7, turnsPerAgent: 2, roundMinutes: 30 })).resolves.toEqual({ left: false, becameAgentOnly: true });
    expect(db["room_members"]?.map((m) => m["id"])).toEqual(["m-gin"]);
    expect(db["rooms"]?.[0]).toMatchObject({ room_type: "agent_only", turns_per_agent: 2 });
  });

  it("only the owner may remove someone else", async () => {
    humanRoom("human", [gin, ann]);
    await expect(removeMember("ann", "m-gin")).rejects.toThrow(/Only the room owner/);
  });
});
