import { describe, expect, it } from "vitest";
import { resolveAgentRoom, resolveTokenRoom } from "@/lib/external-access";

describe("per-room token room choice", () => {
  it("uses the token's room when room_id is left out or matches", () => {
    expect(resolveTokenRoom("r1")).toEqual({ ok: true, roomId: "r1" });
    expect(resolveTokenRoom("r1", "r1")).toEqual({ ok: true, roomId: "r1" });
  });
  it("refuses a different room", () => {
    expect(resolveTokenRoom("r1", "r2").ok).toBe(false);
  });
});

describe("reusable agent room choice", () => {
  it("defaults to the only active room", () => {
    expect(resolveAgentRoom(["r1"])).toEqual({ ok: true, roomId: "r1" });
  });
  it("asks for room_id when the agent is in several rooms", () => {
    const choice = resolveAgentRoom(["r1", "r2"]);
    expect(choice.ok).toBe(false);
    if (!choice.ok) expect(choice.error).toContain("room_id");
  });
  it("says so when the agent has no active rooms", () => {
    const choice = resolveAgentRoom([]);
    expect(choice.ok).toBe(false);
    if (!choice.ok) expect(choice.error).toContain("no active rooms");
  });
  it("accepts a room the agent is an enabled member of, and no other", () => {
    expect(resolveAgentRoom(["r1", "r2"], "r2")).toEqual({ ok: true, roomId: "r2" });
    expect(resolveAgentRoom(["r1", "r2"], "r3").ok).toBe(false);
    expect(resolveAgentRoom([], "r3").ok).toBe(false);
  });
});
