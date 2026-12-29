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
import { releaseSequentialTurn } from "@/lib/webhooks.server";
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

import { imageForRun } from "@/lib/image-turn.server";

const SELF = "You are in this image.";
const DESC = "Yuki sits on a couch with a rabbit.";

function sharedImage(audience: string[] | null = null, recognized = ["m-yuki"]) {
  const id = addMessage("red", audience ? "@Yuki look" : "look", DESC, audience);
  tables["messages"]!.find((m) => m["id"] === id)!["image_recognized_member_ids"] = recognized;
  return id;
}

function pukCaller(id = "m-puk"): Caller {
  return { ...caller, memberId: id } as Caller;
}

describe("recognized characters reach each recipient through the server", () => {
  it.each([false, true])(
    "personalizes remote, LLM and browser prompts (image only via imageForRun: %s)",
    async (older) => {
      const image = sharedImage(null, ["m-yuki", "m-ani"]);
      if (older) {
        for (let i = 0; i < 35; i++) addMessage("puk", "Another remark " + i + ".");
      }
      tables["room_members"]!.push({
        id: "m-local",
        room_id: roomId,
        display_name: "Local",
        kind: "agent",
        agent_id: "a-local",
        enabled: true,
        blackboard_push_delivered_at: null,
      });

      const remote = await turn("yuki", image);
      expect(remote).not.toBe("MISSING");
      expect(remote).toContain(
        "(Red is showing you an image. You and Ani are in this image. What you see: " + DESC + ")",
      );
      expect(count(remote, "You and Ani are in this image.")).toBe(1);

      const llm = await turn("ani", image, "run-2");
      expect(llm).toContain(
        "(Red is showing you an image. You and Yuki are in this image. What you see: " + DESC + ")",
      );

      const local = await turn("local", image, "run-3");
      expect(local).toContain("(Red is showing you an image. Yuki and Ani are in this image. What you see: " + DESC + ")");
      expect(local).not.toContain(SELF);
    },
  );

  it("keeps recognized ids on the trigger image loaded by imageForRun", async () => {
    const image = sharedImage(["m-yuki"]);
    tables["room_runs"]!.push({
      id: "run-1",
      room_id: roomId,
      trigger_message_id: image,
      planned_member_ids: [],
      status: "running",
    });
    expect(await imageForRun(roomId, "run-1", "m-yuki")).toMatchObject({
      id: image,
      image_recognized_member_ids: ["m-yuki"],
    });
    expect(await imageForRun(roomId, "run-1", "m-ani")).toBeNull();
  });

  it("does not leak a restricted image or its recognized members on remote and LLM paths", async () => {
    const image = sharedImage(["m-ani"], ["m-yuki", "m-ani"]);
    for (const who of ["yuki", "local"] as const) {
      const prompt = await turn(who, image);
      expect(prompt).not.toBe("MISSING");
      expect(prompt).not.toContain(DESC);
      expect(prompt).not.toContain(SELF);
      expect(prompt).not.toContain("image_recognized_member_ids");
      expect(prompt).toContain("Red showed an image to Ani.");
    }
    const ani = await turn("ani", image);
    expect(ani).toContain("You and Yuki are in this image.");
    expect(ani).toContain(DESC);
  });

  it("personalizes read_room_messages and wait_for_messages and hides restricted recognition", async () => {
    tables["rooms"]![0]!["turn_mode"] = "parallel";
    // PUK is recognized here; restrict the second image to Yuki while also recording PUK,
    // so even a recognized non-recipient must not receive anything.
    sharedImage(null, ["m-puk"]);
    const restricted = sharedImage(["m-yuki"], ["m-yuki", "m-puk"]);
    tables["messages"]!.find((m) => m["id"] === restricted)!["image_description"] =
      "Secret picture of Yuki and PUK.";

    type Result = { messages: { body: string }[] };
    const results = [
      (await callTool(pukCaller(), "read_room_messages", {})) as Result,
      (await callTool(pukCaller(), "wait_for_messages", {
        since_id: 0,
        timeout_seconds: 0,
      })) as Result,
    ];
    for (const result of results) {
      const all = JSON.stringify(result);
      expect(
        result.messages.some((m) =>
          m.body.includes(
            "(Red is showing you an image. You are in this image. What you see: " + DESC + ")",
          ),
        ),
      ).toBe(true);
      expect(all).not.toContain("Secret picture");
      expect(all).not.toContain("image_recognized_member_ids");
      expect(count(all, SELF)).toBe(1);
    }

    const yuki: Caller = {
      type: "agent",
      agentId: "a-yuki",
      name: "Yuki",
      role: "companion",
      sponsorId: "owner",
    };
    const yukiRead = JSON.stringify(await callTool(yuki, "read_room_messages", {}));
    expect(yukiRead).toContain("(Red is showing you an image. PUK is in this image. What you see: " + DESC + ")");
    expect(yukiRead).toContain(
      "(Red is showing you an image. You and PUK are in this image. What you see: Secret picture of Yuki and PUK.)",
    );
  });

  it.each([false, true])("personalizes webhooks (restricted: %s)", async (restricted) => {
    const image = sharedImage(restricted ? ["m-yuki"] : null, ["m-yuki"]);
    await releaseSequentialTurn(roomId, image, "m-puk", "turn-1");
    const other = String((vi.mocked(fetch).mock.calls.at(-1)?.[1] as RequestInit).body);
    expect(other).not.toContain(SELF);
    expect(other).not.toContain("image_recognized_member_ids");
    if (restricted) expect(other).not.toContain(DESC);
    else expect(other).toContain("(Red is showing you an image. Yuki is in this image. What you see: " + DESC + ")");

    tables["agent_mcp_tokens"] = [
      {
        agent_id: "a-yuki",
        webhook_url: "https://yuki.example.com/hook",
        webhook_secret_enc: "encrypted",
        webhook_trigger: "all",
        token_revoked_at: null,
      },
    ];
    vi.mocked(fetch).mockClear();
    await releaseSequentialTurn(roomId, image, "m-yuki", "turn-2");
    const own = String((vi.mocked(fetch).mock.calls.at(-1)?.[1] as RequestInit).body);
    expect(own).toContain(
      "(Red is showing you an image. You are in this image. What you see: " + DESC + ")",
    );

    // A later message carries the image in recent_messages; still filtered per recipient.
    const later = addMessage("red", "Dinner?");
    tables["agent_mcp_tokens"] = [
      {
        agent_id: "a-puk",
        webhook_url: "https://puk.example.com/hook",
        webhook_secret_enc: "encrypted",
        webhook_trigger: "all",
        token_revoked_at: null,
      },
    ];
    vi.mocked(fetch).mockClear();
    await releaseSequentialTurn(roomId, later, "m-puk", "turn-3");
    const history = String((vi.mocked(fetch).mock.calls.at(-1)?.[1] as RequestInit).body);
    expect(history).not.toContain(SELF);
    if (restricted) expect(history).not.toContain(DESC);
    else expect(history).toContain(DESC);
  });

  it("names recognized agents in summaries and the Natural orchestrator, and omits restricted images", async () => {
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
    sharedImage(null, ["m-yuki"]);
    const restricted = sharedImage(["m-yuki"], ["m-yuki"]);
    tables["messages"]!.find((m) => m["id"] === restricted)!["image_description"] =
      "Secret picture of Yuki.";

    await summarizeRoom("owner", roomId);
    let prompts = callOpenAiCompatible.mock.calls.map((c) => JSON.stringify(c[0])).join("\n");
    expect(prompts).toContain(DESC);
    expect(prompts).toContain("Yuki is in this image.");
    expect(prompts).not.toContain(SELF);
    expect(prompts).not.toContain("Secret picture");

    callOpenAiCompatible.mockClear();
    const next = addMessage("red", "Who wants to talk?");
    await decideAutoPlan({
      room: { id: roomId, name: "RedChat", created_by: "owner", auto_orchestrator_agent_id: null },
      message: tables["messages"]!.find((m) => m["id"] === next) as never,
    });
    prompts = callOpenAiCompatible.mock.calls.map((c) => JSON.stringify(c[0])).join("\n");
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts).toContain("Yuki is in this image.");
    expect(prompts).not.toContain(SELF);
    expect(prompts).not.toContain("Secret picture");
  });
});

vi.mock("@/lib/vision.server", async (original) => ({
  ...(await original<typeof import("@/lib/vision.server")>()),
  saveChatImage: () => ({ imagePath: "room/image.png", imageMime: "image/png" }),
}));

describe("recognition from vision request to saved message", () => {
  const dataUrl =
    "data:image/png;base64," +
    Buffer.from(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])).toString(
      "base64",
    );

  function seedAgents(withAppearance = true) {
    tables["rooms"]![0]!["created_by"] = "owner";
    tables["room_members"]![0]!["in_room"] = true;
    tables["agents"] = [
      {
        id: "a-yuki",
        owner_id: "owner",
        connector: "mcp_remote",
        mcp_url: null,
        appearance: withAppearance ? "Test trait for the first agent." : "",
      },
      {
        id: "a-ani",
        owner_id: "owner",
        connector: "openai_compatible",
        base_url: "https://api.example.com/v1",
        model: "vision",
        supports_vision: true,
        mcp_url: null,
        appearance: null,
      },
    ];
  }

  function modelAnswers(content: string) {
    const requests: { max_tokens: number; messages: { role: string; content: unknown }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        if (String(url).includes("/chat/completions")) {
          requests.push(JSON.parse(String(init?.body)));
          return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
            status: 200,
          });
        }
        return new Response(null, { status: 200 });
      }),
    );
    return requests;
  }

  it.each([true, false])(
    "sends the same recognition rules on server and browser paths (candidates: %s)",
    async (withAppearance) => {
      seedAgents(withAppearance);
      const requests = modelAnswers(
        withAppearance ? DESC + "\n**RECOGNIZED:** Yuki" : DESC + "\nRECOGNIZED: Yuki",
      );
      const { describeImageWithServerAgent } = await import("@/lib/vision.server");
      const { describeImageLocal } = await import("@/lib/local-llm");
      const { recognitionCandidatesForUser } = await import("@/lib/recognition.server");

      const server = await describeImageWithServerAgent("owner", {
        roomId,
        agentId: "a-ani",
        imageDataUrl: dataUrl,
        userText: "@Yuki look",
      });
      const candidates = await recognitionCandidatesForUser("owner", roomId);
      const local = await describeImageLocal({
        baseUrl: "http://localhost:1234/v1",
        model: "vision",
        dataUrl,
        userText: "@Yuki look",
        candidates,
      });

      expect(requests).toHaveLength(2);
      expect(requests[1]!.messages).toEqual(requests[0]!.messages);
      for (const request of requests) {
        expect(request.max_tokens).toBe(withAppearance ? 600 : 450);
        const user = JSON.stringify(request.messages.find((m) => m.role === "user")?.content);
        if (withAppearance) {
          expect(JSON.stringify(request.messages)).toContain("Test trait for the first agent.");
          expect(user).toContain("RECOGNIZED:");
        } else {
          expect(JSON.stringify(request.messages)).not.toContain("RECOGNIZED:");
        }
      }
      expect(server.recognizedMemberIds).toEqual(withAppearance ? ["m-yuki"] : []);
      expect(local).toMatchObject({
        ok: true,
        description: server.description,
        recognizedMemberIds: server.recognizedMemberIds,
      });
      if (withAppearance) expect(server.description).toBe(DESC);
    },
  );

  it("saves only actual candidates, preserves an explicit none, and delivers the saved result", async () => {
    seedAgents();
    const { sendMessage } = await import("@/lib/rooms.server");
    tables["agent_mcp_tokens"] = [];

    await sendMessage("owner", roomId, "@Yuki look", {
      dataUrl,
      description: DESC,
      recognizedMemberIds: ["m-yuki", "m-ani", "outsider"],
    });
    const saved = tables["messages"]!.at(-1)!;
    expect(saved["image_recognized_member_ids"]).toEqual(["m-yuki"]);
    expect(saved["image_audience_member_ids"]).toEqual(["m-yuki"]);
    expect(await turn("yuki", String(saved["id"]))).toContain(SELF);

    await sendMessage("owner", roomId, "another", {
      dataUrl,
      description: DESC,
      recognizedMemberIds: [],
    });
    expect(tables["messages"]!.at(-1)!["image_recognized_member_ids"]).toBeNull();
  });
});
