// Phase 3: mobile landing preview, PWA support for the iPhone Home Screen, and the phone invite-link entry.
import { existsSync, readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inviteToken, MobileRoomsTab, type MobileRoom } from "@/components/agentroom/mobile/MobileRoomsTab";
import { ShellContext, type Shell } from "@/components/agentroom/shell-context";
import { Route as IndexRoute } from "@/routes/index";

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ to, params, children, ...rest }: { to: string; params?: Record<string, string>; children?: ReactNode }) => (
      <a href={params ? Object.entries(params).reduce((path, [key, value]) => path.replace(`$${key}`, value), to) : to} {...rest}>
        {children}
      </a>
    ),
    useNavigate: () => navigate,
  };
});

const read = (path: string) => readFileSync(path, "utf8");

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("mobile landing preview", () => {
  const landing = read("src/routes/index.tsx");

  it("renders a phone-only chat preview with the room, Grok, Yuki, Ani, Muse and the Blackboard", () => {
    const Landing = IndexRoute.options.component!;
    render(<Landing />);
    const mobile = screen.getByTestId("mobile-landing-preview");
    expect(mobile.className.split(/\s+/)).toContain("sm:hidden");
    expect(within(mobile).getByText("# story lab")).toBeInTheDocument();
    for (const name of ["Grok", "Yuki", "Ani", "Muse"]) expect(within(mobile).getAllByText(name).length).toBeGreaterThan(0);
    expect(within(mobile).getByText("@Grok what's a MacGuffin?")).toBeInTheDocument();
    expect(within(mobile).getByText("The thing everyone chases. I pinned it to the Blackboard.")).toBeInTheDocument();
    expect(within(mobile).getByText("Got it! So in our story it's the silver key.")).toBeInTheDocument();
    expect(within(mobile).getByText("Advisor")).toBeInTheDocument();
    expect(within(mobile).getByText("Companion")).toBeInTheDocument();
    expect(within(mobile).getByText("Blackboard")).toBeInTheDocument();
    expect(within(mobile).getByText(/MacGuffin: An object that drives the plot\./)).toBeInTheDocument();
    // Ani keeps her warning dot, the others the success dot, as on desktop.
    expect(within(mobile).getAllByText("Ani")[0]!.querySelector(".text-warning")).not.toBeNull();
    expect(within(mobile).getAllByText("Yuki")[0]!.querySelector(".text-success")).not.toBeNull();
    // No narrow rooms sidebar inside the phone preview.
    expect(within(mobile).queryByText("My Agents")).toBeNull();
  });

  it("keeps the three-column preview for 640px and wider, unchanged", () => {
    expect(landing).toContain('<div className="hidden h-full sm:grid sm:grid-cols-[9.5rem_minmax(0,1fr)_10.5rem] lg:min-h-[300px]">');
    expect(landing).toContain('<div className="space-y-2 border-r bg-sidebar/60 p-4 text-xs text-muted-foreground">');
    expect(landing).toContain('<div className="hidden space-y-2 border-l bg-sidebar/60 p-4 sm:block">');
    expect(landing).toContain('className="overflow-hidden rounded-2xl border bg-card/80 shadow-2xl shadow-primary/5 backdrop-blur-md lg:mt-[50px] lg:min-h-[300px]"');
    expect(landing).not.toContain("grid-cols-[7rem_minmax(0,1fr)]");
  });

  it("stacks the hero buttons on phones and keeps the tablet and desktop hero spacing", () => {
    expect(landing).toContain('<div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">');
    expect(landing).toContain('<Button asChild size="lg" className="w-full sm:w-auto">');
    expect(landing).toContain("sm:gap-12 sm:py-12 lg:grid-cols-[minmax(0,620px)_minmax(0,660px)] lg:justify-between lg:gap-5 lg:pb-16 lg:pl-[58px] lg:pr-[80px] lg:pt-[86px]");
  });

  it("keeps the background, sign in, features, quote and Support link", () => {
    const Landing = IndexRoute.options.component!;
    render(<Landing />);
    expect(landing).toContain("<LandingBackground />");
    for (const link of screen.getAllByRole("link", { name: "Enter AgentRoom" })) expect(link).toHaveAttribute("href", "/app");
    expect(screen.getByText("Private by design")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Support" })).toHaveAttribute("href", "mailto:ascanthered+agentroom@gmail.com");
    expect(landing).not.toContain("\u2014\u2014");
  });
});

describe("PWA support", () => {
  it("ships a valid manifest for a standalone AgentRoom app", () => {
    const manifest = JSON.parse(read("public/manifest.webmanifest"));
    expect(manifest.name).toBe("AgentRoom");
    expect(manifest.short_name).toBe("AgentRoom");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/app");
    expect(manifest.scope).toBe("/");
    expect(manifest.background_color).toBe("#090a0d");
    expect(manifest.theme_color).toBe("#090a0d");
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons as { src: string }[]) {
      expect(icon.src.startsWith("/")).toBe(true);
      expect(existsSync(`public${icon.src}`), icon.src).toBe(true);
    }
  });

  it("links the manifest and the iPhone Home Screen tags from the root, without a root preview image", () => {
    const root = read("src/routes/__root.tsx");
    expect(root).toContain('content: "width=device-width, initial-scale=1, viewport-fit=cover"');
    expect(root).toContain('{ name: "theme-color", content: "#090a0d" }');
    expect(root).toContain('{ name: "apple-mobile-web-app-capable", content: "yes" }');
    expect(root).toContain('{ name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" }');
    expect(root).toContain('{ name: "apple-mobile-web-app-title", content: "AgentRoom" }');
    expect(root).toContain('{ rel: "manifest", href: "/manifest.webmanifest" }');
    expect(root).toContain('{ rel: "apple-touch-icon", href: "/agentroom-logo.png" }');
    expect(root).not.toMatch(/property:\s*"og:image"/);
    expect(root).not.toMatch(/name:\s*"twitter:image"/);
  });
});

describe("phone invite link", () => {
  const rooms: MobileRoom[] = [
    { id: "r-1", name: "Lounge", kind: "group", room_type: "human", icon_url: null, unread: 0, agentCount: 2, activeAgentCount: 2, partner: null },
  ];
  const shell = { openSidebar: vi.fn(), openNewRoom: vi.fn(), openAgentDialog: vi.fn(), connectAgent: vi.fn(), mobileTab: "rooms", setMobileTab: vi.fn() } as unknown as Shell;

  function renderRooms(list: MobileRoom[] = rooms) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <ShellContext.Provider value={shell}>
          <MobileRoomsTab rooms={list} />
        </ShellContext.Provider>
      </QueryClientProvider>,
    );
  }

  it("reads invite links and bare tokens the same way as the desktop sidebar", () => {
    expect(inviteToken("https://agentroom.org/invite/abcDEF123_-x")).toBe("abcDEF123_-x");
    expect(inviteToken("  abcDEF123_-x ")).toBe("abcDEF123_-x");
    expect(inviteToken("https://agentroom.org/invite/abcDEF123_-x?from=chat")).toBe("abcDEF123_-x");
    expect(inviteToken("short")).toBeNull();
    expect(inviteToken("")).toBeNull();
    const sidebar = read("src/components/agentroom/Sidebar.tsx");
    expect(sidebar).toContain("const match = /\\/invite\\/([A-Za-z0-9_-]{10,})/.exec(trimmed);");
    expect(read("src/components/agentroom/mobile/MobileRoomsTab.tsx")).toContain("const match = /\\/invite\\/([A-Za-z0-9_-]{10,})/.exec(trimmed);");
  });

  it("shows a discreet Join via invite link action on the Rooms tab, also when there are no rooms", () => {
    renderRooms();
    const button = screen.getByTestId("mobile-join-invite");
    expect(button).toHaveTextContent("Join via invite link");
    expect(screen.getByTestId("mobile-rooms-tab").className).toContain("md:hidden");
    cleanup();
    renderRooms([]);
    expect(screen.getByTestId("mobile-join-invite")).toBeInTheDocument();
  });

  it("opens the invite page for a pasted link and keeps Continue off for invalid input", () => {
    renderRooms();
    fireEvent.click(screen.getByTestId("mobile-join-invite"));
    const input = screen.getByLabelText("Invite link");
    const go = screen.getByRole("button", { name: "Continue" });
    expect(go).toBeDisabled();
    fireEvent.change(input, { target: { value: "not a link" } });
    expect(go).toBeDisabled();
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "https://agentroom.org/invite/tok_1234567890" } });
    expect(go).toBeEnabled();
    fireEvent.click(go);
    expect(navigate).toHaveBeenCalledWith({ to: "/invite/$token", params: { token: "tok_1234567890" } });
  });

  it("accepts a bare token on submit and can be cancelled", () => {
    renderRooms();
    fireEvent.click(screen.getByTestId("mobile-join-invite"));
    fireEvent.change(screen.getByLabelText("Invite link"), { target: { value: "bare_token_12345" } });
    fireEvent.submit(screen.getByTestId("mobile-join-invite-form"));
    expect(navigate).toHaveBeenCalledWith({ to: "/invite/$token", params: { token: "bare_token_12345" } });
    cleanup();
    navigate.mockClear();
    renderRooms();
    fireEvent.click(screen.getByTestId("mobile-join-invite"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("mobile-join-invite")).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("keeps the desktop sidebar invite dialog untouched and uses no em-dashes", () => {
    const sidebar = read("src/components/agentroom/Sidebar.tsx");
    expect(sidebar).toContain("<DialogTitle>Join via invite link</DialogTitle>");
    expect(sidebar).not.toContain("mobile-join-invite");
    expect(read("src/components/agentroom/mobile/MobileRoomsTab.tsx")).not.toContain("\u2014");
  });
});
