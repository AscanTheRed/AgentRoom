import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  events: [] as string[],
  agent: { id: "a1", owner_id: "owner", connector: "mcp_remote", mcp_url: "https://mcp.example.com/mcp" },
  revoke: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const filters: Record<string, unknown> = {};
      const chain = {
        select: () => chain,
        delete: () => {
          state.events.push("delete");
          return chain;
        },
        eq: (key: string, value: unknown) => {
          filters[key] = value;
          return chain;
        },
        maybeSingle: async () => ({
          data: filters["id"] === state.agent.id && filters["owner_id"] === state.agent.owner_id ? state.agent : null,
        }),
      };
      return chain;
    },
  },
}));
vi.mock("@/lib/mcp-oauth.server", () => ({ startOAuth: vi.fn(), revokeAgentOAuth: state.revoke }));

import { deleteAgent } from "@/lib/agents.server";

describe("deleteAgent MCP revocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.events = [];
    state.agent.connector = "mcp_remote";
  });

  it("revokes MCP tokens before deleting the agent", async () => {
    state.revoke.mockImplementation(async () => {
      state.events.push("revoke");
      return { attempted: true, revoked: true };
    });
    await expect(deleteAgent("owner", "a1")).resolves.toEqual({ ok: true, mcpRevoked: true });
    expect(state.revoke).toHaveBeenCalledWith("a1", state.agent.mcp_url);
    expect(state.events).toEqual(["revoke", "delete"]);
  });

  it("still deletes the agent if revocation throws", async () => {
    state.revoke.mockRejectedValue(new Error("offline"));
    await expect(deleteAgent("owner", "a1")).resolves.toEqual({ ok: true, mcpRevoked: false });
    expect(state.events).toEqual(["delete"]);
  });

  it("does not attempt OAuth revocation for other agent types", async () => {
    state.agent.connector = "external";
    await expect(deleteAgent("owner", "a1")).resolves.toEqual({ ok: true, mcpRevoked: false });
    expect(state.revoke).not.toHaveBeenCalled();
    expect(state.events).toEqual(["delete"]);
  });

  it("neither revokes nor deletes another user's agent", async () => {
    await expect(deleteAgent("someone", "a1")).rejects.toThrow("Agent not found.");
    expect(state.revoke).not.toHaveBeenCalled();
    expect(state.events).toEqual([]);
  });
});
