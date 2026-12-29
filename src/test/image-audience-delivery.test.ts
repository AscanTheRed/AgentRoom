import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { from, askRemoteMcp, callOpenAiCompatible, askOwnerBrowser } = vi.hoisted(() => ({
  from: vi.fn(),
  askRemoteMcp: vi.fn(),
  callOpenAiCompatible: vi.fn(),
  askOwnerBrowser: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from, rpc: vi.fn() } }));
vi.mock("@/lib/background.server", () => ({ runInBackground: vi.fn() }));
vi.mock("@/lib/mcp-client.server", () => ({ askRemoteMcp }));
vi.mock("@/lib/mcp-oauth.server", () => ({ getAccessToken: vi.fn(async () => "token") }));
vi.mock("@/lib/openai-adapter.server", () => ({
  callOpenAiCompatible,
  DEFAULT_BASE_URL: "https://api.example.com/v1",
}));
vi.mock("@/lib/local-turns.server", () => ({ askOwnerBrowser }));
vi.mock("@/lib/agent-secrets.server", () => ({
  loadSecrets: vi.fn(async () => ({ apiKey: "key" })),
}));
vi.mock("@/lib/crypto.server", () => ({
  sha256Hex: vi.fn(),
  decryptJson: vi.fn(async () => "secret"),
  randomToken: vi.fn(),
}));
vi.mock("@/lib/settings.server", () => ({
  getPublicUrl: vi.fn(async () => ({ publicUrl: "", source: "none" })),
}));
vi.mock("@/lib/muse.server", () => ({
  wakeSleepingMuse: vi.fn(async () => undefined),
  markListening: vi.fn(async () => undefined),
}));

import { runTurn } from "@/lib/orchestrator.server";
import { callTool, type Caller } from "@/lib/room-mcp.server";
import { buildAgentPrompt, buildRemoteDeltaPrompt, type PromptMessage } from "@/lib/turns";
import { IMAGE_REACTION_INSTRUCTION, IMAGE_SYSTEM_INSTRUCTION } from "@/lib/vision";
import { dispatchRoomWebhooks, releaseSequentialTurn } from "@/lib/webhooks.server";
import { decideAutoPlan } from "@/lib/auto-mode.server";
import { summarizeRoom } from "@/lib/summary.server";

type Row = Record<string, unknown>;
const roomId = "11111111-1111-4111-8111-111111111111";
let tables: Record<string, Row[]> = {};

/** In-memory database that returns only the selected columns, so a missing field in a query shows up. */
function query(name: string) {
  const rows = (tables[name] ??= []);
  let fields = "*";
  let inserted: Row[] | null = null;
  let patch: Row | null = null;
  let cap = Infinity;
  const tests: ((r: Row) => boolean)[] = [];
  const sorts: { key: string; asc: boolean }[] = [];
  const run = () => {
    let hit = inserted ?? rows.filter((r) => tests.every((t) => t(r)));
    if (patch) for (const r of hit) Object.assign(r, patch);
    for (const s of [...sorts].reverse()) {
      hit = [...hit].sort((a, b) => {
        const x = a[s.key] as string | number;
        const y = b[s.key] as string | number;
        return (x === y ? 0 : x < y ? -1 : 1) * (s.asc ? 1 : -1);
      });
    }
    hit = hit.slice(0, cap);
    if (fields === "*" || inserted) return hit;
    const keys = fields.split(",").map((f) => f.trim());
    return hit.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null])));
  };
  const add = (keys: Row) => {
    const seq = rows.length + 1;
    return {
      id: name + "-" + seq,
      ...(name === "messages"
        ? {
            seq,
            human_only: false,
            created_at: new Date(Date.UTC(2026, 11, 29, 10, 0, seq)).toISOString(),
          }
        : {}),
      ...keys,
    };
  };
  const chain = {
    select: (f = "*") => ((fields = f), chain),
    order: (key: string, o: { ascending?: boolean } = {}) => (
      sorts.push({ key, asc: o.ascending ?? true }),
      chain
    ),
    limit: (n: number) => ((cap = n), chain),
    insert: (r: Row) => {
      const row = add(r);
      rows.push(row);
      inserted = [row];
      return chain;
    },
    update: (p: Row) => ((patch = p), chain),
    eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
    neq: (k: string, v: unknown) => (tests.push((r) => r[k] !== v), chain),
    in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), chain),
    is: (k: string, v: unknown) => (tests.push((r) => (r[k] ?? null) === v), chain),
    not: (k: string, _op: string, v: unknown) => (tests.push((r) => (r[k] ?? null) !== v), chain),
    gt: (k: string, v: string | number) => (
      tests.push((r) => (r[k] as string | number) > v),
      chain
    ),
    gte: (k: string, v: string | number) => (
      tests.push((r) => (r[k] as string | number) >= v),
      chain
    ),
    lt: (k: string, v: string | number) => (
      tests.push((r) => (r[k] as string | number) < v),
      chain
    ),
    lte: (k: string, v: string | number) => (
      tests.push((r) => (r[k] as string | number) <= v),
      chain
    ),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    single: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => void) => resolve({ data: run(), error: null }),
  };
  return chain;
}

function addMessage(
  sender: "red" | "yuki" | "ani" | "puk",
  body: string,
  image?: string,
  audience?: string[] | null,
): string {
  const list = tables["messages"]!;
  const seq = list.length + 1;
  const id = "msg-" + seq;
  const names = { red: "Red", yuki: "Yuki", ani: "Ani", puk: "PUK" };
  list.push({
    id,
    room_id: roomId,
    seq,
    sender_kind: sender === "red" ? "user" : sender === "puk" ? "external" : "agent",
    sender_member_id: "m-" + sender,
    sender_name: names[sender],
    sender_role: null,
    body,
    image_description: image ?? null,
    image_audience_member_ids: audience === undefined ? null : audience,
    human_only: false,
    created_at: new Date(Date.UTC(2026, 11, 29, 10, 0, seq)).toISOString(),
    run_id: null,
    mention_member_ids: [],
    auto_reply_member_ids: null,
    release_delays_ms: null,
  });
  return id;
}

const count = (text: string, needle: string) => text.split(needle).length - 1;

async function turn(who: "yuki" | "ani" | "local", trigger: string, runId = "run-1") {
  if (!tables["room_runs"]!.some((r) => r["id"] === runId)) {
    tables["room_runs"]!.push({
      id: runId,
      room_id: roomId,
      trigger_message_id: trigger,
      planned_member_ids: [],
      status: "running",
    });
  }
  const connector =
    who === "yuki" ? "mcp_remote" : who === "local" ? "local_browser" : "openai_compatible";
  const name = who === "yuki" ? "Yuki" : "Ani";
  const agent = {
    id: "a-" + who,
    owner_id: "owner",
    local_runner: null,
    name,
    role: "companion",
    connector,
    status: "connected",
    base_url: null,
    model: "model",
    mcp_url: "https://yuki.example.com/mcp",
    system_prompt: null,
    can_write_blackboard: false,
  };
  await runTurn(
    { memberId: who === "local" ? "m-local" : "m-" + who, name },
    agent,
    roomId,
    "RedChat",
    {
      runId,
      cancelled: async () => false,
    },
  );
  if (who === "yuki") return String(askRemoteMcp.mock.calls.at(-1)?.[0]?.prompt ?? "MISSING");
  if (who === "local") {
    const p = askOwnerBrowser.mock.calls.at(-1)?.[0]?.prompt;
    return p ? p.system + "\n" + p.user : "MISSING";
  }
  const p = callOpenAiCompatible.mock.calls.at(-1)?.[0]?.prompt;
  return p ? p.system + "\n" + p.user : "MISSING";
}

const caller: Caller = {
  type: "room",
  tokenId: "token-1",
  roomId,
  memberId: "m-puk",
  name: "PUK",
  role: "specialist",
  sponsorId: "owner",
};

beforeEach(() => {
  vi.clearAllMocks();
  tables = {
    rooms: [
      {
        id: roomId,
        name: "RedChat",
        kind: "group",
        room_type: "human",
        turn_mode: "sequential",
        max_auto_turns: 2,
        blackboard_pushed_at: null,
        blackboard_pushed_by_name: null,
      },
    ],
    room_members: [
      {
        id: "m-red",
        user_id: "owner",
        room_id: roomId,
        display_name: "Red",
        kind: "user",
        agent_id: null,
        enabled: true,
        blackboard_push_delivered_at: null,
      },
      {
        id: "m-yuki",
        room_id: roomId,
        display_name: "Yuki",
        kind: "agent",
        agent_id: "a-yuki",
        enabled: true,
        blackboard_push_delivered_at: null,
      },
      {
        id: "m-ani",
        room_id: roomId,
        display_name: "Ani",
        kind: "agent",
        agent_id: "a-ani",
        enabled: true,
        blackboard_push_delivered_at: null,
      },
      {
        id: "m-puk",
        room_id: roomId,
        display_name: "PUK",
        kind: "agent",
        agent_id: "a-puk",
        enabled: true,
        blackboard_push_delivered_at: null,
      },
    ],
    agent_mcp_tokens: [
      {
        agent_id: "a-puk",
        webhook_url: "https://puk.example.com/hook",
        webhook_secret_enc: "encrypted",
        webhook_trigger: "all",
        token_revoked_at: null,
      },
    ],
    room_mcp_tokens: [],
    messages: [],
    room_runs: [],
    blackboard_notes: [],
    agent_only_rounds: [],
  };
  from.mockImplementation(query);
  askRemoteMcp.mockResolvedValue("A lovely cat.");
  callOpenAiCompatible.mockResolvedValue({ text: "So cute." });
  askOwnerBrowser.mockResolvedValue({ text: "Nice." });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 200 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

const CAT = "a small orange cat on a blue sofa";
const HIDDEN = "(Red showed an image to Yuki.)";

function restrictToYuki() {
  return addMessage("red", "@Yuki look", CAT, ["m-yuki"]);
}

describe("restricted images reach only the mentioned agents", () => {
  it("gives the description and instruction to Yuki, and only the neutral line to Ani and a local agent", async () => {
    const image = restrictToYuki();
    const yuki = await turn("yuki", image);
    expect(yuki).toContain(CAT);
    expect(count(yuki, IMAGE_REACTION_INSTRUCTION)).toBe(1);
    expect(yuki).not.toContain(HIDDEN);

    const ani = await turn("ani", image);
    expect(ani).toContain(HIDDEN);
    expect(ani).not.toContain(CAT);
    expect(ani).not.toContain(IMAGE_SYSTEM_INSTRUCTION);

    const local = await turn("local", image);
    expect(local).toContain(HIDDEN);
    expect(local).not.toContain(CAT);
    expect(local).not.toContain(IMAGE_SYSTEM_INSTRUCTION);
  });

  it("keeps the restriction in later context after a newer human message", async () => {
    restrictToYuki();
    addMessage("yuki", "Cute.");
    const next = addMessage("red", "Dinner?");
    const ani = await turn("ani", next, "run-2");
    expect(ani).toContain(HIDDEN);
    expect(ani).not.toContain(CAT);
    const yuki = await turn("yuki", next, "run-2");
    expect(yuki).not.toContain(HIDDEN);
  });

  it("still shows an unrestricted image to everyone", async () => {
    const image = addMessage("red", "look", CAT, null);
    const ani = await turn("ani", image);
    expect(ani).toContain(CAT);
    expect(ani).not.toContain("showed an image");
  });

  it("read_room_messages and wait_for_messages hide the description from agents outside the audience", async () => {
    tables["rooms"]![0]!["turn_mode"] = "parallel";
    restrictToYuki();
    addMessage("yuki", "Cute.");
    type Result = { messages: { body: string; image_description?: string }[] };
    const puk: Caller = { ...caller, memberId: "m-puk" };
    const read = (await callTool(puk, "read_room_messages", {})) as Result;
    const readText = JSON.stringify(read);
    expect(readText).toContain("showed an image to Yuki");
    expect(readText).not.toContain(CAT);
    expect(read.messages[0]).not.toHaveProperty("image_description");

    const waited = (await callTool(puk, "wait_for_messages", {
      since_id: 0,
      timeout_seconds: 0,
    })) as Result;
    expect(JSON.stringify(waited)).not.toContain(CAT);

    const yukiCaller: Caller = {
      type: "agent",
      agentId: "a-yuki",
      name: "Yuki",
      role: "companion",
      sponsorId: "owner",
    };
    const yukiRead = (await callTool(yukiCaller, "read_room_messages", {})) as Result;
    expect(JSON.stringify(yukiRead)).toContain(CAT);
  });

  it("webhooks hide the description from agents outside the audience, in the message and recent_messages", async () => {
    const image = restrictToYuki();
    await releaseSequentialTurn(roomId, image, "m-puk", "turn-1");
    expect(fetch).toHaveBeenCalled();
    const init = vi.mocked(fetch).mock.calls.at(-1)?.[1] as RequestInit;
    const payload = JSON.parse(String(init.body)) as {
      message: { body: string; image_description?: string };
      recent_messages: unknown[];
    };
    const text = JSON.stringify(payload);
    expect(text).toContain("showed an image to Yuki");
    expect(text).not.toContain(CAT);
    expect(payload.message).not.toHaveProperty("image_description");
  });

  it("a later sequential webhook for the mentioned agent still carries the description", async () => {
    const image = restrictToYuki();
    tables["agent_mcp_tokens"] = [
      {
        agent_id: "a-yuki",
        webhook_url: "https://yuki.example.com/hook",
        webhook_secret_enc: "encrypted",
        webhook_trigger: "all",
        token_revoked_at: null,
      },
    ];
    tables["room_members"]!.push({
      id: "m-yuki-seat",
      room_id: roomId,
      display_name: "x",
      kind: "agent",
      agent_id: null,
      enabled: true,
    });
    await releaseSequentialTurn(roomId, image, "m-yuki", "turn-1");
    const init = vi.mocked(fetch).mock.calls.at(-1)?.[1] as RequestInit | undefined;
    expect(init).toBeTruthy();
    expect(String(init?.body)).toContain(CAT);
  });
});

describe("restricted images in orchestrator and summary context", () => {
  it("does not give the Natural orchestrator a restricted description", async () => {
    tables["rooms"]![0]!["turn_mode"] = "auto";
    tables["rooms"]![0]!["created_by"] = "owner";
    tables["agents"] = [
      {
        id: "a-ani",
        name: "Ani",
        connector: "openai_compatible",
        base_url: null,
        model: "model",
        owner_id: "owner",
      },
    ];
    restrictToYuki();
    const next = addMessage("red", "Who wants to talk?");
    const message = tables["messages"]!.find((m) => m["id"] === next)!;
    await decideAutoPlan({
      room: { id: roomId, name: "RedChat", created_by: "owner", auto_orchestrator_agent_id: null },
      message: message as never,
    });
    const prompts = callOpenAiCompatible.mock.calls.map((c) => JSON.stringify(c[0]));
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.join("\n")).not.toContain(CAT);
  });

  it("keeps restricted descriptions out of room summaries", async () => {
    tables["rooms"]![0]!["created_by"] = "owner";
    tables["agents"] = [
      {
        id: "a-ani",
        name: "Ani",
        connector: "openai_compatible",
        base_url: null,
        model: "model",
        owner_id: "owner",
      },
    ];
    restrictToYuki();
    callOpenAiCompatible.mockResolvedValue({ text: "summary" });
    await summarizeRoom("owner", roomId);
    const prompts = callOpenAiCompatible.mock.calls.map((c) => JSON.stringify(c[0]));
    if (prompts.length > 0) expect(prompts.join("\n")).not.toContain(CAT);
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.join("\n")).toContain("showed an image to Yuki");
  });
});
