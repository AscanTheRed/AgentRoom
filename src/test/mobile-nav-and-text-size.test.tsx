// Phase 2 mobile: bottom navigation with the Rooms, Agents and You tabs, and the saved chat text size.
import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENTS_GROUP_COLLAPSED_PREFIX, agentGroupKey, groupAgents, MobileAgentsTab } from "@/components/agentroom/mobile/MobileAgentsTab";
import { MobileBottomNav } from "@/components/agentroom/mobile/MobileBottomNav";
import { MobileMessageList } from "@/components/agentroom/mobile/MobileMessageList";
import { MobileRoomsTab, ROOMS_AGENT_ONLY_COLLAPSED_KEY, ROOMS_HUMAN_COLLAPSED_KEY, type MobileRoom } from "@/components/agentroom/mobile/MobileRoomsTab";
import { MobileRoomToolsSheet } from "@/components/agentroom/mobile/MobileRoomToolsSheet";
import { MobileYouTab } from "@/components/agentroom/mobile/MobileYouTab";
import { ShellContext, type MobileTab, type Shell } from "@/components/agentroom/shell-context";
import { CHAT_TEXT_SIZE_CLASS, CHAT_TEXT_SIZE_EVENT, CHAT_TEXT_SIZE_KEY, useChatTextSize } from "@/hooks/use-chat-text-size";
import type { Tables } from "@/integrations/supabase/types";

const { navigate, signOut, location } = vi.hoisted(() => ({
  navigate: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  location: { pathname: "/app" },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, children, ...rest }: { to: string; params?: Record<string, string>; children?: ReactNode }) => (
    <a href={params ? Object.entries(params).reduce((path, [key, value]) => path.replace(`$${key}`, value), to) : to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useLocation: ({ select }: { select: (l: { pathname: string }) => string }) => select(location),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signOut } } }));
vi.mock("@/components/agentroom/ProfileDialog", () => ({
  ProfileDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="Your profile" /> : null),
}));

beforeEach(() => {
  window.localStorage.clear();
  location.pathname = "/app";
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Agent = Tables<"agents">;
type Message = Tables<"messages">;

function agent(fields: Partial<Agent> & { id: string; name: string }): Agent {
  return {
    accent_color: null,
    appearance: null,
    avatar_url: null,
    base_url: null,
    can_write_blackboard: false,
    connector: "openai_compatible",
    created_at: "2026-12-25T10:00:00Z",
    local_runner: null,
    mcp_url: null,
    model: null,
    owner_id: "u-1",
    role: "companion",
    status: "connected",
    status_detail: null,
    supports_vision: null,
    system_prompt: null,
    updated_at: "2026-12-25T10:00:00Z",
    ...fields,
  };
}

function room(fields: Partial<MobileRoom> & { id: string; name: string }): MobileRoom {
  return { kind: "group", room_type: "human", icon_url: null, unread: 0, agentCount: 2, activeAgentCount: 2, partner: null, ...fields };
}

function message(fields: Partial<Message> & { id: string; body: string }): Message {
  return {
    auto_replies_parallel: null,
    auto_reply_member_ids: null,
    created_at: "2026-12-25T10:00:00Z",
    human_only: false,
    idempotency_key: null,
    image_description: null,
    image_recognized_member_ids: null,
    image_mime: null,
    image_path: null,
    image_audience_member_ids: null,
    mention_member_ids: [],
    release_delays_ms: null,
    room_id: "room-1",
    run_id: null,
    sender_kind: "agent",
    sender_member_id: null,
    sender_name: "Yuki",
    sender_role: "companion",
    seq: 1,
    ...fields,
  };
}

function makeShell(fields: Partial<Shell> = {}): Shell & { setMobileTab: ReturnType<typeof vi.fn> } {
  return { openSidebar: vi.fn(), openNewRoom: vi.fn(), openAgentDialog: vi.fn(), connectAgent: vi.fn(), mobileTab: "rooms", setMobileTab: vi.fn(), ...fields } as Shell & { setMobileTab: ReturnType<typeof vi.fn> };
}

function renderIn(ui: ReactElement, shell: Shell = makeShell(), seed?: (client: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed?.(client);
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <ShellContext.Provider value={shell}>{ui}</ShellContext.Provider>
      </QueryClientProvider>,
    ),
  };
}

const ROOMS = [
  room({ id: "r-1", name: "Lounge", unread: 3 }),
  room({ id: "r-2", name: "Yuki and me", kind: "direct", agentCount: 1, activeAgentCount: 1 }),
  room({ id: "r-3", name: "Night shift", room_type: "agent_only", unread: 4, agentCount: 3, activeAgentCount: 2 }),
];

describe("useChatTextSize", () => {
  it("starts at Normal with nothing saved", () => {
    const { result } = renderHook(() => useChatTextSize());
    expect(result.current.textSize).toBe("normal");
    expect(result.current.textSizeClass).toBe("text-sm leading-relaxed");
    expect(window.localStorage.getItem(CHAT_TEXT_SIZE_KEY)).toBeNull();
  });

  it("keeps the exact classes for each size", () => {
    expect(CHAT_TEXT_SIZE_CLASS).toEqual({ small: "text-[13px] leading-[1.45]", normal: "text-sm leading-relaxed", large: "text-base leading-relaxed" });
    expect(CHAT_TEXT_SIZE_KEY).toBe("agentroom:chat-text-size");
    expect(CHAT_TEXT_SIZE_EVENT).toBe("agentroom:chat-text-size-change");
  });

  it("switches between the three sizes and saves each one in this browser", () => {
    const { result } = renderHook(() => useChatTextSize());
    for (const size of ["small", "large", "normal"] as const) {
      act(() => result.current.setTextSize(size));
      expect(result.current.textSize).toBe(size);
      expect(result.current.textSizeClass).toBe(CHAT_TEXT_SIZE_CLASS[size]);
      expect(window.localStorage.getItem(CHAT_TEXT_SIZE_KEY)).toBe(size);
    }
  });

  it("restores the saved size, and falls back to Normal for anything unknown", () => {
    window.localStorage.setItem(CHAT_TEXT_SIZE_KEY, "large");
    expect(renderHook(() => useChatTextSize()).result.current.textSize).toBe("large");
    window.localStorage.setItem(CHAT_TEXT_SIZE_KEY, "huge");
    expect(renderHook(() => useChatTextSize()).result.current.textSize).toBe("normal");
  });

  it("updates every component in the same tab at once", () => {
    const first = renderHook(() => useChatTextSize());
    const second = renderHook(() => useChatTextSize());
    act(() => first.result.current.setTextSize("large"));
    expect(second.result.current.textSize).toBe("large");
  });

  it("follows a change made in another tab", () => {
    const { result } = renderHook(() => useChatTextSize());
    act(() => {
      window.localStorage.setItem(CHAT_TEXT_SIZE_KEY, "small");
      window.dispatchEvent(new StorageEvent("storage", { key: CHAT_TEXT_SIZE_KEY, newValue: "small" }));
    });
    expect(result.current.textSize).toBe("small");
  });
});

describe("MobileMessageList text size", () => {
  const messages = [message({ id: "1", body: "Hello there" })];

  it("uses Normal by default", () => {
    renderIn(<MobileMessageList messages={messages} members={[]} myMemberId={null} />);
    expect(screen.getByTestId("mobile-message-list").getAttribute("data-text-size")).toBe("normal");
    const body = screen.getByText("Hello there").closest(".md");
    expect(body?.className).toContain("text-sm");
    expect(body?.className).toContain("leading-relaxed");
  });

  it("applies the saved size to message text", () => {
    window.localStorage.setItem(CHAT_TEXT_SIZE_KEY, "large");
    renderIn(<MobileMessageList messages={messages} members={[]} myMemberId={null} />);
    expect(screen.getByTestId("mobile-message-list").getAttribute("data-text-size")).toBe("large");
    const body = screen.getByText("Hello there").closest(".md");
    expect(body?.className).toContain("text-base");
    expect(body?.className).not.toContain("text-sm");
  });

  it("changes right away when the size is switched elsewhere on the page", () => {
    renderIn(<MobileMessageList messages={messages} members={[]} myMemberId={null} />);
    const other = renderHook(() => useChatTextSize());
    act(() => other.result.current.setTextSize("small"));
    expect(screen.getByTestId("mobile-message-list").getAttribute("data-text-size")).toBe("small");
    expect(screen.getByText("Hello there").closest(".md")?.className).toContain("text-[13px]");
  });
});

describe("MobileRoomToolsSheet text size", () => {
  const base = {
    open: true,
    onOpenChange: vi.fn(),
    room: { turn_mode: "parallel", max_auto_turns: 3 },
    owner: true,
    agentOnly: false,
    music: { available: true, audible: false, status: "idle" as const, toggle: vi.fn() },
    atmosphereTheme: "Stardust",
    downloading: false,
    maxRoundsPending: false,
    onOpenAtmosphere: vi.fn(),
    onOpenSummary: vi.fn(),
    onDownload: vi.fn(),
    onRename: vi.fn(),
    onMaxRounds: vi.fn(),
    onOpenSettings: vi.fn(),
  };

  it("shows Text size right below Atmosphere & Music, with Small, Normal and Large", () => {
    render(<MobileRoomToolsSheet {...base} />);
    const section = screen.getByTestId("mobile-text-size");
    expect(within(section).getByText("Text size")).toBeTruthy();
    expect(screen.getByTestId("mobile-atmosphere-music").nextElementSibling).toBe(section);
    const group = within(section).getByRole("radiogroup", { name: "Chat text size" });
    expect(within(group).getAllByRole("radio").map((r) => r.textContent)).toEqual(["Small", "Normal", "Large"]);
    expect(within(group).getByRole("radio", { name: "Normal" }).getAttribute("aria-checked")).toBe("true");
    for (const radio of within(group).getAllByRole("radio")) expect(radio.className).toContain("h-11");
  });

  it("saves the tapped size and highlights it", () => {
    render(<MobileRoomToolsSheet {...base} />);
    const large = screen.getByRole("radio", { name: "Large" });
    fireEvent.click(large);
    expect(window.localStorage.getItem(CHAT_TEXT_SIZE_KEY)).toBe("large");
    expect(large.getAttribute("aria-checked")).toBe("true");
    for (const cls of ["border-primary/60", "bg-primary/15", "text-primary"]) expect(large.className).toContain(cls);
    expect(screen.getByRole("radio", { name: "Normal" }).getAttribute("aria-checked")).toBe("false");
  });

  it("changes the open conversation without a reload", () => {
    renderIn(
      <>
        <MobileMessageList messages={[message({ id: "1", body: "Hello there" })]} members={[]} myMemberId={null} />
        <MobileRoomToolsSheet {...base} />
      </>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Small" }));
    expect(screen.getByTestId("mobile-message-list").getAttribute("data-text-size")).toBe("small");
  });
});

describe("MobileBottomNav", () => {
  const seed = (rooms: MobileRoom[]) => (client: QueryClient) => client.setQueryData(["rooms"], rooms);

  it("shows exactly the Rooms, Agents and You tabs, on phones only", () => {
    renderIn(<MobileBottomNav />, makeShell(), seed([]));
    const nav = screen.getByTestId("mobile-bottom-nav");
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["Rooms", "Agents", "You"]);
    for (const cls of ["md:hidden", "fixed", "inset-x-0", "bottom-0", "z-30", "bg-background/90", "backdrop-blur-md", "pb-[env(safe-area-inset-bottom)]"]) expect(nav.className).toContain(cls);
    for (const button of within(nav).getAllByRole("button")) expect(button.className).toContain("min-h-14");
    expect(screen.queryByTestId("mobile-nav-unread")).toBeNull();
  });

  it("adds up unread messages across all rooms on the Rooms tab", () => {
    renderIn(<MobileBottomNav />, makeShell(), seed(ROOMS));
    const badge = screen.getByTestId("mobile-nav-unread");
    expect(badge.textContent).toBe("7");
    expect(screen.getByRole("button", { name: /Rooms/ }).contains(badge)).toBe(true);
  });

  it("caps the unread badge at 99+", () => {
    renderIn(<MobileBottomNav />, makeShell(), seed([room({ id: "r-1", name: "Busy", unread: 150 })]));
    expect(screen.getByTestId("mobile-nav-unread").textContent).toBe("99+");
  });

  it("marks the current tab and switches without leaving Home", () => {
    const shell = makeShell({ mobileTab: "agents" });
    renderIn(<MobileBottomNav />, shell, seed([]));
    expect(screen.getByRole("button", { name: "Agents" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Rooms" }).getAttribute("aria-current")).toBeNull();
    for (const [name, tab] of [["You", "you"], ["Rooms", "rooms"], ["Agents", "agents"]] as [string, MobileTab][]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(shell.setMobileTab).toHaveBeenLastCalledWith(tab);
    }
    expect(navigate).not.toHaveBeenCalled();
  });

  it("goes back to Home when a tab is tapped on Help", () => {
    location.pathname = "/app/help";
    const shell = makeShell();
    renderIn(<MobileBottomNav />, shell, seed([]));
    expect(screen.getByRole("button", { name: "You" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    expect(shell.setMobileTab).toHaveBeenCalledWith("agents");
    expect(navigate).toHaveBeenCalledWith({ to: "/app" });
  });
});

describe("MobileRoomsTab", () => {
  it("splits rooms into Human and Agent-only sections with their counts", () => {
    renderIn(<MobileRoomsTab rooms={ROOMS} />);
    expect(screen.getByTestId("mobile-rooms-tab").className).toContain("md:hidden");
    expect(screen.getByTestId("mobile-rooms-tab").className).toContain("pb-24");
    const human = screen.getByRole("region", { name: "Human rooms" });
    const agentOnly = screen.getByRole("region", { name: "Agent-only rooms" });
    expect(within(human).getAllByTestId("mobile-room-row").map((r) => r.getAttribute("href"))).toEqual(["/app/r-1", "/app/r-2"]);
    expect(within(agentOnly).getAllByTestId("mobile-room-row").map((r) => r.getAttribute("href"))).toEqual(["/app/r-3"]);
    expect(within(human).getByTestId("mobile-section-count").textContent).toBe("2");
    expect(within(agentOnly).getByTestId("mobile-section-count").textContent).toBe("1");
  });

  it("gives each room a 56px row with its agents, kind and unread count", () => {
    renderIn(<MobileRoomsTab rooms={ROOMS} />);
    const [lounge, direct, night] = screen.getAllByTestId("mobile-room-row");
    expect(lounge?.className).toContain("min-h-14");
    expect(lounge?.textContent).toContain("Lounge");
    expect(lounge?.textContent).toContain("2 agents · Group");
    expect(within(lounge as HTMLElement).getByLabelText("3 unread").className).toContain("bg-primary");
    expect(direct?.textContent).toContain("1 agent · 1:1");
    expect(within(direct as HTMLElement).queryByLabelText(/unread/)).toBeNull();
    expect(night?.textContent).toContain("2 of 3 agents on · Agent-only");
  });

  it("folds a section away, remembers it, and shows unread on the folded header only", () => {
    const first = renderIn(<MobileRoomsTab rooms={ROOMS} />);
    const header = screen.getByRole("button", { name: /Human/ });
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByTestId("mobile-section-unread")).toBeNull();
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(window.localStorage.getItem(ROOMS_HUMAN_COLLAPSED_KEY)).toBe("true");
    expect(window.localStorage.getItem(ROOMS_AGENT_ONLY_COLLAPSED_KEY)).toBeNull();
    expect(screen.getByText("Lounge").closest("ul")?.hidden).toBe(true);
    expect(within(header).getByTestId("mobile-section-unread").textContent).toBe("3");
    expect(screen.getByRole("button", { name: /Agent-only/ }).getAttribute("aria-expanded")).toBe("true");
    first.unmount();

    renderIn(<MobileRoomsTab rooms={ROOMS} />);
    expect(screen.getByRole("button", { name: /Human/ }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /Human/ }));
    expect(window.localStorage.getItem(ROOMS_HUMAN_COLLAPSED_KEY)).toBe("false");
    expect(screen.queryByTestId("mobile-section-unread")).toBeNull();
  });

  it("uses the two agreed storage keys and remembers Agent-only separately", () => {
    expect(ROOMS_HUMAN_COLLAPSED_KEY).toBe("agentroom:mobile:rooms-human-collapsed");
    expect(ROOMS_AGENT_ONLY_COLLAPSED_KEY).toBe("agentroom:mobile:rooms-agent-only-collapsed");
    renderIn(<MobileRoomsTab rooms={ROOMS} />);
    const header = screen.getByRole("button", { name: /Agent-only/ });
    fireEvent.click(header);
    expect(window.localStorage.getItem(ROOMS_AGENT_ONLY_COLLAPSED_KEY)).toBe("true");
    expect(within(header).getByTestId("mobile-section-unread").textContent).toBe("4");
  });

  it("leaves out a section that has no rooms", () => {
    renderIn(<MobileRoomsTab rooms={ROOMS.slice(0, 2)} />);
    expect(screen.getByRole("region", { name: "Human rooms" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Agent-only rooms" })).toBeNull();
  });

  it("opens the New Room dialog from the top bar and from the empty state", () => {
    const shell = makeShell();
    renderIn(<MobileRoomsTab rooms={[]} />, shell);
    expect(screen.getByText("No rooms yet")).toBeTruthy();
    expect(screen.queryByRole("region")).toBeNull();
    const buttons = screen.getAllByRole("button", { name: "New Room" });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button.className).toContain("bg-primary");
      fireEvent.click(button);
    }
    expect(shell.openNewRoom).toHaveBeenCalledTimes(2);
  });
});

describe("MobileAgentsTab", () => {
  const AGENTS = [
    agent({ id: "a-1", name: "Grok", role: "advisor" }),
    agent({ id: "a-2", name: "Yuki", connector: "mcp_remote", status: "needs_auth" }),
    agent({ id: "a-3", name: "Ani", connector: "mcp_remote" }),
    agent({ id: "a-4", name: "Muse", connector: "external" }),
    agent({ id: "a-5", name: "Llama", connector: "local_browser", local_runner: "ollama" }),
  ];

  it("groups agents by how they connect, in the wizard's order", () => {
    expect(groupAgents([...AGENTS].reverse()).map((g) => [g.label, g.key, g.agents.length])).toEqual([
      ["API", "api", 1],
      ["MCP Server", "mcp-server", 2],
      ["Incoming agent", "incoming-agent", 1],
      ["Local LLM", "local-llm", 1],
    ]);
    expect(agentGroupKey("MCP Server")).toBe("mcp-server");
  });

  it("shows each group with its count and each agent with role and status", () => {
    renderIn(<MobileAgentsTab agents={AGENTS} />);
    expect(screen.getByTestId("mobile-agents-tab").className).toContain("md:hidden");
    expect(screen.getByTestId("mobile-agents-tab").className).toContain("pb-24");
    const mcp = screen.getByRole("region", { name: "MCP Server" });
    expect(within(mcp).getByTestId("mobile-group-count").textContent).toBe("2");
    const rows = within(mcp).getAllByTestId("mobile-agent-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Yuki");
    expect(rows[0]?.textContent).toContain("Companion");
    expect(rows[0]?.textContent).toContain("Needs Auth");
    expect(rows[1]?.textContent).toContain("Connected");
  });

  it("folds one group away and remembers it under that group's key", () => {
    const first = renderIn(<MobileAgentsTab agents={AGENTS} />);
    const header = within(screen.getByRole("region", { name: "MCP Server" })).getByRole("button", { name: /MCP Server/ });
    expect(header.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(window.localStorage.getItem(`${AGENTS_GROUP_COLLAPSED_PREFIX}mcp-server`)).toBe("true");
    expect(window.localStorage.getItem("agentroom:mobile:agents-group-collapsed:mcp-server")).toBe("true");
    expect(window.localStorage.getItem(`${AGENTS_GROUP_COLLAPSED_PREFIX}api`)).toBeNull();
    expect(screen.getByText("Yuki").closest("ul")?.hidden).toBe(true);
    expect(screen.getByText("Grok").closest("ul")?.hidden).toBe(false);
    first.unmount();

    renderIn(<MobileAgentsTab agents={AGENTS} />);
    expect(within(screen.getByRole("region", { name: "MCP Server" })).getByRole("button", { name: /MCP Server/ }).getAttribute("aria-expanded")).toBe("false");
    expect(within(screen.getByRole("region", { name: "API" })).getByRole("button", { name: /API/ }).getAttribute("aria-expanded")).toBe("true");
  });

  it("opens the agent for editing when its row is tapped", () => {
    const shell = makeShell();
    renderIn(<MobileAgentsTab agents={AGENTS} />, shell);
    fireEvent.click(screen.getByRole("button", { name: "Edit Grok" }));
    expect(shell.openAgentDialog).toHaveBeenCalledWith({ agent: AGENTS[0] });
  });

  it("offers Connect now only for an MCP Server agent that is not connected, without opening the editor", () => {
    const shell = makeShell();
    renderIn(<MobileAgentsTab agents={AGENTS} />, shell);
    const connect = screen.getAllByRole("button", { name: "Connect now" });
    expect(connect).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Edit Yuki" }).contains(connect[0] ?? null)).toBe(false);
    fireEvent.click(connect[0] as HTMLElement);
    expect(shell.connectAgent).toHaveBeenCalledWith("a-2");
    expect(shell.openAgentDialog).not.toHaveBeenCalled();
  });

  it("opens the Add agent wizard from the top bar and from the empty state", () => {
    const shell = makeShell();
    renderIn(<MobileAgentsTab agents={[]} />, shell);
    expect(screen.getByText("No agents yet")).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: "New Agent" });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) fireEvent.click(button);
    expect(shell.openAgentDialog).toHaveBeenCalledTimes(2);
    expect(shell.openAgentDialog).toHaveBeenCalledWith();
  });
});

describe("MobileYouTab", () => {
  const profile = { displayName: "Gindry", email: "gindry@example.com", avatarUrl: null };
  const props = () => ({
    profile,
    music: { available: true, audible: false, status: "idle" as const, toggle: vi.fn() },
    atmosphereTheme: "Stardust",
    onOpenAtmosphere: vi.fn(),
  });

  it("shows the profile and opens the profile editor", () => {
    renderIn(<MobileYouTab {...props()} />);
    expect(screen.getByTestId("mobile-you-tab").className).toContain("md:hidden");
    expect(screen.getByTestId("mobile-you-tab").className).toContain("pb-24");
    const card = screen.getByRole("region", { name: "Profile" });
    expect(within(card).getByText("Gindry")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Your profile" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Edit profile" }));
    expect(screen.getByRole("dialog", { name: "Your profile" })).toBeTruthy();
  });

  it("changes the chat text size", () => {
    renderIn(<MobileYouTab {...props()} />);
    const group = within(screen.getByRole("region", { name: "Reading & Appearance" })).getByRole("radiogroup", { name: "Chat text size" });
    expect(within(group).getAllByRole("radio").map((r) => r.textContent)).toEqual(["Small", "Normal", "Large"]);
    fireEvent.click(within(group).getByRole("radio", { name: "Small" }));
    expect(window.localStorage.getItem(CHAT_TEXT_SIZE_KEY)).toBe("small");
    expect(within(group).getByRole("radio", { name: "Small" }).getAttribute("aria-checked")).toBe("true");
  });

  it("switches Home music on and off, with the iPhone hint only while it plays", () => {
    const off = props();
    const first = renderIn(<MobileYouTab {...off} />);
    expect(screen.getByText("Music OFF")).toBeTruthy();
    expect(screen.queryByText("On iPhone, adjust volume with the side buttons")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Music" }));
    expect(off.music.toggle).toHaveBeenCalledTimes(1);
    first.unmount();

    const on = props();
    renderIn(<MobileYouTab {...on} music={{ ...on.music, audible: true }} />);
    expect(screen.getByText("Music ON")).toBeTruthy();
    expect(screen.getByText("On iPhone, adjust volume with the side buttons")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Music" }).getAttribute("aria-checked")).toBe("true");
  });

  it("says Classic has no music instead of showing a switch", () => {
    const classic = props();
    renderIn(<MobileYouTab {...classic} atmosphereTheme="Classic" music={{ ...classic.music, available: false }} />);
    expect(screen.getByText("Classic theme has no music")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("shows the saved theme and opens the Atmosphere picker", () => {
    const p = props();
    renderIn(<MobileYouTab {...p} />);
    const button = screen.getByRole("button", { name: /Atmosphere/ });
    expect(button.textContent).toContain("Stardust");
    fireEvent.click(button);
    expect(p.onOpenAtmosphere).toHaveBeenCalledTimes(1);
  });

  it("links to Help", () => {
    renderIn(<MobileYouTab {...props()} />);
    expect(screen.getByRole("link", { name: "Help" }).getAttribute("href")).toBe("/app/help");
  });

  it("shows Log out and omits the fake email in local-first mode", () => {
    renderIn(<MobileYouTab {...props()} />, makeShell());
    expect(screen.getByRole("button", { name: "Log out" })).toBeTruthy();
    expect(screen.queryByText("gin@example.com")).toBeNull();
  });
});

describe("phone navigation leaves tablet and desktop as they were", () => {
  const read = (path: string) => readFileSync(path, "utf8");

  it("keeps the sidebar untouched and unaware of the phone tabs", () => {
    const sidebar = read("src/components/agentroom/Sidebar.tsx");
    expect(sidebar).toContain("export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {");
    for (const kept of ["agentroom:sidebar:rooms-collapsed", "agentroom:sidebar:agents-collapsed", "Join via invite link", 'aria-label="Edit your profile"', '<Link to="/app/help"']) expect(sidebar).toContain(kept);
    for (const added of ["mobileTab", "MobileBottomNav", "useChatTextSize", "md:hidden"]) expect(sidebar).not.toContain(added);
  });

  it("keeps the desktop sidebar column and shows the bottom bar outside rooms only", () => {
    const layout = read("src/routes/_authenticated/app.tsx");
    expect(layout).toContain('<aside className="hidden w-72 shrink-0 border-r md:flex">\n          <Sidebar />\n        </aside>');
    expect(layout).toContain('useMatch({ from: "/_authenticated/app/$roomId", shouldThrow: false })');
    expect(layout).toContain("{!inRoom && <MobileBottomNav />}");
    expect(layout).toContain('useState<MobileTab>("rooms")');
  });

  it("keeps the Home page for 768px and wider, and shows the tabs below that", () => {
    const home = read("src/routes/_authenticated/app.index.tsx");
    expect(home).toContain('<div className="hidden min-h-0 min-w-0 flex-1 flex-col overflow-y-auto md:flex">\n      <div className="mx-auto w-full max-w-4xl space-y-8 px-5 py-8">');
    expect(home).toMatch(/<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto md:hidden">\s*\{mobileTab === "agents" \? \(\s*<MobileAgentsTab\b/);
    for (const kept of ["Welcome, {profile.displayName}", "Recent Rooms", 'data-testid="home-room"', 'data-testid="home-agent"', '<AddCard title="New Room"', '<AddCard title="Add Agent"', "<MusicToggle music={music}", 'surface="home"']) expect(home).toContain(kept);
    expect(home.match(/<RoomAtmosphere\b/g)).toHaveLength(1);
    expect(home.match(/<AtmosphereDialog\b/g)).toHaveLength(1);
    expect(home).not.toContain("openSidebar");
  });

  it("gives Help a Back button on phones that returns to the You tab, and room for the bottom bar", () => {
    const help = read("src/routes/_authenticated/app.help.tsx");
    expect(help).toContain('<header className="flex h-14 shrink-0 items-center gap-2 border-b px-3">');
    expect(help).toMatch(/className="md:hidden"\s*aria-label="Back"/);
    expect(help).toContain('shell.setMobileTab?.("you");');
    expect(help).toContain('void navigate({ to: "/app" });');
    expect(help).toContain("px-4 pt-6 pb-24 md:pb-6");
    expect(help).not.toContain("openSidebar");
  });

  it("marks every new phone component as phone-only and keeps em-dashes out of them", () => {
    const dir = "src/components/agentroom/mobile/";
    for (const name of ["MobileBottomNav", "MobileRoomsTab", "MobileAgentsTab", "MobileYouTab"]) {
      const source = read(`${dir}${name}.tsx`);
      expect(source, name).toContain("md:hidden");
      expect(source, name).not.toContain("\u2014");
    }
    for (const file of [`${dir}MobileTextSize.tsx`, `${dir}MobileRoomToolsSheet.tsx`, "src/hooks/use-chat-text-size.ts"]) expect(read(file), file).not.toContain("\u2014");
  });
});
