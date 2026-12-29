const { db, submitted, errors } = vi.hoisted(() => ({
  db: {
    agents: [] as Record<string, unknown>[],
    room_members: [] as Record<string, unknown>[],
  } as Record<string, Record<string, unknown>[]>,
  submitted: [] as Record<string, unknown>[],
  errors: [] as unknown[],
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const rows = (db[table] ??= []);
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      let result: Record<string, unknown>[] | null = null;
      const run = () => result ?? rows.filter((r) => filters.every((f) => f(r)));
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
        neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), q),
        in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
        insert: (r: Record<string, unknown>) => {
          const row = { id: "agent-" + (rows.length + 1), appearance: null, ...r };
          rows.push(row);
          result = [row];
          return q;
        },
        update: (patch: Record<string, unknown>) => {
          result = run();
          for (const r of result) Object.assign(r, patch);
          return q;
        },
        single: async () => ({ data: run()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => unknown) => resolve({ data: run(), error: null }),
      };
      return q;
    },
  },
}));
import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tables } from "@/integrations/supabase/types";
import { startingPreset, type AgentPreset } from "@/lib/agent-presets";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: undefined }),
  useMutation: (o: {
    mutationFn: () => Promise<unknown>;
    onSuccess?: (v: unknown) => unknown;
  }) => ({
    isPending: false,
    mutate: () => {
      void o
        .mutationFn()
        .then((v) => o.onSuccess?.(v))
        .catch((e) => {
          errors.push(e);
        });
    },
  }),
}));
vi.mock("@/lib/agents.functions", () => ({
  detectAgentVision: vi.fn(),
  fetchProviderModels: vi.fn(),
  getExternalAgentAccess: vi.fn(),
  testProviderModel: vi.fn(),
  saveAgent: async ({ data }: { data: SaveAgentInput }) => {
    submitted.push({ ...data });
    const server = await import("@/lib/agents.server");
    return server.saveAgent("owner", data);
  },
}));
vi.mock("@/components/agentroom/RoomSettingsDialog", () => ({ WebhookFields: () => null }));
vi.mock("@/components/agentroom/DeleteAgentDialog", () => ({ DeleteAgentDialog: () => null }));
vi.mock("@/components/agentroom/ExternalAgentAccess", () => ({
  ExternalAgentAccess: () => null,
  RegenerateExternalAgentToken: () => null,
  TokenReveal: () => null,
}));
vi.mock("@/components/agentroom/PublicUrlConfig", () => ({
  PublicUrlConfig: () => null,
  usePublicUrl: () => "",
  effectiveOrigin: (u?: string) => u || "",
  isLocalOrigin: () => true,
}));
vi.mock("@/components/agentroom/IncomingAccessStep", () => ({ IncomingAccessStep: () => null }));
vi.mock("@/components/agentroom/ConnectAgentStep", () => ({ ConnectAgentStep: () => null }));
vi.mock("@/components/agentroom/HelpTip", () => ({ HelpTip: () => null }));
vi.mock("@/components/ui/dialog", () => {
  const Box = ({ children }: { children: ReactNode }) => createElement("div", null, children);
  return {
    Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
      open ? createElement(Box, null, children) : null,
    DialogContent: Box,
    DialogDescription: Box,
    DialogFooter: Box,
    DialogHeader: Box,
    DialogTitle: Box,
  };
});
// Native select double preserves the form's real selection handlers without Radix pointer APIs in jsdom.
vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    children: ReactNode;
  }) =>
    createElement(
      "select",
      {
        value,
        onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onValueChange(e.target.value),
      },
      children,
    ),
  SelectContent: ({ children }: { children: ReactNode }) => children,
  SelectItem: ({ value }: { value: string }) => createElement("option", { value }, value),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectSeparator: () => null,
}));
vi.mock("@/components/agentroom/Avatar", () => ({
  ParticipantAvatar: () => null,
  AvatarPicker: ({
    value,
    onChange,
  }: {
    value: string | null;
    onChange: (v: string | null) => void;
  }) =>
    createElement(
      "div",
      null,
      createElement("output", { "data-testid": "avatar-value" }, value ?? "empty"),
      ...["upload:owner/file.webp", "https://example.com/me.webp", "preset:bot-1", null].map(
        (v, i) => createElement("button", { key: i, onClick: () => onChange(v) }, v ?? "Remove"),
      ),
    ),
}));
import type { SaveAgentInput } from "@/lib/agents.server";
import { AgentDialog } from "@/components/agentroom/AgentDialog";
import { ANIMATES_APPEARANCES } from "@/lib/appearance";
import { loadRecognitionCandidates } from "@/lib/recognition.server";

const ORIGINAL_YUKI = ANIMATES_APPEARANCES["yuki"]!;
const DEFAULT = "Generic test appearance for the preset.";
const props = { open: true, onOpenChange: vi.fn(), agent: null, preset: null, onConnect: vi.fn() };
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name: new RegExp("^" + name + "$") }));

beforeEach(() => {
  db["agents"] = [];
  db["room_members"] = [];
  submitted.length = 0;
  errors.length = 0;
  ANIMATES_APPEARANCES["yuki"] = DEFAULT;
});
afterEach(() => {
  cleanup();
  ANIMATES_APPEARANCES["yuki"] = ORIGINAL_YUKI;
});

const field = () => screen.getByLabelText("Appearance") as HTMLTextAreaElement;

async function create(change?: string) {
  view();
  fireEvent.click(screen.getByTestId("agent-type-mcp").querySelector("input")!);
  fireEvent.change(screen.getAllByRole("combobox")[0]!, { target: { value: "Yuki" } });
  click("Continue");
  await waitFor(() => expect(field().value).toBe(DEFAULT));
  if (change !== undefined) fireEvent.change(field(), { target: { value: change } });
  fireEvent.click(
    screen.getAllByRole("button", {
      name: /^(Save|Save agent|Add agent|Connect|Save and connect|Save & connect)$/i,
    })[0]!,
  );
  await waitFor(() => expect(errors.length + db["agents"]!.length).toBeGreaterThan(0));
  expect(errors).toEqual([]);
  const agent = db["agents"]![0]!;
  db["room_members"] = [
    {
      id: "member-1",
      room_id: "room-1",
      display_name: "Yuki",
      kind: "agent",
      enabled: true,
      agent_id: agent["id"],
      appearance: null,
    },
  ];
  return agent;
}

function view() {
  return render(createElement(AgentDialog, props));
}

async function edit(agent: Record<string, unknown>, change?: string) {
  cleanup();
  render(
    createElement(AgentDialog, {
      ...props,
      agent: { ...agent, status: "connected" } as unknown as Tables<"agents">,
    }),
  );
  await waitFor(() => expect(field()).toBeTruthy());
  const shown = field().value;
  if (change !== undefined) fireEvent.change(field(), { target: { value: change } });
  const before = submitted.length;
  fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
  await waitFor(() => expect(submitted.length).toBe(before + 1));
  await waitFor(() => expect(props.onOpenChange).toHaveBeenCalled());
  // Let the asynchronous server save finish.
  await new Promise((r) => setTimeout(r, 0));
  return shown;
}

describe("Appearance through the agent wizard and server", () => {
  it("stores NULL for a new Animates agent and uses the default in the room", async () => {
    const agent = await create();
    expect(submitted[0]!["appearance"]).toBe(DEFAULT);
    expect(agent["appearance"]).toBeNull();
    expect(await loadRecognitionCandidates("room-1")).toEqual([
      { memberId: "member-1", name: "Yuki", appearance: DEFAULT },
    ]);

    expect(await edit(agent)).toBe(DEFAULT);
    expect(db["agents"]![0]!["appearance"]).toBeNull();

    await edit(db["agents"]![0]!, "");
    await waitFor(() => expect(db["agents"]![0]!["appearance"]).toBe(""));
    expect(await loadRecognitionCandidates("room-1")).toEqual([]);

    expect(await edit(db["agents"]![0]!)).toBe("");
    await new Promise((r) => setTimeout(r, 0));
    expect(db["agents"]![0]!["appearance"]).toBe("");
  });

  it("keeps a field cleared during creation cleared", async () => {
    const agent = await create("");
    expect(agent["appearance"]).toBe("");
    expect(await loadRecognitionCandidates("room-1")).toEqual([]);
  });

  it("stores sanitized custom appearance and uses it for recognition", async () => {
    const agent = await create("  <short>   dark hair  ");
    expect(agent["appearance"]).toBe("short dark hair");
    expect((await loadRecognitionCandidates("room-1"))[0]?.appearance).toBe("short dark hair");
    expect(field().maxLength).toBe(500);
  });
});

describe("Appearance when the MCP URL changes", () => {
  const changeUrl = (value: string) =>
    fireEvent.change(document.getElementById("agent-mcp")!, { target: { value } });
  const ani = "https://mcp.animates.ai/mcp/ani";

  async function openNew() {
    view();
    fireEvent.click(screen.getByTestId("agent-type-mcp").querySelector("input")!);
    fireEvent.change(screen.getAllByRole("combobox")[0]!, { target: { value: "Yuki" } });
    click("Continue");
    await waitFor(() => expect(field().value).toBe(DEFAULT));
  }

  async function saveNew() {
    fireEvent.click(
      screen.getAllByRole("button", {
        name: /^(Save|Save agent|Add agent|Connect|Save and connect|Save & connect)$/i,
      })[0]!,
    );
    await waitFor(() => expect(errors.length + db["agents"]!.length).toBeGreaterThan(0));
    expect(errors).toEqual([]);
  }

  it("refreshes an untouched field and keeps the new character's default as NULL", async () => {
    await openNew();
    changeUrl("https://mcp.animates.ai/mcp/a");
    expect(field().value).toBe("");
    changeUrl(ani);
    expect(field().value).toBe(ANIMATES_APPEARANCES["ani"]);
    await saveNew();
    expect(submitted[0]!["appearance"]).toBe(ANIMATES_APPEARANCES["ani"]);
    expect(db["agents"]![0]!["mcp_url"]).toBe(ani);
    expect(db["agents"]![0]!["appearance"]).toBeNull();
  });

  it("clears the old default for a custom URL", async () => {
    await openNew();
    changeUrl("https://example.com/mcp");
    expect(field().value).toBe("");
    await saveNew();
    expect(db["agents"]![0]!["appearance"]).toBeNull();
    expect(await loadRecognitionCandidates("room-1")).toEqual([]);
  });

  it.each(["My own description", ""])("keeps the user's edited text %j", async (typed) => {
    await openNew();
    fireEvent.change(field(), { target: { value: typed } });
    changeUrl(ani);
    expect(field().value).toBe(typed);
  });

  it.each([null, "Saved custom description", ""])(
    "refreshes an existing agent only when it uses the default (saved: %j)",
    async (saved) => {
      const agent = await create();
      cleanup();
      render(
        createElement(AgentDialog, {
          ...props,
          agent: {
            ...agent,
            appearance: saved,
            status: "connected",
          } as unknown as Tables<"agents">,
        }),
      );
      await waitFor(() => expect(field().value).toBe(saved ?? DEFAULT));
      changeUrl(ani);
      expect(field().value).toBe(saved ?? ANIMATES_APPEARANCES["ani"]);
    },
  );
});
