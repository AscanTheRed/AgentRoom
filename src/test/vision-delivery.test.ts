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
import { releaseSequentialTurn } from "@/lib/webhooks.server";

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

function addMessage(sender: "red" | "yuki" | "ani" | "puk", body: string, image?: string): string {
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

describe("image delivery to every agent of a run", () => {
  it("gives the first and later remote, API and local agents the image instruction once", async () => {
    const image = addMessage("red", "", "a small orange cat on a blue sofa");
    const first = await turn("yuki", image);
    expect(first).toContain(
      "(Red is showing you an image. What you see: a small orange cat on a blue sofa)",
    );
    expect(count(first, IMAGE_REACTION_INSTRUCTION)).toBe(1);

    const second = await turn("ani", image);
    expect(second).toContain("a small orange cat on a blue sofa");
    expect(count(second, IMAGE_SYSTEM_INSTRUCTION)).toBe(1);

    const local = await turn("local", image);
    expect(local).toContain("a small orange cat on a blue sofa");
    expect(count(local, IMAGE_SYSTEM_INSTRUCTION)).toBe(1);

    const again = await turn("yuki", image);
    expect(count(again, IMAGE_REACTION_INSTRUCTION)).toBe(0);
  });

  it("keeps the image for a first-contact remote agent after more than five replies", async () => {
    const image = addMessage("red", "Look", "a sunset over the sea");
    for (let i = 0; i < 6; i++) addMessage("puk", "Reply " + i);
    const prompt = await turn("yuki", image);
    expect(prompt).toContain("a sunset over the sea");
    expect(count(prompt, IMAGE_REACTION_INSTRUCTION)).toBe(1);
  });

  it("drops the instruction after a newer human message without an image, keeping the description", async () => {
    const image = addMessage("red", "Look", "a rainy street");
    addMessage("yuki", "Nice.");
    const next = addMessage("red", "Something else");
    const oldRun = await turn("ani", image);
    expect(oldRun).toContain("a rainy street");
    expect(oldRun).not.toContain(IMAGE_SYSTEM_INSTRUCTION);

    const newRun = await turn("yuki", next, "run-2");
    expect(newRun).toContain("Red: Something else");
    expect(newRun).not.toContain(IMAGE_REACTION_INSTRUCTION);
  });

  it("read_room_messages and wait_for_messages mark only the latest human image", async () => {
    tables["rooms"]![0]!["turn_mode"] = "parallel";
    addMessage("red", "Look", "a green bicycle");
    addMessage("yuki", "Nice bike.");
    type Result = { messages: { body: string }[] };
    let read = (await callTool(caller, "read_room_messages", {})) as Result;
    expect(count(read.messages.map((m) => m.body).join("\n"), IMAGE_REACTION_INSTRUCTION)).toBe(1);
    expect(read.messages[0]!.body).toContain(IMAGE_REACTION_INSTRUCTION);

    let waited = (await callTool(caller, "wait_for_messages", {
      since_id: 0,
      timeout_seconds: 0,
    })) as Result;
    expect(count(waited.messages.map((m) => m.body).join("\n"), IMAGE_REACTION_INSTRUCTION)).toBe(
      1,
    );

    addMessage("red", "Now let us talk about dinner");
    read = (await callTool(caller, "read_room_messages", {})) as Result;
    expect(count(read.messages.map((m) => m.body).join("\n"), IMAGE_REACTION_INSTRUCTION)).toBe(0);

    waited = (await callTool(caller, "wait_for_messages", {
      since_id: 0,
      timeout_seconds: 0,
    })) as Result;
    expect(count(waited.messages.map((m) => m.body).join("\n"), IMAGE_REACTION_INSTRUCTION)).toBe(
      0,
    );
  });

  it("sends a later sequential webhook the image instruction once, and omits it when superseded or already answered", async () => {
    const image = addMessage("red", "Look", "a red door");
    addMessage("yuki", "Nice door.");
    const body = () => {
      const init = vi.mocked(fetch).mock.calls.at(-1)?.[1] as RequestInit;
      return (JSON.parse(String(init.body)) as { message: { body: string } }).message.body;
    };
    await releaseSequentialTurn(roomId, image, "m-puk", "turn-1");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(body()).toContain("a red door");
    expect(count(body(), IMAGE_REACTION_INSTRUCTION)).toBe(1);

    addMessage("puk", "I like it.");
    await releaseSequentialTurn(roomId, image, "m-puk", "turn-2");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(count(body(), IMAGE_REACTION_INSTRUCTION)).toBe(0);

    tables["messages"] = tables["messages"]!.filter((m) => m["sender_member_id"] !== "m-puk");
    addMessage("red", "New topic");
    await releaseSequentialTurn(roomId, image, "m-puk", "turn-3");
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(count(body(), IMAGE_REACTION_INSTRUCTION)).toBe(0);
  });
});

describe("image instructions inferred from conversation context", () => {
  const image: PromptMessage = {
    id: "1",
    sender_kind: "user",
    sender_member_id: "red",
    sender_name: "Red",
    body: "Look",
    image_description: "a white boat",
  };
  const yuki: PromptMessage = {
    id: "2",
    sender_kind: "agent",
    sender_member_id: "yuki",
    sender_name: "Yuki",
    body: "Pretty",
  };
  const ani: PromptMessage = {
    id: "3",
    sender_kind: "agent",
    sender_member_id: "ani",
    sender_name: "Ani",
    body: "Yes",
  };
  const next: PromptMessage = {
    id: "4",
    sender_kind: "user",
    sender_member_id: "red",
    sender_name: "Red",
    body: "Next topic",
  };
  const llm = (messages: PromptMessage[]) =>
    buildAgentPrompt({
      agentName: "Ani",
      agentRole: "companion",
      roomName: "R",
      notes: [],
      messages,
    }).system;
  const remote = (messages: PromptMessage[]) =>
    buildRemoteDeltaPrompt({ roomName: "R", hasSpoken: true, messages, agentMemberId: "ani" });

  it("includes the instruction after another agent's reply and drops it for a newer text message", () => {
    expect(count(llm([image, yuki]), IMAGE_SYSTEM_INSTRUCTION)).toBe(1);
    expect(count(remote([image, yuki]), IMAGE_REACTION_INSTRUCTION)).toBe(1);
    expect(remote([image, yuki, ani])).not.toContain(IMAGE_REACTION_INSTRUCTION);
    expect(llm([image, yuki, next])).not.toContain(IMAGE_SYSTEM_INSTRUCTION);
    expect(remote([image, yuki, next])).not.toContain(IMAGE_REACTION_INSTRUCTION);
  });
});
