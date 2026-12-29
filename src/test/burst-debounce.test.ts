import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addToBurst, BURST_IDLE_MS, BURST_MAX_MS, burstFireAt, createBurstDebouncer } from "@/lib/burst-debounce";

describe("burst timing", () => {
  it("fires 800 ms after the latest message, never later than 2 s after the first", () => {
    expect(BURST_IDLE_MS).toBe(800);
    expect(BURST_MAX_MS).toBe(2000);
    const one = addToBurst(null, "a", 1000);
    expect(burstFireAt(one)).toBe(1800);
    const two = addToBurst(one, "b", 1300);
    expect(two).toEqual({ firstAt: 1000, lastAt: 1300, messageId: "b" });
    expect(burstFireAt(two)).toBe(2100);
    expect(burstFireAt(addToBurst(two, "c", 2900))).toBe(3000);
  });
});

describe("burst debouncer", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("asks for a single message about 800 ms after it", () => {
    const fired: string[] = [];
    const d = createBurstDebouncer((id) => fired.push(id));
    d.push("m1");
    vi.advanceTimersByTime(799);
    expect(fired).toEqual([]);
    expect(d.pending()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual(["m1"]);
    expect(d.pending()).toBe(false);
  });

  it("asks once for three messages 300 ms apart, 800 ms after the third, with the latest message", () => {
    const fired: string[] = [];
    const d = createBurstDebouncer((id) => fired.push(id));
    d.push("m1");
    vi.advanceTimersByTime(300);
    d.push("m2");
    vi.advanceTimersByTime(300);
    d.push("m3");
    vi.advanceTimersByTime(799);
    expect(fired).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual(["m3"]);
    vi.advanceTimersByTime(5000);
    expect(fired).toEqual(["m3"]);
  });

  it("asks by 2 s after the first message of a steady stream, then starts a new burst", () => {
    const fired: string[] = [];
    const d = createBurstDebouncer((id) => fired.push(id));
    d.push("m1");
    for (const id of ["m2", "m3", "m4"]) {
      vi.advanceTimersByTime(600);
      d.push(id);
    }
    // 1800 ms in: the idle wait would end at 2600, the cap ends it at 2000.
    vi.advanceTimersByTime(199);
    expect(fired).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual(["m4"]);
    d.push("m5");
    vi.advanceTimersByTime(800);
    expect(fired).toEqual(["m4", "m5"]);
  });

  it("cancel drops the pending request and nothing else", () => {
    const fired: string[] = [];
    const d = createBurstDebouncer((id) => fired.push(id));
    d.push("m1");
    vi.advanceTimersByTime(500);
    d.cancel();
    expect(d.pending()).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(fired).toEqual([]);
    d.push("m2");
    vi.advanceTimersByTime(800);
    expect(fired).toEqual(["m2"]);
  });

  it("fireNow asks at once for that message, replacing a pending burst without asking twice", () => {
    const fired: string[] = [];
    const d = createBurstDebouncer((id) => fired.push(id));
    d.push("m1");
    vi.advanceTimersByTime(300);
    d.fireNow("m2");
    expect(fired).toEqual(["m2"]);
    expect(d.pending()).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(fired).toEqual(["m2"]);
    // With nothing pending it still fires at once.
    d.fireNow("m3");
    expect(fired).toEqual(["m2", "m3"]);
  });
});

describe("the room page", () => {
  const page = readFileSync("src/routes/_authenticated/app.$roomId.tsx", "utf8");

  it("saves every message at once and asks the agents through the debouncer only", () => {
    expect(page).toContain("send({ data: { roomId, body, ...(image ? { image } : {}) } })");
    expect(page.match(/orchestrate\(\{ data: \{ roomId, messageId/g)).toHaveLength(1);
    expect(page).toContain("burst.current.debouncer.push(messageId)");
    expect(page).toContain("if (!hasAgents) return;");
  });

  it("drops the pending request on leaving or switching rooms and on Stop", () => {
    expect(page).toMatch(/return \(\) => \{\s*debouncer\.cancel\(\);/);
    expect(page).toContain("}, [orchestrate, pickSpeakers, queryClient, roomId]);");
    expect(page).toMatch(/mutationFn: async \(\) => \{\s*burst\.current\?\.debouncer\.cancel\(\);/);
  });
});
