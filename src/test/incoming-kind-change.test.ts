import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, loadSecrets, saveSecrets, sendTestWebhook } = vi.hoisted(() => ({
  from: vi.fn(),
  loadSecrets: vi.fn(),
  saveSecrets: vi.fn(),
  sendTestWebhook: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn(), sendTestWebhook }));
vi.mock("@/lib/agent-secrets.server", () => ({ loadSecrets, saveSecrets }));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: vi.fn() }));

import { saveAgent, testExternalAgentWebhook } from "@/lib/agents.server";
import { grokBotActivationPrompt } from "@/lib/tailscale";

type Row = Record<string, unknown>;

/** A tiny in-memory stand-in for the admin client: filters, insert, update and delete. */
function database(tables: Record<string, Row[]>) {
  let seq = 0;
  from.mockImplementation((table: string) => {
    const rows = (tables[table] ??= []);
    const tests: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null;
    let remove = false;
    let inserted: Row[] | null = null;
    const run = () => {
      if (inserted) return inserted;
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (patch) for (const r of hit) Object.assign(r, patch);
      if (remove) for (const r of hit) rows.splice(rows.indexOf(r), 1);
      return hit;
    };
    const chain = {
      select: () => chain,
      insert: (value: Row | Row[]) => {
        inserted = (Array.isArray(value) ? value : [value]).map((r) => ({
          id: `row-${++seq}`,
          status: "pending",
          claimed_at: null,
          reply_text: null,
          reply_note: null,
          error: null,
          created_at: "2099-01-01T00:00:00Z",
          ...r,
        }));
        rows.push(...inserted);
        return chain;
      },
      update: (value: Row) => ((patch = value), chain),
      delete: () => ((remove = true), chain),
      eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), chain),
      neq: (k: string, v: unknown) => (tests.push((r) => r[k] !== v), chain),
      lt: (k: string, v: string) => (tests.push((r) => String(r[k]) < v), chain),
      lte: () => chain,
      in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), chain),
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: run(), error: null }),
    };
    return chain;
  });
  return tables;
}

describe("changing an existing incoming agent's type", () => {
  let db: Record<string, Row[]>;
  beforeEach(() => {
    vi.clearAllMocks();
    db = database({
      agents: [
        {
          id: "a1",
          owner_id: "owner",
          name: "Agent",
          role: "specialist",
          connector: "external",
          status: "connected",
        },
      ],
      agent_mcp_tokens: [
        {
          agent_id: "a1",
          token_hash: "original-hash",
          token_hint: "original-hint",
          token_revoked_at: null,
          incoming_kind: "grokbot",
          is_muse: false,
          muse_email: null,
          webhook_url: "https://hooks.example.com/hook",
          webhook_secret_enc: "encrypted",
          webhook_trigger: "all",
        },
      ],
      room_members: [
        { id: "member", room_id: "room", agent_id: "a1", kind: "agent", enabled: true },
      ],
    });
  });

  const change = (incomingKind?: "grokbot" | "muse" | "other", isMuse?: boolean, owner = "owner") =>
    saveAgent(owner, {
      id: "a1",
      name: "Agent",
      role: "specialist",
      connector: "external",
      webhookUrl: "https://hooks.example.com/hook",
      webhookTrigger: "all",
      ...(incomingKind ? { incomingKind } : {}),
      ...(isMuse === undefined ? {} : { isMuse }),
      museEmail: incomingKind === "muse" || isMuse ? "agent@muse.ai" : null,
    });

  it("switches between all three types and keeps the token, rooms and saved webhook", async () => {
    const members = structuredClone(db["room_members"]);
    for (const kind of ["muse", "other", "grokbot", "muse", "grokbot"] as const) {
      // The explicit type wins even if an old caller sends a conflicting Muse flag.
      const result = await change(kind, kind !== "muse");
      expect(result).toEqual({ agentId: "a1", token: null });
      expect(db["agent_mcp_tokens"]).toHaveLength(1);
      expect(db["agent_mcp_tokens"]![0]).toMatchObject({
        incoming_kind: kind,
        is_muse: kind === "muse",
        muse_email: kind === "muse" ? "agent@muse.ai" : null,
        token_hash: "original-hash",
        token_hint: "original-hint",
        token_revoked_at: null,
        webhook_url: "https://hooks.example.com/hook",
        webhook_secret_enc: "encrypted",
      });
      expect(db["room_members"]).toEqual(members);
    }
  });

  it("keeps both fields consistent for callers that only send the Muse flag", async () => {
    await change(undefined, true);
    expect(db["agent_mcp_tokens"]![0]).toMatchObject({ incoming_kind: "muse", is_muse: true });
    await change(undefined, false);
    expect(db["agent_mcp_tokens"]![0]).toMatchObject({ incoming_kind: "other", is_muse: false });
    await change("grokbot");
    await change(undefined, false);
    expect(db["agent_mcp_tokens"]![0]).toMatchObject({ incoming_kind: "grokbot", is_muse: false });
  });

  it("does not send a test webhook while the agent is Muse", async () => {
    await change("muse");
    await expect(testExternalAgentWebhook("owner", "a1")).rejects.toThrow(
      "Muse does not use webhooks",
    );
    expect(sendTestWebhook).not.toHaveBeenCalled();
  });

  it("refuses to change another owner's agent", async () => {
    await expect(change("muse", undefined, "someone-else")).rejects.toThrow("Agent not found.");
    expect(db["agent_mcp_tokens"]![0]).toMatchObject({ incoming_kind: "grokbot", is_muse: false });
  });

  it.each([undefined, "https://machine.example-tailnet.ts.net"])(
    "tells Grok Bot to reply to every assigned turn (%s)",
    (publicUrl) => {
      const prompt = grokBotActivationPrompt({
        agentName: "Grok Bot",
        ...(publicUrl ? { publicUrl } : {}),
      });
      expect(prompt).toContain("reply to that turn");
      expect(prompt).toContain("Do this for every assigned turn, even if nobody @mentioned you");
      expect(prompt).toContain("within 60 seconds");
    },
  );
});
