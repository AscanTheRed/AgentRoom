import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { autoWaitVerdict, parallelWaitVerdict, waitForMessages, waitRule } from "@/lib/listening";
import {
  byReleaseOrder,
  drawParallelSchedule,
  PARALLEL_DELAY_CAP_MS,
  PARALLEL_STEP_MAX_MS,
  PARALLEL_STEP_MIN_MS,
  parallelReleaseDelays,
  parallelReleaseWaitMs,
  parseReleaseDelays,
} from "@/lib/turns";

const read = (path: string) => readFileSync(path, "utf8");
const created = "2026-12-24T10:00:00.000Z";
const t0 = new Date(created).getTime();

/** A repeatable stand-in for Math.random. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe("Parallel release delays", () => {
  it("releases the first agent at once and each next one 2 to 6 seconds later", () => {
    expect(PARALLEL_STEP_MIN_MS).toBe(2000);
    expect(PARALLEL_STEP_MAX_MS).toBe(6000);
    expect(parallelReleaseDelays(["a", "b", "c"], () => 0)).toEqual({ a: 0, b: 2000, c: 4000 });
    expect(parallelReleaseDelays(["a", "b", "c"], () => 0.999999)).toEqual({ a: 0, b: 6000, c: 12000 });
    expect(parallelReleaseDelays(["a", "b"], () => 0.5)).toEqual({ a: 0, b: 4000 });
    expect(parallelReleaseDelays([], () => 0)).toEqual({});
  });

  it("keeps every step within 2-6 seconds and the total at or under 18 seconds", () => {
    expect(PARALLEL_DELAY_CAP_MS).toBe(18000);
    for (let seed = 1; seed <= 50; seed++) {
      const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
      const delays = parallelReleaseDelays(ids, seeded(seed));
      expect(delays["a"]).toBe(0);
      for (let k = 1; k < ids.length; k++) {
        const now = delays[ids[k] ?? ""] ?? -1;
        const before = delays[ids[k - 1] ?? ""] ?? -1;
        expect(now).toBeLessThanOrEqual(18000);
        // A step is 2-6 seconds until the cap is reached; from then on agents share the cap.
        if (now < 18000) {
          expect(now - before).toBeGreaterThanOrEqual(2000);
          expect(now - before).toBeLessThanOrEqual(6000);
        } else {
          expect(now - before).toBeLessThanOrEqual(6000);
        }
      }
    }
    expect(parallelReleaseDelays(["a", "b", "c", "d", "e"], () => 0.999999)).toEqual({ a: 0, b: 6000, c: 12000, d: 18000, e: 18000 });
  });

  it("is deterministic with an injected random", () => {
    expect(parallelReleaseDelays(["a", "b", "c", "d"], seeded(7))).toEqual(parallelReleaseDelays(["a", "b", "c", "d"], seeded(7)));
  });
});

describe("Parallel schedule for a message", () => {
  const room = { turn_mode: "parallel", room_type: "human" };
  const members = [
    { id: "gin", kind: "user", enabled: true },
    { id: "yuki", kind: "agent", enabled: true }, // MCP Server
    { id: "ani", kind: "agent", enabled: true }, // API
    { id: "puk", kind: "agent", enabled: true }, // webhook
    { id: "romeo", kind: "agent", enabled: true }, // Muse
    { id: "token-bot", kind: "external", enabled: true }, // per-room token
    { id: "off", kind: "agent", enabled: false },
  ];

  it("includes every enabled agent seat, external ones too, and never people, switched-off agents or the sender", () => {
    const schedule = drawParallelSchedule(room, { senderKind: "user", senderMemberId: "gin" }, members, seeded(3));
    expect(Object.keys(schedule ?? {}).sort()).toEqual(["ani", "puk", "romeo", "token-bot", "yuki"]);
    const fromPuk = drawParallelSchedule(room, { senderKind: "external", senderMemberId: "puk" }, members, seeded(3));
    expect(Object.keys(fromPuk ?? {}).sort()).toEqual(["ani", "romeo", "token-bot", "yuki"]);
  });

  it("draws a random order: different draws put different agents first", () => {
    const firsts = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const schedule = drawParallelSchedule(room, { senderKind: "user", senderMemberId: "gin" }, members, seeded(seed)) ?? {};
      const first = Object.entries(schedule).filter(([, delay]) => delay === 0).map(([id]) => id);
      expect(first).toHaveLength(1);
      firsts.add(first[0] ?? "");
    }
    expect(firsts.size).toBeGreaterThan(2);
  });

  it("draws nothing outside Parallel, in agent-only rooms, and for replies or notices", () => {
    const human = { senderKind: "user", senderMemberId: "gin" };
    for (const mode of ["sequential", "mentioned", "auto"]) expect(drawParallelSchedule({ turn_mode: mode, room_type: "human" }, human, members)).toBeNull();
    expect(drawParallelSchedule({ turn_mode: "parallel", room_type: "agent_only" }, human, members)).toBeNull();
    expect(drawParallelSchedule(room, { senderKind: "agent", senderMemberId: "ani" }, members)).toBeNull();
    expect(drawParallelSchedule(room, { senderKind: "system", senderMemberId: null }, members)).toBeNull();
    expect(drawParallelSchedule(room, { senderKind: "user", senderMemberId: "gin", humanOnly: true }, members)).toBeNull();
  });

  it("reads a stored schedule back and refuses anything else", () => {
    expect(parseReleaseDelays({ a: 0, b: 3500 })).toEqual({ a: 0, b: 3500 });
    expect(parseReleaseDelays({ a: 99_000 })).toEqual({ a: 18000 });
    expect(parseReleaseDelays(null)).toBeNull();
    expect(parseReleaseDelays([1, 2])).toBeNull();
    expect(parseReleaseDelays({ a: "soon" })).toBeNull();
    expect(parseReleaseDelays({ a: -1 })).toBeNull();
  });

  it("waits until the message time plus the agent's delay, and not at all without a schedule", () => {
    const delays = { a: 0, b: 5000 };
    expect(parallelReleaseWaitMs(delays, "a", created, t0)).toBe(0);
    expect(parallelReleaseWaitMs(delays, "b", created, t0)).toBe(5000);
    expect(parallelReleaseWaitMs(delays, "b", created, t0 + 1200)).toBe(3800);
    expect(parallelReleaseWaitMs(delays, "b", created, t0 + 60_000)).toBe(0);
    expect(parallelReleaseWaitMs(delays, "b", created, t0 - 30_000)).toBe(5000);
    expect(parallelReleaseWaitMs(delays, "stranger", created, t0)).toBe(0);
    expect(parallelReleaseWaitMs(null, "b", created, t0)).toBe(0);
    expect(parallelReleaseWaitMs(delays, "b", "not a date", t0)).toBe(0);
  });

  it("calls the room's own agents in the drawn order", () => {
    const agents = [{ memberId: "yuki" }, { memberId: "ani" }, { memberId: "new" }];
    expect(byReleaseOrder(agents, { ani: 0, romeo: 3000, yuki: 7000 }).map((a) => a.memberId)).toEqual(["ani", "yuki", "new"]);
  });
});

describe("wait_for_messages in Parallel rooms", () => {
  const row = (seq: number, sender: string, delays: unknown, at = created) => ({
    seq,
    sender_member_id: sender,
    sender_kind: sender === "gin" ? "user" : "agent",
    mention_member_ids: [] as string[],
    auto_reply_member_ids: null,
    release_delays_ms: delays,
    created_at: at,
  });

  it("holds a message until the listener's release time, then delivers it", () => {
    const message = row(5, "gin", { romeo: 6000, yuki: 0 });
    expect(parallelWaitVerdict(message, "romeo", t0 + 1000)).toBe("pending");
    expect(parallelWaitVerdict(message, "romeo", t0 + 5999)).toBe("pending");
    expect(parallelWaitVerdict(message, "romeo", t0 + 6000)).toBe("deliver");
    expect(parallelWaitVerdict(message, "yuki", t0)).toBe("deliver");
    // A reply, a notice or an older message has no schedule: handed over at once.
    expect(parallelWaitVerdict(row(6, "ani", null), "romeo", t0)).toBe("deliver");
  });

  it("uses the Parallel rule only in Parallel rooms, the Auto rule only in Auto rooms, and none elsewhere", () => {
    expect(waitRule({ turn_mode: "parallel", room_type: "human" })).toBe("parallel");
    // A ✨ Natural group room is a queue like Sequential; only a 1:1 room keeps the Auto choice filter.
    expect(waitRule({ turn_mode: "auto", room_type: "human" })).toBe("sequential");
    expect(waitRule({ turn_mode: "auto", room_type: "human", kind: "direct" })).toBe("auto");
    // Sequential has a rule of its own (see sequential-queue.test.ts): it never uses the Parallel delay.
    expect(waitRule({ turn_mode: "sequential", room_type: "human" })).toBe("sequential");
    expect(waitRule({ turn_mode: "mentioned", room_type: "human" })).toBe("mentioned");
    expect(waitRule({ turn_mode: "parallel", room_type: "agent_only" })).toBe("plain");
    expect(waitRule({ turn_mode: "auto", room_type: "agent_only" })).toBe("plain");
    expect(waitRule(null)).toBe("plain");
  });

  it("leaves the Auto choice filter as it was: chosen, mentioned, not chosen, pending", () => {
    const base = { sender_kind: "user", created_at: created };
    expect(autoWaitVerdict({ ...base, mention_member_ids: [], auto_reply_member_ids: ["romeo"] }, "romeo", t0)).toBe("deliver");
    expect(autoWaitVerdict({ ...base, mention_member_ids: ["romeo"], auto_reply_member_ids: [] }, "romeo", t0)).toBe("deliver");
    expect(autoWaitVerdict({ ...base, mention_member_ids: [], auto_reply_member_ids: ["yuki"] }, "romeo", t0)).toBe("skip");
    expect(autoWaitVerdict({ ...base, mention_member_ids: [], auto_reply_member_ids: null }, "romeo", t0 + 1000)).toBe("pending");
  });

  async function run(opts: { rule: "parallel" | "plain"; timeoutSeconds: number }) {
    let clock = t0;
    const rows = [row(5, "gin", { romeo: 6000 }), row(6, "ani", null, "2026-12-24T10:00:02.000Z")];
    return waitForMessages({
      sinceId: 4,
      timeoutSeconds: opts.timeoutSeconds,
      selfMemberId: "romeo",
      latestId: async () => 4,
      fetchAfter: async (seq) => rows.filter((r) => r.seq > seq),
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      verdict: opts.rule === "parallel" ? (r) => parallelWaitVerdict(r, "romeo", clock) : undefined,
    }).then((result) => ({ ...result, waitedMs: clock - t0 }));
  }

  it("wakes the listener at its release time with nothing skipped, the later reply included", async () => {
    const result = await run({ rule: "parallel", timeoutSeconds: 20 });
    expect(result.timedOut).toBe(false);
    expect(result.messages.map((m) => m.seq)).toEqual([5, 6]);
    expect(result.nextSinceId).toBe(6);
    expect(result.waitedMs).toBe(6000);
  });

  it("on a timeout before the release, keeps next_since_id before the held message", async () => {
    const result = await run({ rule: "parallel", timeoutSeconds: 3 });
    expect(result.timedOut).toBe(true);
    expect(result.messages).toEqual([]);
    expect(result.nextSinceId).toBe(4);
  });

  it("adds no delay at all in Sequential, Mentioned only and other rooms", async () => {
    const result = await run({ rule: "plain", timeoutSeconds: 20 });
    expect(result.messages.map((m) => m.seq)).toEqual([5, 6]);
    expect(result.waitedMs).toBe(0);
  });
});

describe("Parallel release wiring", () => {
  const orchestrator = read("src/lib/orchestrator.server.ts");
  const webhooks = read("src/lib/webhooks.server.ts");
  const schedule = read("src/lib/parallel-schedule.server.ts");
  const mcp = read("src/lib/room-mcp.server.ts");
  const rooms = read("src/lib/rooms.server.ts");
  const migration = read("drizzle/migrations/0020_parallel_release_schedule.sql");

  it("draws the schedule when the message is saved, before any webhook goes out", () => {
    const send = rooms.slice(rooms.indexOf("export async function sendMessage"));
    expect(send.indexOf("release_delays_ms: room ? drawParallelSchedule(")).toBeGreaterThan(0);
    expect(send.indexOf("release_delays_ms: room ? drawParallelSchedule(")).toBeLessThan(send.indexOf("await dispatchRoomWebhooks(roomId, data.id)"));
    expect(mcp.indexOf("release_delays_ms: await drawReleaseSchedule(")).toBeGreaterThan(0);
    expect(mcp.indexOf("release_delays_ms: await drawReleaseSchedule(")).toBeLessThan(mcp.indexOf("await dispatchRoomWebhooks(seat.roomId, data.id)"));
    // A message saved without one gets it once: only the first draw is stored.
    expect(schedule).toContain('.update({ release_delays_ms: drawn }).eq("id", message.id).is("release_delays_ms", null)');
  });

  it("holds a Parallel turn until its release and calls nobody when the run was stopped meanwhile", () => {
    expect(orchestrator).toContain("const waitMs = await releaseWaitMs(run.turn_mode, run.trigger_message_id, decision.memberId);");
    expect(orchestrator).toContain('if (turnMode !== "parallel") return 0;');
    expect(orchestrator).toContain("if (waitMs > 0 && !(await holdUntilRelease(waitMs, () => isCancelled(runId)))) return;");
    expect(orchestrator).not.toContain("parallelStaggerWaitMs");
  });

  it("holds webhooks only in Parallel rooms, off the sender's request, and skips them after Stop", () => {
    expect(schedule).toContain('if (room.turn_mode !== "parallel" || room.room_type === "agent_only") return null;');
    expect(webhooks).toContain("const waitMs = schedule ? parallelReleaseWaitMs(schedule.delays, delivery.target.memberId, schedule.createdAt, now) : 0;");
    expect(webhooks).toContain("if (waitMs <= 0 || !schedule) return send(delivery);");
    expect(webhooks).toMatch(/runInBackground\("held room webhook", async \(\) => \{\s*if \(await holdUntilRelease\(waitMs, \(\) => repliesStopped\(schedule\.triggerMessageId\)\)\) await send\(delivery\);/);
  });

  it("delays a listening agent only through the Parallel rule and leaves read_room_messages alone", () => {
    expect(mcp).toContain("const rule = waitRule(waitRoom);");
    expect(mcp).toMatch(/rule === "parallel"\s*\? \(row\) => parallelWaitVerdict\(row, seat\.memberId, Date\.now\(\), mentionContext\)\s*: rule === "sequential"/);
    const readTool = mcp.slice(mcp.indexOf('case "read_room_messages"'), mcp.indexOf('case "post_room_message"'));
    expect(readTool).not.toContain("release_delays_ms");
  });

  it("gives the browser no way to write the schedule", () => {
    expect(migration).toContain("REVOKE INSERT (release_delays_ms), UPDATE (release_delays_ms) ON public.messages FROM anon, authenticated;");
    expect(migration).not.toMatch(/GRANT/i);
  });
});
