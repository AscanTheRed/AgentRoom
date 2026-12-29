import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  detectServer: vi.fn(),
  describeServer: vi.fn(),
  detectLocal: vi.fn(),
  describeLocal: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/agents.functions", () => ({ detectAgentVision: m.detectServer }));
vi.mock("@/lib/rooms.functions", () => ({ describeRoomImage: m.describeServer, getRoomRecognitionCandidates: async () => [] }));
vi.mock("@/lib/local-llm", () => ({
  LOCAL_BROWSER: "local_browser",
  LOCAL_RUNNERS: [{ id: "lmstudio" }, { id: "ollama" }, { id: "atomic" }, { id: "custom" }],
  assertLoopbackUrl: vi.fn(),
  readLocalKey: () => "",
  describeImageLocal: m.describeLocal,
}));
vi.mock("@/lib/vision-detect", () => ({ detectRunnerVision: m.detectLocal }));

import type { Tables } from "@/integrations/supabase/types";
import { DETECT_RETRY_MS, useVision } from "@/hooks/use-vision";

type Agent = Tables<"agents">;
function agent(id: string, over: Partial<Agent> = {}): Agent {
  return {
    id,
    owner_id: "owner",
    name: id,
    connector: "local_browser",
    local_runner: "lmstudio",
    base_url: "http://localhost:1234/v1",
    model: id,
    supports_vision: true,
    ...over,
  } as Agent;
}
const cloud = (id: string) =>
  agent(id, {
    connector: "openai_compatible",
    local_runner: null,
    base_url: "https://api.example.com/v1",
  });

let client: QueryClient;
function setup(agents: Agent[]) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useVision({ roomId: "room", ownerId: "owner", agents, members: [] }), {
    wrapper,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  m.describeServer.mockResolvedValue({ description: "cloud description" });
  m.describeLocal.mockResolvedValue({ ok: true, description: "local description" });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe("useVision describer fallback", () => {
  it("does not call a paid API when every local describer fails", async () => {
    m.describeLocal.mockResolvedValue({ ok: false, message: "LM Studio is offline" });
    m.describeServer.mockRejectedValue(new Error("Tunnel offline"));
    const tunnel = agent("tunnel", {
      connector: "openai_compatible",
      base_url: "https://tunnel.example.com/v1",
    });
    const { result } = setup([cloud("paid"), agent("direct"), tunnel]);
    await expect(result.current.describeImage("data:image/png;base64,AA==", "")).rejects.toThrow(
      "Tunnel offline",
    );
    expect(m.describeLocal).toHaveBeenCalledTimes(1);
    expect(m.describeServer).toHaveBeenCalledTimes(1);
    expect(m.describeServer.mock.calls[0]![0].data.agentId).toBe("tunnel");
  });

  it("falls back to another local model", async () => {
    m.describeLocal
      .mockRejectedValueOnce(new Error("failed"))
      .mockResolvedValueOnce({ ok: true, description: "a cat" });
    const { result } = setup([agent("one"), agent("two"), cloud("paid")]);
    await expect(result.current.describeImage("data:image/png;base64,AA==", "")).resolves.toEqual(
      expect.objectContaining({ description: "a cat" }),
    );
    expect(m.describeServer).not.toHaveBeenCalled();
  });

  it("uses API models and falls back between them when there is no local vision model", async () => {
    m.describeServer.mockRejectedValueOnce(new Error("failed"));
    const { result } = setup([cloud("one"), cloud("two")]);
    await expect(result.current.describeImage("data:image/png;base64,AA==", "")).resolves.toEqual(
      expect.objectContaining({ description: "cloud description" }),
    );
    expect(m.describeServer).toHaveBeenCalledTimes(2);
  });
});

describe("useVision auto-detection", () => {
  it("retries an unreachable runner after a few seconds and enables vision when it starts", async () => {
    vi.useFakeTimers();
    focusManager.setFocused(true);
    m.detectLocal.mockResolvedValueOnce(null).mockResolvedValueOnce(true);
    const { result } = setup([agent("darkidol", { supports_vision: null })]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(m.detectLocal).toHaveBeenCalledTimes(1);
    expect(result.current.hasVision).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DETECT_RETRY_MS + 10);
    });
    expect(m.detectLocal).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(result.current.hasVision).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(m.detectLocal).toHaveBeenCalledTimes(2);
  });

  it("keeps a confirmed negative result cached", async () => {
    vi.useFakeTimers();
    focusManager.setFocused(true);
    m.detectLocal.mockResolvedValue(false);
    setup([agent("text-only", { supports_vision: null })]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(m.detectLocal).toHaveBeenCalledTimes(1);
  });

  it("sends the server the saved tunnel model's address, model and runner", async () => {
    m.detectServer.mockResolvedValue({ vision: true });
    const { result } = setup([
      agent("tunnel", {
        connector: "openai_compatible",
        base_url: "https://tunnel.example.com/v1",
        supports_vision: null,
      }),
    ]);
    await waitFor(() => expect(result.current.hasVision).toBe(true));
    expect(m.detectServer).toHaveBeenCalledWith({
      data: {
        agentId: "tunnel",
        baseUrl: "https://tunnel.example.com/v1",
        model: "tunnel",
        runner: "lmstudio",
      },
    });
  });
});
