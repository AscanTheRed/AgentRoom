// Phase 1 mobile chat: the phone-only room components, and the guard that keeps tablet and desktop untouched.
import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileAgentOnlyBar, STOP_VS_PAUSE } from "@/components/agentroom/mobile/MobileAgentOnlyBar";
import { MobileComposer } from "@/components/agentroom/mobile/MobileComposer";
import { connectionLabel, continuesGroup, MobileMessageList } from "@/components/agentroom/mobile/MobileMessageList";
import { MobileRoomHeader, mobileModeLabel } from "@/components/agentroom/mobile/MobileRoomHeader";
import { MobileRoomToolsSheet } from "@/components/agentroom/mobile/MobileRoomToolsSheet";
import type { Tables } from "@/integrations/supabase/types";
import { OWNER_ONLY_HINT } from "@/lib/permissions";
import { MAX_ROUNDS_HINT } from "@/lib/turns";

const { startRoundNow, stopRound, updateRoomSchedule } = vi.hoisted(() => ({
  startRoundNow: vi.fn(async () => ({})),
  stopRound: vi.fn(async () => ({})),
  updateRoomSchedule: vi.fn(async () => ({})),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children?: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/rooms.functions", () => ({ startRoundNow, stopRound, updateRoomSchedule, enterRoom: vi.fn(), removeMember: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Member = Tables<"room_members">;
type Message = Tables<"messages">;
type Room = Tables<"rooms">;

function member(fields: Partial<Member> & { id: string; display_name: string }): Member {
  return {
    accent_color: null,
    appearance: null,
    added_by: null,
    agent_id: null,
    avatar_url: null,
    blackboard_push_delivered_at: null,
    participants_delivered_signature: null,
    created_at: "2026-12-25T10:00:00Z",
    enabled: true,
    in_room: true,
    kind: "agent",
    last_read_at: "2026-12-25T10:00:00Z",
    role: "companion",
    room_id: "room-1",
    sort_order: null,
    user_id: null,
    ...fields,
  };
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

const ME = member({ id: "m-me", display_name: "Gindry", kind: "user", role: null, user_id: "u-1" });
const YUKI = member({ id: "m-yuki", display_name: "Yuki", agent_id: "a-yuki", accent_color: "#ff66aa" });
const GROK = member({ id: "m-grok", display_name: "Grok", agent_id: "a-grok", role: "advisor" });
const MUSE = member({ id: "m-muse", display_name: "Muse", kind: "external", role: "specialist", enabled: false });
const OFF = member({ id: "m-off", display_name: "Sleeper", enabled: false });

function withQuery(ui: ReactElement, seed?: (client: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed?.(client);
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("MobileRoomHeader", () => {
  const base = {
    room: { name: "Story lab", turn_mode: "auto" },
    owner: true,
    agentOnly: false,
    noteCount: 3,
    nameDraft: null,
    renamePending: false,
    modePending: false,
    onNameDraftChange: vi.fn(),
    onSubmitRename: vi.fn(),
    onTurnMode: vi.fn(),
    onOpenBlackboard: vi.fn(),
    onOpenTools: vi.fn(),
  };

  it("shows exactly four controls: back, title with the mode, Blackboard with its count, tools", () => {
    render(<MobileRoomHeader {...base} />);
    const header = screen.getByTestId("mobile-room-header");
    expect(header.className).toContain("md:hidden");
    expect(header.className).toContain("pt-[env(safe-area-inset-top)]");
    expect(header.className).toContain("bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-md");
    // The fixed 56px height lives on the inner row, below the safe-area padding (a fixed h-14 on the padded header would crush it).
    expect(header.className.split(/\s+/)).not.toContain("h-14");
    expect(header.querySelector(":scope > div")?.className).toContain("h-14");
    expect(within(header).getAllByRole("link")).toHaveLength(1);
    expect(within(header).getAllByRole("button")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Back to rooms" })).toHaveAttribute("href", "/app");
    expect(screen.getByText("Story lab")).toBeInTheDocument();
    expect(screen.getByTestId("mobile-mode-pill")).toHaveTextContent("✨ Natural");
    expect(screen.getByTestId("mobile-note-count")).toHaveTextContent("3");
    fireEvent.click(screen.getByRole("button", { name: "Open Blackboard" }));
    expect(base.onOpenBlackboard).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Room tools" }));
    expect(base.onOpenTools).toHaveBeenCalledTimes(1);
  });

  it("hides the note badge when the Blackboard is empty", () => {
    render(<MobileRoomHeader {...base} noteCount={0} />);
    expect(screen.queryByTestId("mobile-note-count")).not.toBeInTheDocument();
  });

  it("names every mode, and Agent-only where no person writes", () => {
    expect(mobileModeLabel("mentioned", false)).toBe("Mentioned only");
    expect(mobileModeLabel("parallel", false)).toBe("Parallel");
    expect(mobileModeLabel("sequential", false)).toBe("Sequential");
    expect(mobileModeLabel("auto", false)).toBe("✨ Natural");
    expect(mobileModeLabel("mentioned", true)).toBe("Agent-only");
  });

  it("lets the owner switch the turn mode from the bottom sheet", () => {
    render(<MobileRoomHeader {...base} />);
    fireEvent.click(screen.getByRole("button", { name: /Story lab/ }));
    const modes = screen.getAllByRole("radio");
    expect(modes.map((m) => m.textContent?.replace(/\..*$/, ""))).toHaveLength(4);
    expect(screen.getByRole("radio", { name: /✨ Natural/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: /Sequential/ }));
    expect(base.onTurnMode).toHaveBeenCalledWith("sequential");
    expect(screen.queryByText(OWNER_ONLY_HINT)).not.toBeInTheDocument();
  });

  it("shows the mode read-only to everyone but the owner", () => {
    render(<MobileRoomHeader {...base} owner={false} />);
    fireEvent.click(screen.getByRole("button", { name: /Story lab/ }));
    for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /Parallel/ }));
    expect(base.onTurnMode).not.toHaveBeenCalled();
    expect(screen.getByText(OWNER_ONLY_HINT)).toBeInTheDocument();
  });

  it("opens an information sheet, with nothing to switch, in an agent-only room", () => {
    render(<MobileRoomHeader {...base} agentOnly room={{ name: "Night shift", turn_mode: "mentioned" }} />);
    expect(screen.getByTestId("mobile-mode-pill")).toHaveTextContent("Agent-only");
    fireEvent.click(screen.getByRole("button", { name: /Night shift/ }));
    expect(screen.getByRole("dialog", { name: "Agent-only room" })).toBeInTheDocument();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  it("renames inline when the owner started it from Room tools", () => {
    render(<MobileRoomHeader {...base} nameDraft="Story lab 2" />);
    const input = screen.getByRole("textbox", { name: "Room name" });
    expect(input).toHaveValue("Story lab 2");
    fireEvent.change(input, { target: { value: "Plot room" } });
    expect(base.onNameDraftChange).toHaveBeenCalledWith("Plot room");
    fireEvent.click(screen.getByRole("button", { name: "Save room name" }));
    expect(base.onSubmitRename).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel rename" }));
    expect(base.onNameDraftChange).toHaveBeenCalledWith(null);
  });

  it("never shows the rename field to someone who is not the owner", () => {
    render(<MobileRoomHeader {...base} owner={false} nameDraft="x" />);
    expect(screen.queryByRole("textbox", { name: "Room name" })).not.toBeInTheDocument();
  });
});

describe("MobileRoomToolsSheet", () => {
  const music = { available: true, audible: false, status: "idle" as const, toggle: vi.fn() };
  const base = {
    open: true,
    onOpenChange: vi.fn(),
    room: { turn_mode: "sequential", max_auto_turns: 3 },
    owner: true,
    agentOnly: false,
    music,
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

  it("puts Atmosphere & Music first, with a music switch and the current theme", () => {
    render(<MobileRoomToolsSheet {...base} />);
    const dialog = screen.getByRole("dialog", { name: "Room tools" });
    const section = screen.getByTestId("mobile-atmosphere-music");
    // Nothing tappable comes before it, apart from the sheet's own close button at the very end of the markup.
    const firstControl = within(dialog).getAllByRole("switch")[0];
    expect(section.contains(firstControl ?? null)).toBe(true);
    expect(dialog.querySelector("section")).toBe(section);
    expect(section.compareDocumentPosition(screen.getByRole("button", { name: /Summary/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(section).getByText("Music OFF")).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("switch", { name: "Music" }));
    expect(music.toggle).toHaveBeenCalledTimes(1);
    fireEvent.click(within(section).getByRole("button", { name: /Atmosphere/ }));
    expect(within(section).getByText("Stardust")).toBeInTheDocument();
    expect(base.onOpenAtmosphere).toHaveBeenCalledTimes(1);
    expect(base.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says music is on and how to set the volume on an iPhone", () => {
    render(<MobileRoomToolsSheet {...base} music={{ ...music, audible: true, status: "playing" }} />);
    expect(screen.getByText("Music ON")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Music" })).toBeChecked();
    expect(screen.getByText("On iPhone, adjust volume with the side buttons")).toBeInTheDocument();
  });

  it("explains that Classic has no music instead of offering a switch", () => {
    render(<MobileRoomToolsSheet {...base} music={{ ...music, available: false }} atmosphereTheme="Classic" />);
    expect(screen.getByText("Classic theme has no music")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("wires Summary, Download, Rename and Room settings", () => {
    render(<MobileRoomToolsSheet {...base} />);
    fireEvent.click(screen.getByRole("button", { name: /Summary/ }));
    expect(base.onOpenSummary).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Download transcript/ }));
    expect(base.onDownload).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Rename room/ }));
    expect(base.onRename).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Room settings/ }));
    expect(base.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("shows a loading state while the transcript is prepared", () => {
    render(<MobileRoomToolsSheet {...base} downloading />);
    const button = screen.getByRole("button", { name: /Preparing transcript/ });
    expect(button).toBeDisabled();
  });

  it("offers Rename to the owner only", () => {
    render(<MobileRoomToolsSheet {...base} owner={false} />);
    expect(screen.queryByRole("button", { name: /Rename room/ })).not.toBeInTheDocument();
  });

  it("lets the owner set Max rounds 1 to 5 in a Sequential room", () => {
    render(<MobileRoomToolsSheet {...base} />);
    const group = screen.getByRole("radiogroup", { name: "Max rounds" });
    expect(within(group).getAllByRole("radio")).toHaveLength(5);
    expect(screen.getByText(MAX_ROUNDS_HINT)).toBeInTheDocument();
    expect(within(group).getByRole("radio", { name: "Max 3 rounds" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(group).getByRole("radio", { name: "Max 5 rounds" }));
    expect(base.onMaxRounds).toHaveBeenCalledWith(5);
    fireEvent.click(within(group).getByRole("radio", { name: "Max 3 rounds" }));
    expect(base.onMaxRounds).toHaveBeenCalledTimes(1);
  });

  it("shows Max rounds read-only to everyone but the owner", () => {
    render(<MobileRoomToolsSheet {...base} owner={false} />);
    for (const radio of within(screen.getByRole("radiogroup", { name: "Max rounds" })).getAllByRole("radio")) expect(radio).toBeDisabled();
    expect(screen.getByText(OWNER_ONLY_HINT)).toBeInTheDocument();
  });

  it("leaves Max rounds out of other turn modes and of agent-only rooms", () => {
    const view = render(<MobileRoomToolsSheet {...base} room={{ turn_mode: "auto", max_auto_turns: 3 }} />);
    expect(screen.queryByTestId("mobile-max-rounds")).not.toBeInTheDocument();
    view.rerender(<MobileRoomToolsSheet {...base} agentOnly />);
    expect(screen.queryByTestId("mobile-max-rounds")).not.toBeInTheDocument();
  });
});

describe("MobileMessageList", () => {
  const members = [ME, YUKI, GROK, MUSE];
  const agents = [
    { id: "a-yuki", connector: "mcp_remote", local_runner: null },
    { id: "a-grok", connector: "openai_compatible", local_runner: null },
  ];
  const messages = [
    message({ id: "1", body: "Hello there", sender_member_id: "m-yuki", created_at: "2026-12-25T10:00:00Z" }),
    message({ id: "2", body: "Second thought", sender_member_id: "m-yuki", created_at: "2026-12-25T10:02:00Z" }),
    message({ id: "3", body: "Much later", sender_member_id: "m-yuki", created_at: "2026-12-25T10:20:00Z" }),
    message({ id: "4", body: "Hi all", sender_member_id: "m-me", sender_kind: "user", sender_name: "Gindry", sender_role: null, created_at: "2026-12-25T10:21:00Z" }),
    message({ id: "5", body: "Turn mode set to Parallel", sender_kind: "system", sender_name: "AgentRoom", sender_role: null, human_only: true, created_at: "2026-12-25T10:22:00Z" }),
    message({ id: "6", body: "From outside", sender_member_id: "m-muse", sender_kind: "external", sender_name: "Muse", sender_role: "specialist", created_at: "2026-12-25T10:23:00Z" }),
    message({ id: "7", body: "Only for people", sender_member_id: "m-grok", sender_name: "Grok", sender_role: "advisor", human_only: true, created_at: "2026-12-25T10:24:00Z" }),
  ];
  const view = () => withQuery(<MobileMessageList messages={messages} members={members} myMemberId="m-me" agents={agents} illustrated />);
  const row = (text: string) => screen.getByText(text).closest('[data-testid="mobile-message"]') as HTMLElement;

  it("groups a sender's messages within five minutes, and starts a new group after that", () => {
    const a = { sender_kind: "agent", sender_member_id: "m-yuki", sender_name: "Yuki", created_at: "2026-12-25T10:00:00Z" };
    expect(continuesGroup(undefined, a)).toBe(false);
    expect(continuesGroup(a, { ...a, created_at: "2026-12-25T10:05:00Z" })).toBe(true);
    expect(continuesGroup(a, { ...a, created_at: "2026-12-25T10:05:01Z" })).toBe(false);
    expect(continuesGroup(a, { ...a, sender_member_id: "m-grok" })).toBe(false);
    expect(continuesGroup(a, { ...a, sender_kind: "external" })).toBe(false);
    expect(continuesGroup({ ...a, sender_kind: "system" }, { ...a, sender_kind: "system" })).toBe(false);

    view();
    expect(row("Hello there")).toHaveAttribute("data-grouped", "false");
    expect(row("Second thought")).toHaveAttribute("data-grouped", "true");
    expect(row("Much later")).toHaveAttribute("data-grouped", "false");
    // Tight gap inside a group, a wider one between groups; avatar and name only on the first message.
    expect(row("Second thought").className).toContain("mt-1");
    expect(row("Much later").className).toContain("mt-3");
    expect(within(row("Hello there")).getByRole("button", { name: "About Yuki" })).toBeInTheDocument();
    expect(within(row("Second thought")).queryByRole("button", { name: "About Yuki" })).not.toBeInTheDocument();
    expect(within(row("Second thought")).queryByTestId("mobile-sender-name")).not.toBeInTheDocument();
  });

  it("puts the agent's name inside the bubble in its accent colour, at most 82% wide", () => {
    view();
    const name = within(row("Hello there")).getByTestId("mobile-sender-name");
    expect(name).toHaveTextContent("Yuki");
    expect(name.style.color).toBe("rgb(255, 102, 170)");
    const bubble = name.closest(".rounded-2xl") as HTMLElement;
    expect(bubble.className).toContain("max-w-[82%]");
    expect(bubble).toContainElement(screen.getByText("Hello there"));
    // No role badge in the bubble: it lives in Agent details.
    expect(within(row("Hello there")).queryByText("Companion")).not.toBeInTheDocument();
    // Without a chosen colour the name keeps the role colour.
    expect(within(row("Only for people")).getByTestId("mobile-sender-name").className).toContain("text-advisor");
  });

  it("aligns own messages to the right without an avatar or a name", () => {
    view();
    const own = row("Hi all");
    expect(own).toHaveAttribute("data-own", "true");
    expect(own.className).toContain("justify-end");
    expect(within(own).queryByTestId("mobile-sender-name")).not.toBeInTheDocument();
    expect(own.querySelector('[aria-hidden="true"].rounded-full')).toBeNull();
    expect(row("Hello there")).toHaveAttribute("data-own", "false");
  });

  it("opens Agent details from the avatar or the name, with role, connection and status", () => {
    view();
    fireEvent.click(within(row("Hello there")).getByRole("button", { name: "About Yuki" }));
    let details = screen.getByTestId("mobile-agent-details");
    expect(screen.getByRole("dialog", { name: "Yuki" })).toBeInTheDocument();
    expect(within(details).getByText("Companion")).toBeInTheDocument();
    expect(within(details).getByText("MCP Server")).toBeInTheDocument();
    expect(within(details).getByText("Enabled")).toBeInTheDocument();
    cleanup();

    view();
    fireEvent.click(within(row("From outside")).getByTestId("mobile-sender-name"));
    details = screen.getByTestId("mobile-agent-details");
    expect(within(details).getByText("Specialist")).toBeInTheDocument();
    expect(within(details).getByText("Incoming agent")).toBeInTheDocument();
    expect(within(details).getByText("Paused")).toBeInTheDocument();
  });

  it("names the connection from the viewer's agents, else by the kind of member", () => {
    expect(connectionLabel(GROK, agents, "agent")).toBe("API agent");
    expect(connectionLabel(YUKI, agents, "agent")).toBe("MCP Server");
    expect(connectionLabel(GROK, [{ id: "a-grok", connector: "local_browser", local_runner: "ollama" }], "agent")).toBe("Local LLM");
    expect(connectionLabel(GROK, [{ id: "a-grok", connector: "openai_compatible", local_runner: "lmstudio" }], "agent")).toBe("Local LLM");
    expect(connectionLabel(GROK, [{ id: "a-grok", connector: "external", local_runner: null }], "agent")).toBe("Incoming agent");
    expect(connectionLabel(MUSE, agents, "external")).toBe("Incoming agent");
    expect(connectionLabel(GROK, [], "agent")).toBe("AI agent");
    expect(connectionLabel(null, agents, "external")).toBe("Incoming agent");
  });

  it("keeps system notices, the Incoming agent mark and the Human only badge", () => {
    view();
    const notice = screen.getByText("Turn mode set to Parallel");
    expect(notice).toHaveAttribute("role", "status");
    expect(notice.className).toContain("mx-auto");
    expect(notice.className).toContain("rounded-full");
    // A notice is not marked Human only; an ordinary human-only message is.
    expect(within(notice).queryByText("Human only")).not.toBeInTheDocument();
    expect(within(row("From outside")).getByLabelText("Incoming agent")).toBeInTheDocument();
    expect(within(row("Hello there")).queryByLabelText("Incoming agent")).not.toBeInTheDocument();
    expect(within(row("Only for people")).getByText("Human only")).toBeInTheDocument();
    expect(screen.getAllByText("Human only")).toHaveLength(1);
  });

  it("offers Jump to latest only after scrolling more than 120px away from the newest message", () => {
    view();
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
    const scroller = screen.getByTestId("mobile-message-list").firstElementChild as HTMLElement;
    Object.defineProperties(scroller, { scrollHeight: { value: 2000, configurable: true }, clientHeight: { value: 600, configurable: true } });
    scroller.scrollTop = 1300;
    fireEvent.scroll(scroller);
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
    scroller.scrollTop = 1000;
    fireEvent.scroll(scroller);
    fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
    expect(scroller.scrollTop).toBe(2000);
  });

  it("shows the empty hint, or the one given for rooms where no person writes", () => {
    const v = withQuery(<MobileMessageList messages={[]} members={members} myMemberId="m-me" />);
    expect(screen.getByText("No messages yet. Say hello to start the conversation.")).toBeInTheDocument();
    v.unmount();
    withQuery(<MobileMessageList messages={[]} members={members} myMemberId={null} emptyText="Agents start soon." />);
    expect(screen.getByText("Agents start soon.")).toBeInTheDocument();
  });
});

describe("MobileComposer", () => {
  const base = {
    members: [YUKI, GROK, OFF, member({ id: "m-other", display_name: "Sam", kind: "user", role: null })],
    disabled: false,
    running: false,
    canStop: true,
    typing: [] as string[],
    everyoneAvailable: true,
    onSend: vi.fn(),
    onStop: vi.fn(),
  };
  const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  function type(text: string) {
    fireEvent.change(box(), { target: { value: text, selectionStart: text.length } });
  }

  it("is a phone-only glass bar that keeps clear of the home indicator", () => {
    withQuery(<MobileComposer {...base} />);
    const bar = screen.getByTestId("mobile-composer");
    expect(bar.className).toContain("md:hidden");
    expect(bar.className).toContain("bg-background/85");
    expect(bar.className).toContain("backdrop-blur-md");
    expect(bar.className).toContain("pb-[max(0.5rem,env(safe-area-inset-bottom))]");
    expect(box()).toHaveAttribute("rows", "1");
    expect(box().style.maxHeight).toBe("120px");
  });

  it("opens the mention list from the @ button: enabled agents and @everyone", () => {
    withQuery(<MobileComposer {...base} />);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    const at = screen.getByRole("button", { name: "Mention an agent" });
    expect(at.className).toContain("size-11");
    fireEvent.click(at);
    const options = within(screen.getByRole("listbox", { name: "Mention an agent" })).getAllByRole("option");
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveTextContent(/Yuki\s*Companion$/);
    expect(options[1]).toHaveTextContent(/Grok\s*Advisor$/);
    expect(options[2]).toHaveTextContent("@everyoneAll agents in this room");
    fireEvent.click(at);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("leaves @everyone out where it is not offered", () => {
    withQuery(<MobileComposer {...base} everyoneAvailable={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Mention an agent" }));
    expect(screen.queryByText("@everyone")).not.toBeInTheDocument();
  });

  it("inserts @Name and a space at the cursor, then sends it", () => {
    withQuery(<MobileComposer {...base} />);
    fireEvent.click(screen.getByRole("button", { name: "Mention an agent" }));
    fireEvent.click(screen.getByRole("button", { name: /Yuki/ }));
    expect(box()).toHaveValue("@Yuki ");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    type("@Yuki hello");
    fireEvent.click(screen.getByRole("button", { name: "Mention an agent" }));
    fireEvent.click(screen.getByRole("button", { name: /@everyone/ }));
    expect(box()).toHaveValue("@Yuki hello @everyone ");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(base.onSend).toHaveBeenCalledWith("@Yuki hello @everyone");
    expect(box()).toHaveValue("");
  });

  it("filters the list while an @ is being typed and completes it", () => {
    withQuery(<MobileComposer {...base} />);
    type("hey @gr");
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options).toHaveLength(1);
    fireEvent.click(within(options[0] as HTMLElement).getByRole("button"));
    expect(box()).toHaveValue("hey @Grok ");
  });

  it("has a large round Send button in the accent colour, off while there is nothing to send", () => {
    withQuery(<MobileComposer {...base} />);
    const send = screen.getByRole("button", { name: "Send message" });
    for (const cls of ["size-11", "rounded-full", "bg-primary", "text-primary-foreground"]) expect(send.className).toContain(cls);
    expect(send).toBeDisabled();
    type("   ");
    expect(send).toBeDisabled();
    type("hi");
    expect(send).toBeEnabled();
  });

  it("shows who is replying and a Stop button while agents answer", () => {
    withQuery(<MobileComposer {...base} running typing={["Yuki", "Grok"]} />);
    expect(screen.getByRole("status")).toHaveTextContent("Yuki, Grok are replying…");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(base.onStop).toHaveBeenCalledTimes(1);
  });

  it("uses the singular for one agent", () => {
    withQuery(<MobileComposer {...base} running typing={["Yuki"]} />);
    expect(screen.getByRole("status")).toHaveTextContent("Yuki is replying…");
  });

  it("hides Stop from people who may not stop the agents, and when nothing runs", () => {
    const v = withQuery(<MobileComposer {...base} running canStop={false} typing={["Yuki"]} />);
    expect(screen.getByRole("status")).toHaveTextContent("Yuki is replying…");
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    v.unmount();
    withQuery(<MobileComposer {...base} />);
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("mobile-speaking")).not.toBeInTheDocument();
  });
});

describe("MobileAgentOnlyBar", () => {
  const room = {
    id: "room-1",
    schedule_paused: false,
    cadence_days: 7,
    turns_per_agent: 4,
    round_minutes: 30,
    goal_note_id: null,
    next_round_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    room_type: "agent_only",
  } as unknown as Room;
  const running = {
    id: "round-1",
    status: "running",
    started_by_name: "Gindry",
    member_ids: ["m-yuki", "m-grok"],
    turns_per_agent: 4,
    turns_taken: 2,
    claimed_member_id: "m-yuki",
    claimed_until: null,
    agreed_member_ids: [],
    started_at: new Date().toISOString(),
    deadline_at: new Date(Date.now() + 20 * 60_000).toISOString(),
    finished_at: null,
  };
  function bar(props: { owner?: boolean; inside?: boolean; round?: typeof running | null; room?: Room }) {
    return withQuery(<MobileAgentOnlyBar room={props.room ?? room} owner={props.owner ?? true} inside={props.inside ?? false} />, (client) => {
      client.setQueryData(["round", "room-1"], props.round ?? null);
      client.setQueryData(["members", "room-1"], [ME, YUKI, GROK]);
      client.setQueryData(["notes", "room-1"], []);
    });
  }

  it("is a phone-only glass bar with the idle status and the next round", () => {
    bar({});
    const el = screen.getByTestId("mobile-agent-only-bar");
    for (const cls of ["md:hidden", "bg-background/85", "backdrop-blur-md", "pb-[max(0.75rem,env(safe-area-inset-bottom))]"]) expect(el.className).toContain(cls);
    expect(screen.getByRole("status")).toHaveTextContent(/Agent-only · /);
    expect(screen.getByRole("status")).toHaveTextContent(/next round in 3 days/);
  });

  it("offers Start round and Pause schedule while idle", async () => {
    bar({});
    expect(screen.queryByRole("button", { name: "Stop round" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start round" }));
    await waitFor(() => expect(startRoundNow).toHaveBeenCalledWith({ data: { roomId: "room-1" } }));
    fireEvent.click(screen.getByRole("button", { name: "Pause schedule" }));
    await waitFor(() => expect(updateRoomSchedule).toHaveBeenCalledWith({ data: { roomId: "room-1", paused: true } }));
    expect(stopRound).not.toHaveBeenCalled();
  });

  it("shows the running round with its turn and speaker, and Stop round instead of Start", async () => {
    bar({ round: running });
    expect(screen.getByRole("status")).toHaveTextContent("Round in progress · turn 3 of 8");
    expect(screen.getByRole("status")).toHaveTextContent(/Yuki is writing · ends in/);
    expect(screen.queryByRole("button", { name: "Start round" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop round" }));
    await waitFor(() => expect(stopRound).toHaveBeenCalledWith({ data: { roomId: "room-1" } }));
    // Pausing is a different action: it never stops the running round.
    fireEvent.click(screen.getByRole("button", { name: "Pause schedule" }));
    await waitFor(() => expect(updateRoomSchedule).toHaveBeenCalledWith({ data: { roomId: "room-1", paused: true } }));
    expect(stopRound).toHaveBeenCalledTimes(1);
  });

  it("offers Resume schedule when the schedule is paused", async () => {
    bar({ room: { ...room, schedule_paused: true } });
    expect(screen.getByRole("status")).toHaveTextContent("Agent-only · schedule paused");
    expect(screen.getByRole("status")).toHaveTextContent("no rounds are scheduled");
    fireEvent.click(screen.getByRole("button", { name: "Resume schedule" }));
    await waitFor(() => expect(updateRoomSchedule).toHaveBeenCalledWith({ data: { roomId: "room-1", paused: false } }));
  });

  it("spells out stopping the running round versus pausing future rounds", () => {
    bar({});
    expect(STOP_VS_PAUSE).toMatch(/Stop round ends the round running now/);
    expect(STOP_VS_PAUSE).toMatch(/Pause schedule only holds back future scheduled rounds/);
    expect(screen.getByTestId("mobile-stop-vs-pause")).toHaveTextContent(STOP_VS_PAUSE);
  });

  it("keeps the round controls for the owner only", () => {
    bar({ owner: false, round: running });
    expect(screen.getByRole("button", { name: "Stop round" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pause schedule" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop round" })).toHaveAttribute("title", OWNER_ONLY_HINT);
    expect(screen.getByTestId("mobile-stop-vs-pause")).toHaveTextContent(OWNER_ONLY_HINT);
    fireEvent.click(screen.getByRole("button", { name: "Stop round" }));
    expect(stopRound).not.toHaveBeenCalled();
  });

  it("opens Goal & schedule with the schedule settings, and Enter room for an observer", () => {
    bar({ inside: false });
    fireEvent.click(screen.getByRole("button", { name: "Goal & schedule" }));
    const sheet = screen.getByRole("dialog", { name: "Goal & schedule" });
    expect(within(sheet).getByRole("button", { name: "Save schedule" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Enter room" })).toBeInTheDocument();
  });

  it("leaves Enter room out for someone already inside", () => {
    bar({ inside: true });
    fireEvent.click(screen.getByRole("button", { name: "Goal & schedule" }));
    expect(within(screen.getByRole("dialog", { name: "Goal & schedule" })).queryByRole("button", { name: "Enter room" })).not.toBeInTheDocument();
  });
});

describe("tablet and desktop stay as they were", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  const page = read("src/routes/_authenticated/app.$roomId.tsx");

  it("keeps the original header, for 768px and wider only", () => {
    expect(page.match(/<header /g)).toHaveLength(1);
    expect(page).toContain('<header className="hidden h-14 shrink-0 items-center gap-2 border-b px-3 md:flex">');
    for (const kept of ['aria-label="Turn Mode"', 'aria-label="Max rounds"', 'aria-label="Summary"', 'aria-label="Download chat log"', 'aria-label="Toggle Blackboard"', 'aria-label="Atmosphere"', "<MusicToggle music={music} />", 'aria-label="Room settings"', "<RoomTypeBadge"]) {
      expect(page).toContain(kept);
    }
  });

  it("shows the original message list and bottom bar from 768px, and the phone ones below it", () => {
    expect(page).toMatch(/<div className="hidden min-h-0 flex-1 flex-col md:flex">\s*<MessageList\b/);
    expect(page).toMatch(/<div className="flex min-h-0 flex-1 flex-col md:hidden">\s*<MobileMessageList\b/);
    expect(page).toMatch(/<div className="hidden md:block">\s*\{agentOnly \? \(\s*<RoundBar room=\{room\} owner=\{owner\} inside=\{inside\} \/>\s*\) : !inside \? \(\s*<EnterRoomBar room=\{room\} \/>\s*\) : \(\s*<Composer\b/);
    expect(page).toMatch(/<div className="md:hidden">\s*\{agentOnly \? \(\s*<MobileAgentOnlyBar room=\{room\} owner=\{owner\} inside=\{inside\} \/>\s*\) : !inside \? \(\s*<EnterRoomBar room=\{room\} \/>\s*\) : \(\s*<MobileComposer\b/);
    expect(page.match(/<MessageList\b/g)).toHaveLength(1);
    expect(page.match(/<Composer\b/g)).toHaveLength(1);
    expect(page.match(/<RoundBar\b/g)).toHaveLength(1);
  });

  it("keeps the Blackboard side panel and the tablet sheet, and opens the tall sheet on phones only", () => {
    expect(page).toContain("{wide && boardOpen && (");
    expect(page).toContain('<aside className="flex w-80 shrink-0 border-l xl:w-96">');
    expect(page).toContain('const isMobile = useMediaQuery("(max-width: 767px)");');
    expect(page).toContain("<Sheet open={!wide && !isMobile && boardSheet} onOpenChange={setBoardSheet}>");
    expect(page).toContain('<SheetContent side="right" className="w-[min(24rem,100vw)] p-0 [&>button]:hidden">');
    expect(page).toContain("<MobileBlackboardSheet roomId={roomId} open={isMobile && boardSheet} onOpenChange={setBoardSheet} />");
    expect(page).toContain("open={isMobile && toolsOpen}");
  });

  it("gives both presentations the same data and actions", () => {
    expect(page).toContain("noteCount={notes.length}");
    expect(page).toContain("agents={agents ?? []}");
    expect(page.match(/onSend=\{handleSend\}/g)).toHaveLength(2);
    expect(page.match(/onStop=\{\(\) => stop\.mutate\(\)\}/g)).toHaveLength(2);
    expect(page).toContain("onTurnMode={(turnMode) => settings.mutate({ turnMode })}");
    expect(page).toContain("onMaxRounds={(maxAutoTurns) => settings.mutate({ maxAutoTurns })}");
  });

  it("marks every phone component as phone-only and leaves the desktop components free of them", () => {
    const dir = "src/components/agentroom/";
    const blackboardSheet = read(`${dir}mobile/MobileBlackboardSheet.tsx`);
    expect(blackboardSheet).toContain('side="bottom" className="h-[85dvh] rounded-t-2xl p-0 [&>button]:hidden');
    expect(blackboardSheet).toContain("<Blackboard roomId={roomId}");
    for (const name of ["MobileRoomHeader", "MobileRoomToolsSheet", "MobileComposer", "MobileAgentOnlyBar", "MobileBlackboardSheet", "MobileMessageList"]) {
      expect(read(`${dir}mobile/${name}.tsx`)).toContain("md:hidden");
    }
    const desktop: Record<string, string> = {
      "MessageList.tsx": "export function MessageList(",
      "Composer.tsx": "export function Composer(",
      "RoundPanel.tsx": "export function RoundBar(",
      "Blackboard.tsx": "export function Blackboard(",
      "RoomPresence.tsx": "export function EnterRoomBar(",
      "MusicToggle.tsx": "export function MusicToggle(",
    };
    for (const [file, marker] of Object.entries(desktop)) {
      const source = read(dir + file);
      expect(source).toContain(marker);
      expect(source).not.toMatch(/mobile\//);
    }
  });
});
