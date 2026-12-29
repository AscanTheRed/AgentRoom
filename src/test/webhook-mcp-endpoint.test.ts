import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, getPublicUrl } = vi.hoisted(() => ({
  from: vi.fn(),
  getPublicUrl: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/settings.server", () => ({ getPublicUrl }));
vi.mock("@/lib/muse.server", () => ({ wakeSleepingMuse: vi.fn(async () => undefined) }));
vi.mock("@/lib/crypto.server", () => ({ decryptJson: vi.fn(async () => "hook-secret") }));
vi.mock("@/lib/background.server", () => ({ runInBackground: (_label: string, task: () => Promise<unknown>) => void task() }));
vi.mock("@/lib/auto-mode.server", () => ({ decideAutoPlan: vi.fn(async () => ({ memberIds: [], together: false })) }));

import { dispatchRoomWebhooks, mcpEndpointFromPublicUrl, sendTestWebhook } from "@/lib/webhooks.server";

type Row = Record<string, unknown>;

let tables: Record<string, Row[]> = {};

function query(name: string) {
  const rows = (tables[name] ??= []);
  let op: "select" | "update" = "select";
  let patch: Row = {};
  let cap = Number.POSITIVE_INFINITY;
  const tests: ((r: Row) => boolean)[] = [];
  const sorts: { key: string; ascending: boolean }[] = [];
  const cmp = (a: unknown, b: unknown) => (a === b ? 0 : (a as number | string) < (b as number | string) ? -1 : 1);
  const run = (): Row[] => {
    const hit = rows.filter((r) => tests.every((t) => t(r)));
    if (op === "update") for (const r of hit) Object.assign(r, patch);
    for (const s of [...sorts].reverse()) {
      hit.sort((a, b) => {
        const x = a[s.key];
        const y = b[s.key];
        return s.ascending ? cmp(x, y) : cmp(y, x);
      });
    }
    return hit.slice(0, cap);
  };
  const chain = {
    select: () => chain,
    order: (key: string, o: { ascending?: boolean } = {}) => (sorts.push({ key, ascending: o.ascending ?? true }), chain),
    limit: (n: number) => ((cap = n), chain),
    update: (p: Row) => ((op = "update"), (patch = p), chain),
    eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
    neq: (k: string, v: unknown) => (tests.push((r) => r[k] !== v), chain),
    in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), chain),
    is: (k: string, v: unknown) => (tests.push((r) => (r[k] ?? null) === v), chain),
    not: (k: string, _is: string, v: unknown) => (tests.push((r) => (r[k] ?? null) !== v), chain),
    gt: (k: string, v: unknown) => (tests.push((r) => cmp(r[k], v) > 0), chain),
    lte: (k: string, v: unknown) => (tests.push((r) => cmp(r[k], v) <= 0), chain),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    single: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => void) => resolve({ data: run(), error: null }),
  };
  return chain;
}

function seed() {
  tables = {
    rooms: [{ id: "r1", name: "RedChat", kind: "group", room_type: "human", turn_mode: "mentioned", max_auto_turns: 1, blackboard_pushed_at: null, blackboard_pushed_by_name: null }],
    messages: [
      {
        id: "m1",
        room_id: "r1",
        seq: 1,
        sender_kind: "user",
        human_only: false,
        sender_member_id: "m-red",
        sender_name: "Red",
        sender_role: null,
        body: "@PUK hello",
        created_at: "2026-12-27T10:00:00.000Z",
        run_id: null,
        release_delays_ms: null,
      },
    ],
    room_members: [
      { id: "m-red", room_id: "r1", display_name: "Red", kind: "user", agent_id: null, enabled: true, blackboard_push_delivered_at: null },
      { id: "m-puk", room_id: "r1", display_name: "PUK", kind: "agent", agent_id: "a-puk", enabled: true, blackboard_push_delivered_at: null },
    ],
    room_mcp_tokens: [],
    agent_mcp_tokens: [
      { agent_id: "a-puk", webhook_url: "https://puk.example.com/hook", webhook_secret_enc: "encrypted", webhook_trigger: "all", token_revoked_at: null },
    ],
    blackboard_notes: [],
    agent_only_rounds: [],
  };
  from.mockImplementation(query);
}

function payloads(): Record<string, unknown>[] {
  return vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>);
}

beforeEach(() => {
  seed();
  getPublicUrl.mockReset();
  getPublicUrl.mockResolvedValue({ publicUrl: "", source: "none" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 200 })),
  );
});

describe("mcp_endpoint on outbound webhooks", () => {
  it("builds the room MCP endpoint and drops trailing slashes", () => {
    expect(mcpEndpointFromPublicUrl("https://room.example.com")).toBe("https://room.example.com/api/public/room-mcp");
    expect(mcpEndpointFromPublicUrl("https://room.example.com/")).toBe("https://room.example.com/api/public/room-mcp");
    expect(mcpEndpointFromPublicUrl("https://room.example.com///")).toBe("https://room.example.com/api/public/room-mcp");
    expect(mcpEndpointFromPublicUrl("  https://room.example.com/  ")).toBe("https://room.example.com/api/public/room-mcp");
  });

  it("returns nothing when no public URL is saved", () => {
    expect(mcpEndpointFromPublicUrl("")).toBeNull();
    expect(mcpEndpointFromPublicUrl("   ")).toBeNull();
    expect(mcpEndpointFromPublicUrl(null)).toBeNull();
    expect(mcpEndpointFromPublicUrl(undefined)).toBeNull();
  });

  it("adds mcp_endpoint to a room.message webhook when a public URL is saved", async () => {
    getPublicUrl.mockResolvedValue({ publicUrl: "https://room.example.com/", source: "database" });
    await dispatchRoomWebhooks("r1", "m1");
    expect(payloads()).toHaveLength(1);
    const payload = payloads()[0] ?? {};
    expect(payload).toMatchObject({
      event: "room.message",
      room_id: "r1",
      room_name: "RedChat",
      mentioned: true,
      mcp_endpoint: "https://room.example.com/api/public/room-mcp",
      message: { id: "m1", sender_name: "Red", body: "@PUK hello" },
    });
    expect(payload).not.toHaveProperty("token");
    expect(JSON.stringify(payload)).not.toContain("hook-secret");
    expect(Object.keys(payload)).toEqual(["event", "room_id", "room_name", "message", "mentioned", "recent_messages", "participants", "mcp_endpoint"]);
  });

  it("leaves mcp_endpoint out of a room.message webhook when no public URL is saved", async () => {
    await dispatchRoomWebhooks("r1", "m1");
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).not.toHaveProperty("mcp_endpoint");
    expect(Object.keys(payloads()[0] ?? {})).toEqual(["event", "room_id", "room_name", "message", "mentioned", "recent_messages", "participants"]);
    expect(JSON.stringify(payloads()[0])).not.toMatch(/agentroom\.org|localhost/);
  });

  it("still sends the webhook, without mcp_endpoint, when the public URL cannot be read", async () => {
    getPublicUrl.mockRejectedValue(new Error("settings unavailable"));
    await dispatchRoomWebhooks("r1", "m1");
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).toMatchObject({ event: "room.message", room_id: "r1" });
    expect(payloads()[0]).not.toHaveProperty("mcp_endpoint");
  });

  it("adds mcp_endpoint to the webhook test payload when a public URL is saved", async () => {
    getPublicUrl.mockResolvedValue({ publicUrl: "https://room.example.com/", source: "env" });
    const outcome = await sendTestWebhook({ table: "agent_mcp_tokens", agentId: "a-puk" }, { webhook_url: "https://puk.example.com/hook", webhook_secret_enc: null }, "r1");
    expect(outcome.ok).toBe(true);
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).toEqual({
      event: "room.webhook_test",
      room_id: "r1",
      room_name: "RedChat",
      message: { sender_kind: "system", body: "Webhook test from AgentRoom" },
      mcp_endpoint: "https://room.example.com/api/public/room-mcp",
    });
  });

  it("leaves mcp_endpoint out of the webhook test payload when no public URL is saved", async () => {
    await sendTestWebhook({ table: "room_mcp_tokens", id: "tok-1" }, { webhook_url: "https://puk.example.com/hook", webhook_secret_enc: null }, null);
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).toEqual({
      event: "room.webhook_test",
      room_id: null,
      room_name: "",
      message: { sender_kind: "system", body: "Webhook test from AgentRoom" },
    });
  });
});

describe("webhooks of Muse agents", () => {
  it("pauses saved webhooks for reusable and room-specific Muse agents and resumes after switching back", async () => {
    const reusable = tables["agent_mcp_tokens"]![0]!;
    Object.assign(reusable, { is_muse: true, incoming_kind: "muse" });
    tables["room_members"]!.push({ id: "m-room", room_id: "r1", display_name: "Room agent", kind: "external", agent_id: null, enabled: true, blackboard_push_delivered_at: null });
    const roomToken = {
      id: "room-token", room_id: "r1", member_id: "m-room", webhook_url: "https://room.example.com/hook",
      webhook_secret_enc: "other-encrypted", webhook_trigger: "all", revoked_at: null,
      is_muse: false, incoming_kind: "muse", room_members: { enabled: true },
    };
    tables["room_mcp_tokens"]!.push(roomToken);
    tables["rooms"]![0]!["turn_mode"] = "parallel";
    tables["messages"]![0]!["body"] = "@everyone hello";

    await dispatchRoomWebhooks("r1", "m1");
    expect(payloads()).toHaveLength(0);
    expect(reusable).toMatchObject({ webhook_url: "https://puk.example.com/hook", webhook_secret_enc: "encrypted" });
    expect(roomToken).toMatchObject({ webhook_url: "https://room.example.com/hook", webhook_secret_enc: "other-encrypted" });

    Object.assign(reusable, { is_muse: false, incoming_kind: "grokbot" });
    Object.assign(roomToken, { is_muse: false, incoming_kind: "other" });
    await dispatchRoomWebhooks("r1", "m1");
    expect(payloads()).toHaveLength(2);
  });
});
