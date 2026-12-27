import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn() }));

import { AUTO_NEEDS_API_AGENT, autoModeAvailable, orchestratorAgents, planAutoDecision, planAutoReplies, type AutoCandidate, type OrchestratorAgent } from "@/lib/auto-mode";
import { AUTO_CHOICE_GRACE_MS, autoWaitVerdict, waitForMessages, type AutoWaitRow, type WaitRow } from "@/lib/listening";
import { createRoom, updateRoomSettings } from "@/lib/rooms.server";
import { NEW_SEQUENTIAL_ROOM_ROUNDS, newRoomMaxRounds, newRoomTurnMode } from "@/lib/turns";

const agent = (id: string, owner_id: string, connector = "openai_compatible", model: string | null = "gpt", created_at = "2026-01-01T00:00:00Z"): OrchestratorAgent => ({ id, owner_id, connector, model, created_at });

describe("who may be the Room Orchestrator (BYOK)", () => {
  it("uses an API agent sitting in the room first", () => {
    const inRoom = [agent("yuki", "gin", "mcp_remote"), agent("grok", "ann")];
    expect(orchestratorAgents(inRoom, [agent("owner-api", "gin")], "gin").map((a) => a.id)).toEqual(["grok", "owner-api"]);
  });

  it("uses the room owner's saved API agent when the room has none, oldest first", () => {
    const inRoom = [agent("yuki", "gin", "mcp_remote"), agent("romeo", "gin", "external")];
    const saved = [agent("newer", "gin", "openai_compatible", "m", "2026-05-01T00:00:00Z"), agent("older", "gin", "openai_compatible", "m", "2026-02-01T00:00:00Z")];
    expect(orchestratorAgents(inRoom, saved, "gin").map((a) => a.id)).toEqual(["older", "newer"]);
  });

  it("never uses an API agent saved by anyone other than the room owner", () => {
    expect(orchestratorAgents([], [agent("anns", "ann"), agent("bobs", "bob")], "gin")).toEqual([]);
    expect(orchestratorAgents([], [agent("anns", "ann"), agent("gins", "gin")], "gin").map((a) => a.id)).toEqual(["gins"]);
  });

  it("skips saved agents that are not API agents or have no model, and lists none twice", () => {
    const mine = agent("mine", "gin");
    expect(orchestratorAgents([mine], [mine, agent("companion", "gin", "mcp_remote"), agent("empty", "gin", "openai_compatible", null)], "gin")).toEqual([mine]);
  });

  it("asks only the room owner's saved agents, and never adds one to the room", () => {
    const server = readFileSync("src/lib/auto-mode.server.ts", "utf8");
    expect(server).toContain('.eq("owner_id", room.created_by).in("connector", ORCHESTRATOR_CONNECTORS)');
    expect(server).toContain("orchestratorAgents(inRoom, saved ?? [], room.created_by)");
    expect(server).not.toMatch(/room_members"\)\s*\.(insert|update|upsert)/);
  });
});

describe("Auto fallback without a working orchestrator", () => {
  const all: AutoCandidate[] = ["yuki", "ani", "puk"].map((n) => ({ memberId: n, name: n, role: null }));
  const base = { candidates: all, mentionedIds: [] as string[], llm: null };

  it("answers a human message with every agent in room order, as a Sequential fallback for that turn", () => {
    expect(planAutoDecision({ ...base, senderKind: "user" })).toEqual({ memberIds: ["yuki", "ani", "puk"], together: false, fallback: true });
    const counted = all.map((c, i) => ({ ...c, recentMessages: [3, 2, 0][i] ?? 0 }));
    expect(planAutoReplies({ ...base, candidates: counted, senderKind: "user" })).toEqual(["yuki", "ani", "puk"]);
  });

  it("answers with only the @mentioned agents when there are any", () => {
    expect(planAutoReplies({ ...base, senderKind: "user", mentionedIds: ["ani"] })).toEqual(["ani"]);
  });

  it("lets nobody answer an agent's or incoming agent's message, mentions included", () => {
    expect(planAutoReplies({ ...base, senderKind: "agent" })).toEqual([]);
    expect(planAutoReplies({ ...base, senderKind: "external", mentionedIds: ["puk"] })).toEqual([]);
    expect(planAutoReplies({ ...base, senderKind: "external", llm: ["yuki"] })).toEqual([]);
  });

  it("keeps the whole sequence of a working orchestrator, in its order", () => {
    expect(planAutoReplies({ ...base, senderKind: "user", llm: ["puk", "yuki", "ani"] })).toEqual(["puk", "yuki", "ani"]);
  });

  it("never answers at once: fallback, orchestrator picks and mentions all go one after the other", () => {
    expect(planAutoDecision({ ...base, senderKind: "user" }).together).toBe(false);
    expect(planAutoDecision({ ...base, senderKind: "user", llm: ["yuki", "ani", "puk"] }).together).toBe(false);
    expect(planAutoDecision({ ...base, senderKind: "user", mentionedIds: ["ani"] }).together).toBe(false);
    expect(planAutoDecision({ ...base, senderKind: "external" }).together).toBe(false);
  });
});

// ---- A small in-memory database for the server checks ----
type Row = Record<string, unknown>;
function database(tables: Record<string, Row[]>) {
  from.mockImplementation((name: string) => {
    const rows = (tables[name] ??= []);
    let op = "select";
    let patch: Row = {};
    let inserted: Row[] = [];
    const tests: ((r: Row) => boolean)[] = [];
    const run = () => {
      if (op === "insert") return inserted;
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (op === "update") for (const r of hit) Object.assign(r, patch);
      return hit;
    };
    const chain = {
      select: () => chain,
      order: () => chain,
      update: (p: Row) => ((op = "update"), (patch = p), chain),
      insert: (r: Row | Row[]) => {
        op = "insert";
        inserted = (Array.isArray(r) ? r : [r]).map((x, i) => ({ id: `${name}-${rows.length + i + 1}`, ...x }));
        rows.push(...inserted);
        return chain;
      },
      eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
      in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), chain),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: run(), error: null }),
    };
    return chain;
  });
  return tables;
}

describe("new rooms", () => {
  beforeEach(() => vi.resetAllMocks());

  it("start in Sequential with 2 rounds when the creator has no API agent, and in Auto when they have one", () => {
    expect(newRoomTurnMode("group", false, false)).toBe("sequential");
    expect(NEW_SEQUENTIAL_ROOM_ROUNDS).toBe(2);
    expect(newRoomMaxRounds("sequential")).toEqual({ max_auto_turns: 2 });
    for (const mode of ["auto", "parallel", "mentioned"] as const) expect(newRoomMaxRounds(mode)).toEqual({});
    expect(newRoomTurnMode("group", false, true)).toBe("auto");
    expect(newRoomTurnMode("direct", false, false)).toBe("parallel");
    expect(newRoomTurnMode("group", true, false)).toBe("mentioned");
  });

  it("are created with that mode on the server", async () => {
    const db = database({ profiles: [{ id: "gin", display_name: "Gin" }], rooms: [], room_members: [], agents: [{ id: "yuki", owner_id: "gin", connector: "mcp_remote" }, { id: "api", owner_id: "ann", connector: "openai_compatible" }] });
    await createRoom("gin", { name: "Lab", kind: "group", agentIds: [] });
    expect(db["rooms"]?.[0]).toMatchObject({ turn_mode: "sequential", max_auto_turns: 2 });
    // 1:1 and agent-only rooms keep their mode and the database's default Max rounds.
    await createRoom("gin", { name: "Yuki", kind: "direct", agentIds: ["yuki"] });
    expect(db["rooms"]?.[1]?.["turn_mode"]).toBe("parallel");
    expect(db["rooms"]?.[1]).not.toHaveProperty("max_auto_turns");
    await createRoom("gin", { name: "Gifts", kind: "group", agentIds: [], agentOnly: { cadenceDays: 7, turnsPerAgent: 4, roundMinutes: 30 } });
    expect(db["rooms"]?.[2]?.["turn_mode"]).toBe("mentioned");
    expect(db["rooms"]?.[2]).not.toHaveProperty("max_auto_turns");
    db["agents"]?.push({ id: "mine", owner_id: "gin", connector: "openai_compatible" });
    await createRoom("gin", { name: "Lab 2", kind: "group", agentIds: [] });
    expect(db["rooms"]?.[3]?.["turn_mode"]).toBe("auto");
    expect(db["rooms"]?.[3]).not.toHaveProperty("max_auto_turns");
  });
});

describe("switching a room to Auto", () => {
  beforeEach(() => vi.resetAllMocks());
  const room = () => ({ id: "r1", name: "Lab", created_by: "gin", turn_mode: "parallel" });
  const seats = [
    { id: "m-gin", room_id: "r1", kind: "user", user_id: "gin", enabled: true, agent_id: null },
    { id: "m-yuki", room_id: "r1", kind: "agent", agent_id: "yuki", enabled: true },
  ];

  it("needs an API agent in the room or in the owner's My Agents", () => {
    expect(AUTO_NEEDS_API_AGENT).toBe("✨ Natural mode requires at least one API or Local LLM agent in My Agents or in this room.");
    expect(autoModeAvailable(false, false)).toBe(false);
    expect(autoModeAvailable(true, false)).toBe(true);
    expect(autoModeAvailable(false, true)).toBe(true);
  });

  it("is refused, and the room keeps its mode, when there is no API agent anywhere", async () => {
    const db = database({ rooms: [room()], room_members: seats, messages: [], agents: [{ id: "yuki", owner_id: "gin", connector: "mcp_remote" }, { id: "anns", owner_id: "ann", connector: "openai_compatible" }] });
    await expect(updateRoomSettings("gin", "r1", { turnMode: "auto" })).rejects.toThrow(AUTO_NEEDS_API_AGENT);
    expect(db["rooms"]?.[0]?.["turn_mode"]).toBe("parallel");
    expect(db["messages"]).toHaveLength(0);
    // The other modes are not affected.
    await expect(updateRoomSettings("gin", "r1", { turnMode: "sequential" })).resolves.toEqual({ ok: true });
  });

  it("works when the owner has a saved API agent that is not in the room", async () => {
    const db = database({ rooms: [room()], room_members: seats, messages: [], agents: [{ id: "yuki", owner_id: "gin", connector: "mcp_remote" }, { id: "mine", owner_id: "gin", connector: "openai_compatible" }] });
    await expect(updateRoomSettings("gin", "r1", { turnMode: "auto" })).resolves.toEqual({ ok: true });
    expect(db["rooms"]?.[0]?.["turn_mode"]).toBe("auto");
    expect(db["room_members"]).toHaveLength(2);
  });

  it("works when the room has an enabled API agent of another member, not a switched-off one", async () => {
    const withApi = (enabled: boolean) => database({ rooms: [room()], room_members: [...seats, { id: "m-grok", room_id: "r1", kind: "agent", agent_id: "grok", enabled }], messages: [], agents: [{ id: "grok", owner_id: "ann", connector: "openai_compatible" }] });
    withApi(true);
    await expect(updateRoomSettings("gin", "r1", { turnMode: "auto" })).resolves.toEqual({ ok: true });
    withApi(false);
    await expect(updateRoomSettings("gin", "r1", { turnMode: "auto" })).rejects.toThrow(AUTO_NEEDS_API_AGENT);
  });

  it("is also refused by the database for a direct update, leaving rooms already in Auto alone", () => {
    const sql = readFileSync("drizzle/migrations/0019_auto_mode_needs_api_agent.sql", "utf8");
    expect(sql).toContain("BEFORE INSERT OR UPDATE OF turn_mode ON public.rooms");
    expect(sql).toContain("NEW.turn_mode = 'auto'");
    expect(sql).toContain("OLD.turn_mode IS DISTINCT FROM 'auto'");
    expect(sql).toContain("a.owner_id = p_owner_id");
    // The database keeps its own wording: it is never shown to people.
    expect(sql).toContain("Auto mode requires at least one API agent in My Agents or in this room.");
  });
});

describe("wait_for_messages in an Auto room", () => {
  const NOW = Date.parse("2026-12-23T12:00:00Z");
  type Row = WaitRow & AutoWaitRow;
  const row = (seq: number, patch: Partial<Row> = {}): Row => ({ seq, sender_member_id: "human", sender_kind: "user", mention_member_ids: [], auto_reply_member_ids: [], created_at: new Date(NOW).toISOString(), ...patch });
  function listen(rows: Row[], opts: { sinceId?: number; seconds?: number; onPoll?: (clock: number) => void } = {}) {
    let clock = NOW;
    return waitForMessages<Row>({
      sinceId: opts.sinceId ?? 0,
      timeoutSeconds: opts.seconds ?? 5,
      selfMemberId: "romeo",
      latestId: async () => 0,
      fetchAfter: async (seq) => rows.filter((r) => r.seq > seq),
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        opts.onPoll?.(clock - NOW);
      },
      verdict: (r) => autoWaitVerdict(r, "romeo", clock),
    });
  }

  it("wakes the agent the Room Orchestrator chose", async () => {
    const chosen = row(2, { auto_reply_member_ids: ["romeo"] });
    expect(await listen([row(1, { auto_reply_member_ids: ["yuki"] }), chosen])).toEqual({ messages: [chosen], nextSinceId: 2, timedOut: false });
  });

  it("wakes an agent the message @mentions, whatever was chosen", async () => {
    const mentioned = row(1, { mention_member_ids: ["romeo"], auto_reply_member_ids: [] });
    expect((await listen([mentioned])).messages).toEqual([mentioned]);
    expect(autoWaitVerdict(row(1, { mention_member_ids: ["romeo"], auto_reply_member_ids: null }), "romeo", NOW)).toBe("deliver");
  });

  it("does not wake an agent that was not chosen, and moves past those messages for good", async () => {
    const result = await listen([row(1, { auto_reply_member_ids: ["yuki"] }), row(2), row(3, { sender_member_id: "romeo", sender_kind: "external" })]);
    expect(result).toEqual({ messages: [], nextSinceId: 3, timedOut: true });
  });

  it("waits for a choice that is still being made instead of skipping the message", async () => {
    const pending = row(2, { auto_reply_member_ids: null });
    const rows = [row(1, { auto_reply_member_ids: ["yuki"] }), pending];
    const result = await listen(rows, {
      onPoll: (elapsed) => {
        if (elapsed >= 2000) pending.auto_reply_member_ids = ["romeo"];
      },
    });
    expect(result).toEqual({ messages: [pending], nextSinceId: 2, timedOut: false });
  });

  it("times out before a message whose choice is still missing, so the next call checks it again", async () => {
    const result = await listen([row(1), row(2, { auto_reply_member_ids: null }), row(3, { auto_reply_member_ids: ["romeo"] })]);
    expect(result).toEqual({ messages: [], nextSinceId: 1, timedOut: true });
  });

  it("never blocks on a message whose choice was never recorded: after the grace time only a mention counts", () => {
    const old = new Date(NOW - AUTO_CHOICE_GRACE_MS - 1).toISOString();
    expect(AUTO_CHOICE_GRACE_MS).toBe(30_000);
    expect(autoWaitVerdict(row(1, { auto_reply_member_ids: null }), "romeo", NOW)).toBe("pending");
    expect(autoWaitVerdict(row(1, { auto_reply_member_ids: null, created_at: old }), "romeo", NOW)).toBe("skip");
    expect(autoWaitVerdict(row(1, { auto_reply_member_ids: null, created_at: old, mention_member_ids: ["romeo"] }), "romeo", NOW)).toBe("deliver");
    // A room notice gets no choice at all, so it must not hold the wait.
    expect(autoWaitVerdict(row(1, { auto_reply_member_ids: null, sender_kind: "system" }), "romeo", NOW)).toBe("skip");
  });

  it("applies only to Auto rooms that are not agent-only, and leaves read_room_messages complete", () => {
    const mcp = readFileSync("src/lib/room-mcp.server.ts", "utf8");
    expect(mcp).toContain("const rule = waitRule(waitRoom);");
    expect(mcp).toMatch(/rule === "auto"\s*\? \(row\) => autoWaitVerdict\(row, seat\.memberId, Date\.now\(\)\)/);
    const read = mcp.slice(mcp.indexOf('case "read_room_messages"'), mcp.indexOf('case "post_room_message"'));
    expect(read).not.toContain("auto_reply_member_ids");
    expect(read).toContain('.eq("human_only", false)');
    const wait = mcp.slice(mcp.indexOf('case "wait_for_messages"'), mcp.indexOf('case "read_blackboard"'));
    expect(wait).toContain('.eq("human_only", false)');
  });

  it("keeps the other modes as they were: every message from someone else is returned", async () => {
    const rows = [row(1, { auto_reply_member_ids: null }), row(2, { auto_reply_member_ids: ["yuki"] })];
    const result = await waitForMessages<Row>({ sinceId: 0, timeoutSeconds: 1, selfMemberId: "romeo", latestId: async () => 0, fetchAfter: async (seq) => rows.filter((r) => r.seq > seq), now: () => NOW, sleep: async () => undefined });
    expect(result).toEqual({ messages: rows, nextSinceId: 2, timedOut: false });
  });
});

describe("uploaded avatars belong to their owner", () => {
  const sql = readFileSync("drizzle/migrations/0018_avatar_upload_ownership.sql", "utf8");

  it("takes away the browser's right to write a profile avatar, keeping the display name", () => {
    expect(sql).toContain("REVOKE UPDATE (avatar_url), INSERT (avatar_url) ON public.profiles FROM anon, authenticated;");
    expect(sql).not.toMatch(/REVOKE[^;]*display_name/i);
    expect(sql).not.toMatch(/GRANT\s+(UPDATE|INSERT|ALL)/i);
  });

  it("refuses an upload outside the owner's folder on profiles and agents, before it is copied to rooms", () => {
    expect(sql).toContain("split_part(substr(NEW.avatar_url, 8), '/', 1) IS DISTINCT FROM owner_id");
    expect(sql).toContain("CREATE TRIGGER profiles_guard_avatar BEFORE INSERT OR UPDATE ON public.profiles");
    expect(sql).toContain("EXECUTE FUNCTION public.guard_avatar_owner('id')");
    expect(sql).toContain("CREATE TRIGGER agents_guard_avatar BEFORE INSERT OR UPDATE ON public.agents");
    expect(sql).toContain("EXECUTE FUNCTION public.guard_avatar_owner('owner_id')");
    // BEFORE triggers run in name order: the guard must come before the copy onto room memberships.
    expect("profiles_guard_avatar" < "profiles_sync_member_name").toBe(true);
    expect("agents_guard_avatar" < "agents_sync_member").toBe(true);
  });

  it("only looks at uploads, so presets, https links and no avatar keep working", () => {
    expect(sql).toContain("IF NEW.avatar_url LIKE 'upload:%' AND");
  });

  it("keeps the app's own profile save going through the ownership check", () => {
    expect(readFileSync("src/lib/profile.server.ts", "utf8")).toContain("avatar_url: normalizeAvatar(input.avatar, userId)");
  });
});
