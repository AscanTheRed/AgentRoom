import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn() }));
vi.mock("@/lib/crypto.server", () => ({ randomToken: vi.fn() }));

import { inviteRejection, inviteStatus } from "@/lib/invites";
import { acceptInvite } from "@/lib/rooms.server";

const now = Date.parse("2026-12-23T12:00:00Z");
const fresh = { used_at: null, revoked_at: null, expires_at: "2026-12-30T12:00:00Z" };

describe("invite link status", () => {
  it("is active until used, revoked, or 7 days have passed", () => {
    expect(inviteStatus(fresh, now)).toBe("active");
    expect(inviteStatus({ ...fresh, used_at: "2026-12-23T11:00:00Z" }, now)).toBe("used");
    expect(inviteStatus({ ...fresh, revoked_at: "2026-12-23T11:00:00Z" }, now)).toBe("revoked");
    expect(inviteStatus({ ...fresh, expires_at: "2026-12-23T11:59:59Z" }, now)).toBe("expired");
  });

  it("gives a clear reason for every link that cannot be used", () => {
    expect(inviteRejection("active")).toBeNull();
    expect(inviteRejection("used")).toMatch(/already been used/);
    expect(inviteRejection("revoked")).toMatch(/revoked/);
    expect(inviteRejection("expired")).toMatch(/expired/);
  });
});

/** A tiny stand-in for the database: an invite row, a members list, and the calls made on them. */
function database(invite: Record<string, unknown> | null, memberOf: string[] = []) {
  const state = { invite: invite ? { ...invite } : null, joined: [] as string[], claims: 0, filters: [] as string[] };
  from.mockImplementation((table: string) => {
    let op: "select" | "update" | "insert" = "select";
    let patch: Record<string, unknown> = {};
    const eqs: Record<string, unknown> = {};
    const nulls: string[] = [];
    const chain = {
      select: vi.fn(() => chain),
      update: vi.fn((p: Record<string, unknown>) => {
        op = "update";
        patch = p;
        return chain;
      }),
      insert: vi.fn((row: Record<string, unknown>) => {
        op = "insert";
        if (table === "room_members") state.joined.push(String(row["user_id"]));
        return chain;
      }),
      eq: vi.fn((k: string, v: unknown) => {
        eqs[k] = v;
        return chain;
      }),
      is: vi.fn((k: string) => {
        nulls.push(k);
        return chain;
      }),
      gt: vi.fn((k: string) => {
        nulls.push(`${k}>now`);
        return chain;
      }),
      maybeSingle: vi.fn(async () => {
        if (table === "room_invites") return { data: state.invite };
        if (table === "room_members") return { data: memberOf.includes(String(eqs["user_id"])) ? { id: "seat" } : null };
        return { data: { display_name: "Guest" } };
      }),
      then: (resolve: (v: unknown) => void) => {
        if (table === "room_invites" && op === "update" && state.invite) {
          if ("used_by" in patch && patch["used_by"] !== null) {
            // The conditional claim: only an unused, unrevoked link can be taken.
            state.filters = nulls;
            const free = state.invite["used_at"] === null && state.invite["revoked_at"] === null;
            if (free) {
              state.invite = { ...state.invite, ...patch };
              state.claims += 1;
            }
            return resolve({ data: free ? [{ id: "inv" }] : [] });
          }
        }
        return resolve({ data: null, error: null });
      },
    };
    return chain;
  });
  return state;
}

const row = { id: "inv", room_id: "room-1", ...fresh };

describe("accepting a single-use invite", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());

  it("lets the first person in and marks the link used by them", async () => {
    const db = database(row);
    await expect(acceptInvite("ann", "token-123456")).resolves.toEqual({ roomId: "room-1", alreadyMember: false });
    expect(db.joined).toEqual(["ann"]);
    expect(db.invite?.["used_by"]).toBe("ann");
    expect(db.invite?.["used_at"]).toEqual(expect.any(String));
    // The claim itself re-checks unused, unrevoked and unexpired.
    expect(db.filters).toEqual(["used_at", "revoked_at", "expires_at>now"]);
  });

  it("refuses a second person: the link expired with its first use", async () => {
    const db = database(row);
    await acceptInvite("ann", "token-123456");
    await expect(acceptInvite("bob", "token-123456")).rejects.toThrow(/already been used/);
    expect(db.joined).toEqual(["ann"]);
    expect(db.claims).toBe(1);
  });

  it("when two people redeem at the same moment, only one claim succeeds", async () => {
    const db = database(row);
    // Bob read the link while it was still unused, then Ann claimed it first.
    db.invite = { ...row };
    const ann = acceptInvite("ann", "token-123456");
    const bob = acceptInvite("bob", "token-123456");
    const results = await Promise.allSettled([ann, bob]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(db.claims).toBe(1);
    expect(db.joined).toHaveLength(1);
  });

  it("rejects revoked, expired and unknown links with a clear message", async () => {
    database({ ...row, revoked_at: "2026-12-23T11:00:00Z" });
    await expect(acceptInvite("ann", "token-123456")).rejects.toThrow(/revoked/);
    database({ ...row, expires_at: "2020-01-01T00:00:00Z" });
    await expect(acceptInvite("ann", "token-123456")).rejects.toThrow(/expired/);
    database(null);
    await expect(acceptInvite("ann", "token-123456")).rejects.toThrow(/not valid/);
  });

  it("sends someone who is already a member to the room without using up the link", async () => {
    const db = database(row, ["ann"]);
    await expect(acceptInvite("ann", "token-123456")).resolves.toEqual({ roomId: "room-1", alreadyMember: true });
    expect(db.claims).toBe(0);
    expect(db.invite?.["used_at"]).toBeNull();
    expect(db.joined).toEqual([]);
  });
});
