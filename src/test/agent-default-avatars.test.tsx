import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tables } from "@/integrations/supabase/types";
import { startingPreset, type AgentPreset } from "@/lib/agent-presets";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: undefined }),
  useMutation: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/lib/agents.functions", () => ({ detectAgentVision: vi.fn(), fetchProviderModels: vi.fn(), getExternalAgentAccess: vi.fn(), saveAgent: vi.fn(), testProviderModel: vi.fn() }));
vi.mock("@/components/agentroom/RoomSettingsDialog", () => ({ WebhookFields: () => null }));
vi.mock("@/components/agentroom/DeleteAgentDialog", () => ({ DeleteAgentDialog: () => null }));
vi.mock("@/components/agentroom/ExternalAgentAccess", () => ({ ExternalAgentAccess: () => null, RegenerateExternalAgentToken: () => null, TokenReveal: () => null }));
vi.mock("@/components/agentroom/PublicUrlConfig", () => ({ PublicUrlConfig: () => null, usePublicUrl: () => "", effectiveOrigin: (u?: string) => u || "", isLocalOrigin: () => true }));
vi.mock("@/components/agentroom/IncomingAccessStep", () => ({ IncomingAccessStep: () => null }));
vi.mock("@/components/agentroom/ConnectAgentStep", () => ({ ConnectAgentStep: () => null }));
vi.mock("@/components/agentroom/HelpTip", () => ({ HelpTip: () => null }));
vi.mock("@/components/ui/dialog", () => {
  const Box = ({ children }: { children: ReactNode }) => createElement("div", null, children);
  return { Dialog: ({ open, children }: { open: boolean; children: ReactNode }) => open ? createElement(Box, null, children) : null,
    DialogContent: Box, DialogDescription: Box, DialogFooter: Box, DialogHeader: Box, DialogTitle: Box };
});
// Native select double preserves the form's real selection handlers without Radix pointer APIs in jsdom.
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: ReactNode }) => createElement("select", { value, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onValueChange(e.target.value) }, children),
  SelectContent: ({ children }: { children: ReactNode }) => children,
  SelectItem: ({ value }: { value: string }) => createElement("option", { value }, value),
  SelectTrigger: () => null, SelectValue: () => null, SelectSeparator: () => null,
}));
vi.mock("@/components/agentroom/Avatar", () => ({
  ParticipantAvatar: () => null,
  AvatarPicker: ({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) => createElement("div", null,
    createElement("output", { "data-testid": "avatar-value" }, value ?? "empty"),
    ...["upload:owner/file.webp", "https://example.com/me.webp", "preset:bot-1", null].map((v, i) => createElement("button", { key: i, onClick: () => onChange(v) }, v ?? "Remove"))),
}));
import { AgentDialog } from "@/components/agentroom/AgentDialog";
const props = { open: true, onOpenChange: vi.fn(), agent: null, preset: null, onConnect: vi.fn() };
const view = (preset: AgentPreset | null = null) => render(createElement(AgentDialog, { ...props, preset }));
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }));
const type = (tab: string) => fireEvent.click(screen.getByTestId(`agent-type-${tab}`).querySelector("input")!);
const selectStart = (label: string) => fireEvent.change(screen.getAllByRole("combobox")[0]!, { target: { value: label } });
const avatar = (value: string) => expect(screen.getByTestId("avatar-value")).toHaveTextContent(value);
const kind = (name: "grokbot" | "muse" | "other") => fireEvent.click(screen.getByTestId(`incoming-kind-${name}`).querySelector("input")!);
afterEach(cleanup);

describe("new agent default avatar flow", () => {
  it("starts on API with no avatar, chooses Yuki for MCP and Grok Bot for incoming", () => {
    view(); expect(screen.getByTestId("agent-type-openai").querySelector("input")).toBeChecked();
    type("mcp"); click("Continue"); avatar("preset:yuki");
    click("Back"); type("external"); click("Continue"); click("Continue"); click("Skip for now"); avatar("preset:grokbot");
    click("Back"); click("Back"); click("Back"); type("openai"); type("mcp"); selectStart("Custom MCP Server"); click("Continue"); avatar("empty");
  });
  it("updates companion/example defaults and remembers each type's selection", () => {
    view(); type("mcp"); selectStart("Benny"); click("Continue"); avatar("preset:benny");
    click("Back"); type("external"); kind("muse"); click("Continue"); click("Continue"); click("Skip for now"); avatar("preset:muse");
    click("Back"); click("Back"); click("Back"); type("mcp"); click("Continue"); avatar("preset:benny");
    click("Back"); type("external"); kind("other"); click("Continue"); click("Continue"); click("Skip for now"); avatar("empty");
  });
  it("preloads a supplied preset and changes the incoming type back to the selected example", () => {
    view(startingPreset("external", "Grok Bot")); click("Continue"); click("Continue"); click("Skip for now"); avatar("preset:grokbot");
    click("Back"); click("Back"); click("Back"); kind("muse"); click("Continue"); click("Continue"); click("Skip for now"); avatar("preset:muse"); click("Back"); click("Back"); click("Back"); kind("grokbot"); click("Continue"); click("Continue"); click("Skip for now"); avatar("preset:grokbot");
  });
  it("honors and remembers a supplied MCP preset", () => {
    view(startingPreset("mcp", "Karat")); avatar("preset:karat");
    click("Back"); type("external"); type("mcp"); click("Continue"); avatar("preset:karat");
  });
  it.each(["upload:owner/file.webp", "https://example.com/me.webp", "preset:bot-1", "Remove"])("preserves user choice %s across all selection switches", choice => {
    view(startingPreset("external", "Grok Bot")); click("Continue"); click("Continue"); click("Skip for now"); click(choice);
    const expected = choice === "Remove" ? "empty" : choice;
    click("Back"); click("Back"); click("Back"); kind("muse"); click("Continue"); click("Continue"); click("Skip for now"); avatar(expected); click("Back"); click("Back"); click("Back"); kind("grokbot"); click("Continue"); click("Continue"); click("Skip for now"); avatar(expected);
    click("Back"); click("Back"); click("Back"); kind("muse"); click("Continue"); click("Continue"); click("Skip for now"); avatar(expected);
    click("Back"); click("Back"); click("Back"); type("mcp"); selectStart("Ani"); click("Continue"); avatar(expected);
    click("Back"); type("openai"); type("external"); click("Continue"); click("Continue"); click("Skip for now"); avatar(expected);
  });
  it("resets the user-choice flag on reopening for a new agent", () => {
    const preset = startingPreset("external", "Grok Bot"); const mounted = view(preset);
    click("Continue"); click("Continue"); click("Skip for now");
    click("Remove"); avatar("empty");
    mounted.rerender(createElement(AgentDialog, { ...props, open: false, preset }));
    mounted.rerender(createElement(AgentDialog, { ...props, preset }));
    click("Continue"); click("Continue"); click("Skip for now"); avatar("preset:grokbot");
    click("Back"); click("Back"); click("Back"); kind("muse"); click("Continue"); click("Continue"); click("Skip for now"); avatar("preset:muse");
  });
  it.each([null, "preset:bot-2", "https://example.com/existing.webp"])("never replaces existing avatar %s while editing", value => {
    const agent = { id: "existing", name: "Grok Bot", connector: "external", role: "specialist", status: "connected", avatar_url: value } as Tables<"agents">;
    render(createElement(AgentDialog, { ...props, agent })); avatar(value ?? "empty");
    expect(screen.queryByRole("switch", { name: "This agent is Muse" })).toBeNull();
    avatar(value ?? "empty");
  });
});
