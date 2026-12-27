import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";

const state = vi.hoisted(() => ({ roomId: undefined as string | undefined, newRoom: vi.fn(), addAgent: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ roomId: state.roomId }), useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: ReactNode; to: string }) => createElement("a", { href: to }, children),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => vi.fn() }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({}), useMutation: () => ({ isPending: false, mutate: vi.fn() }),
  useSuspenseQuery: ({ queryKey }: { queryKey: string[] }) => ({ data: queryKey[0] === "profile"
    ? { id: "me", displayName: "Red", email: "red@example.test" }
    : queryKey[0] === "rooms" ? [{ id: "r1", name: "RedChat", created_by: "me", agentCount: 1, unread: 0, room_type: "human" }]
    : [{ id: "a1", name: "Yuki", role: "companion", status: "connected" }] }),
}));
vi.mock("@/lib/queries", () => ({ profileQuery: () => ({ queryKey: ["profile"] }), roomsQuery: () => ({ queryKey: ["rooms"] }), agentsQuery: () => ({ queryKey: ["agents"] }) }));
vi.mock("@/lib/rooms.functions", () => ({ updateRoomSettings: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signOut: vi.fn() } } }));
vi.mock("@/components/agentroom/shell-context", () => ({ useShell: () => ({ openNewRoom: state.newRoom, openAgentDialog: state.addAgent }) }));
vi.mock("@/components/agentroom/AddAgentToRoomDialog", () => ({ AddAgentToRoomDialog: () => null }));
vi.mock("@/components/agentroom/DeleteAgentPickerDialog", () => ({ DeleteAgentPickerDialog: () => null }));
vi.mock("@/components/agentroom/ProfileDialog", () => ({ ProfileDialog: () => null }));
vi.mock("@/components/agentroom/RoomIcon", () => ({ RoomIcon: () => null }));
vi.mock("@/components/agentroom/Avatar", () => ({ ParticipantAvatar: () => null }));
vi.mock("@/components/agentroom/bits", () => ({ Logo: () => "AgentRoom", RoleBadge: () => null, StatusBadge: () => null }));
vi.mock("@/components/agentroom/RoomAgents", () => ({ RoomAgents: () => createElement("div", null, "Room agent list") }));
vi.mock("@/components/agentroom/RemoveAgentFromRoomDialog", () => ({ RemoveAgentFromRoomAction: () => createElement("button", { "aria-label": "Remove agent" }, "−") }));

import { Sidebar } from "@/components/agentroom/Sidebar";
const sidebar = readFileSync("src/components/agentroom/Sidebar.tsx", "utf8");
const help = readFileSync("src/components/agentroom/HelpTip.tsx", "utf8");
const view = () => render(createElement(TooltipProvider, null, createElement(Sidebar)));

beforeEach(() => { state.roomId = undefined; localStorage.clear(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Sidebar sections", () => {
  it("opens both sections by default with matching primary semibold headings and open chevrons", () => {
    view();
    for (const name of ["Rooms", "My Agents"]) {
      const toggle = screen.getByRole("button", { name });
      expect(toggle).toHaveAttribute("type", "button");
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(toggle.querySelector("span")).toHaveClass("font-semibold", "text-primary");
      expect(toggle.querySelector("svg")).toHaveClass("lucide-chevron-down", "size-3.5", "shrink-0");
    }
  });

  it("hides Rooms content and lower actions while leaving the header plus clickable", () => {
    view(); fireEvent.click(screen.getByRole("button", { name: "Rooms" }));
    expect(screen.getByRole("button", { name: "Rooms" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("RedChat")).not.toBeVisible();
    expect(screen.queryByRole("button", { name: "Join via invite link" })).toBeNull();
    const plus = screen.getByRole("button", { name: "New Room" });
    fireEvent.click(plus); expect(state.newRoom).toHaveBeenCalledOnce();
    expect(plus.closest('button[aria-expanded]')).toBeNull();
    expect(localStorage.getItem("agentroom:sidebar:rooms-collapsed")).toBe("true");
  });

  it("hides personal agents and the lower Add Agent while preserving header minus and plus", () => {
    view(); fireEvent.click(screen.getByRole("button", { name: "My Agents" }));
    expect(screen.getByText("Yuki")).not.toBeVisible();
    expect(screen.getByRole("button", { name: "Delete agent" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add Agent" }));
    expect(state.addAgent).toHaveBeenCalledOnce();
    expect(localStorage.getItem("agentroom:sidebar:agents-collapsed")).toBe("true");
    expect(screen.getByRole("button", { name: "My Agents" }).querySelector("svg")).toHaveClass("lucide-chevron-right");
  });

  it("restores independent stored states and persists reopening", () => {
    localStorage.setItem("agentroom:sidebar:rooms-collapsed", "true");
    localStorage.setItem("agentroom:sidebar:agents-collapsed", "false");
    view(); expect(screen.getByRole("button", { name: "Rooms" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "My Agents" })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Rooms" }));
    expect(localStorage.getItem("agentroom:sidebar:rooms-collapsed")).toBe("false");
  });

  it("shows the active room name only in a collapsed Rooms header and hides RoomAgents independently", () => {
    state.roomId = "r1"; view(); expect(screen.queryByText("In RedChat")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Rooms" }));
    expect(screen.getByText("In RedChat")).toBeVisible(); expect(screen.getByText("In RedChat")).toHaveAttribute("title", "In RedChat");
    fireEvent.click(screen.getByRole("button", { name: "Room Agents" }));
    expect(screen.getByText("Room agent list")).not.toBeVisible();
    expect(screen.getByRole("button", { name: "Remove agent" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add agent to room" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Rooms In RedChat" }));
    expect(screen.queryByText("In RedChat")).toBeNull();
  });

  it("never shows an active indicator on Home, Help, or an unknown room", () => {
    localStorage.setItem("agentroom:sidebar:rooms-collapsed", "true");
    const mounted = view(); expect(screen.queryByText(/^In /)).toBeNull();
    state.roomId = "unknown"; mounted.rerender(createElement(TooltipProvider, null, createElement(Sidebar)));
    expect(screen.queryByText(/^In /)).toBeNull();
  });

  it("survives throwing storage and keeps server rendering expanded without reading storage", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const html = renderToString(createElement(TooltipProvider, null, createElement(Sidebar)));
    expect(html).toContain('aria-expanded="true"'); expect(get).not.toHaveBeenCalled();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    view(); fireEvent.click(screen.getByRole("button", { name: "My Agents" }));
    expect(screen.getByRole("button", { name: "My Agents" })).toHaveAttribute("aria-expanded", "false");
    expect(sidebar).toContain('if (typeof window === "undefined") return;');
  });

  it("uses the existing 600 ms hover help without info icons and preserves the asserted wiring", () => {
    view(); expect(document.querySelector("[data-help-tip]")).toBeNull();
    expect(sidebar).not.toContain("<HelpTip"); expect(sidebar).toContain('<HoverHelp label="Rooms"');
    expect(sidebar).toContain('<HoverHelp label={activeRoomId ? "Room Agents" : "My Agents"}');
    expect(sidebar).toContain("in Sequential mode and agent-only rounds, agents reply in this order");
    expect(help).toContain("<TooltipProvider delayDuration={600} skipDelayDuration={0}>");
    expect(sidebar).toContain('{activeRoomId ? "Room Agents" : "My Agents"}');
    expect(sidebar).toContain('{activeRoomId && <RoomAgents roomId={activeRoomId} />}');
    expect(sidebar).toContain('<button onClick={openAgentSection}');
  });
});
