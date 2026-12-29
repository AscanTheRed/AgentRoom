import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const filters: ((r: Row) => boolean)[] = [];
      const chain = {
        select: () => chain,
        eq: (key: string, value: unknown) => {
          filters.push((r) => r[key] === value);
          return chain;
        },
        in: (key: string, values: unknown[]) => {
          filters.push((r) => values.includes(r[key]));
          return chain;
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({
            data: (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r))),
            error: null,
          }).then(resolve),
      };
      return chain;
    },
  },
}));

import { listGrokBotWebhookStates } from "@/lib/agents.server";
import { agentDisplayStatus, grokBotDisplayStatus } from "@/lib/grokbot-status";

const state = (has_webhook: boolean, has_secret: boolean, token_revoked = false) => ({
  has_webhook,
  has_secret,
  token_revoked,
});

beforeEach(() => {
  db.tables = {
    agents: [
      { id: "grok", owner_id: "owner", connector: "external" },
      { id: "muse", owner_id: "owner", connector: "external" },
      { id: "other", owner_id: "owner", connector: "external" },
      { id: "legacy", owner_id: "owner", connector: "external" },
      { id: "foreign", owner_id: "someone", connector: "external" },
    ],
    agent_mcp_tokens: [
      {
        agent_id: "grok",
        incoming_kind: "grokbot",
        is_muse: false,
        webhook_url: "https://example.com/hook",
        webhook_secret_enc: "encrypted-secret-value",
        token_revoked_at: null,
      },
      {
        agent_id: "muse",
        incoming_kind: "muse",
        is_muse: true,
        webhook_url: null,
        webhook_secret_enc: null,
        token_revoked_at: null,
      },
      {
        agent_id: "other",
        incoming_kind: "other",
        is_muse: false,
        webhook_url: null,
        webhook_secret_enc: null,
        token_revoked_at: null,
      },
      {
        agent_id: "legacy",
        incoming_kind: null,
        is_muse: false,
        webhook_url: null,
        webhook_secret_enc: null,
        token_revoked_at: null,
      },
      {
        agent_id: "foreign",
        incoming_kind: "grokbot",
        is_muse: false,
        webhook_url: null,
        webhook_secret_enc: null,
        token_revoked_at: null,
      },
    ],
  };
});

describe("Grok Bot webhook status", () => {
  it("names exactly what is missing", () => {
    expect(grokBotDisplayStatus("connected", state(false, false))).toBe(
      "missing_webhook_and_secret",
    );
    expect(grokBotDisplayStatus("connected", state(false, true))).toBe("missing_webhook");
    expect(grokBotDisplayStatus("connected", state(true, false))).toBe("missing_secret");
    expect(grokBotDisplayStatus("connected", state(true, true))).toBe("connected");
  });

  it("keeps revoked, error and other non-connected states", () => {
    expect(grokBotDisplayStatus("needs_auth", state(false, false, true))).toBe("needs_auth");
    expect(grokBotDisplayStatus("connected", state(false, false, true))).toBe("needs_auth");
    expect(grokBotDisplayStatus("error", state(false, false))).toBe("error");
    expect(grokBotDisplayStatus("error", state(true, true, true))).toBe("error");
  });

  it("leaves agents without Grok Bot webhook state unchanged", () => {
    expect(agentDisplayStatus({ status: "connected", connector: "external" })).toBe("connected");
    expect(
      agentDisplayStatus({
        status: "connected",
        connector: "openai_compatible",
        grokbot_webhook: state(false, false),
      }),
    ).toBe("connected");
    expect(
      agentDisplayStatus({
        status: "connected",
        connector: "external",
        grokbot_webhook: state(false, false),
      }),
    ).toBe("missing_webhook_and_secret");
  });

  it("returns only booleans for the owner's Grok Bot agents", async () => {
    const result = await listGrokBotWebhookStates("owner");
    expect(result).toEqual([
      { agent_id: "grok", has_webhook: true, has_secret: true, token_revoked: false },
    ]);
    expect(JSON.stringify(result)).not.toContain("encrypted-secret-value");
    expect(JSON.stringify(result)).not.toContain("https://example.com/hook");

    const row = db.tables["agent_mcp_tokens"]![0]!;
    row["webhook_url"] = null;
    row["webhook_secret_enc"] = null;
    row["token_revoked_at"] = "2026-12-29T00:00:00Z";
    expect(await listGrokBotWebhookStates("owner")).toEqual([
      { agent_id: "grok", has_webhook: false, has_secret: false, token_revoked: true },
    ]);
  });

  it("shows yellow labels in every agent list", () => {
    const bits = readFileSync("src/components/agentroom/bits.tsx", "utf8");
    expect(bits).toContain(
      'missing_webhook_and_secret: { label: "Missing webhook & secret", dot: "bg-yellow-400"',
    );
    expect(bits).toContain('missing_webhook: { label: "Missing webhook", dot: "bg-yellow-400"');
    expect(bits).toContain('missing_secret: { label: "Missing secret", dot: "bg-yellow-400"');
    for (const file of [
      "src/routes/_authenticated/app.index.tsx",
      "src/components/agentroom/Sidebar.tsx",
      "src/components/agentroom/RoomAgents.tsx",
      "src/components/agentroom/mobile/MobileAgentsTab.tsx",
    ]) {
      expect(readFileSync(file, "utf8")).toContain(
        "<StatusBadge status={agentDisplayStatus(agent)} />",
      );
    }
    expect(readFileSync("src/components/agentroom/AgentDialog.tsx", "utf8")).toContain(
      'grokBot={incomingKind === "grokbot"}',
    );
    expect(readFileSync("src/components/agentroom/ConnectAgentStep.tsx", "utf8")).toContain(
      'invalidateQueries({ queryKey: ["agents"] })',
    );
  });
});
