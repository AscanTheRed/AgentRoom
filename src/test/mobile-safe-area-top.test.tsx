// iOS Safari / Home Screen app: with viewport-fit=cover the page runs under the status bar, so every mobile top bar
// keeps its 56px row below env(safe-area-inset-top). Where the inset is 0 (Chrome iOS, Android, desktop) nothing changes.
import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileAgentsTab } from "@/components/agentroom/mobile/MobileAgentsTab";
import { MobileRoomHeader } from "@/components/agentroom/mobile/MobileRoomHeader";
import { MobileRoomsTab } from "@/components/agentroom/mobile/MobileRoomsTab";
import { MobileYouTab } from "@/components/agentroom/mobile/MobileYouTab";
import { ShellContext, type Shell } from "@/components/agentroom/shell-context";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children?: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useLocation: ({ select }: { select: (l: { pathname: string }) => string }) => select({ pathname: "/app" }),
}));
vi.mock(import("@tanstack/react-start"), async (importOriginal) => ({ ...(await importOriginal()), useServerFn: ((fn: unknown) => fn) as never }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signOut: vi.fn() } } }));
vi.mock("@/components/agentroom/ProfileDialog", () => ({ ProfileDialog: () => null }));

afterEach(cleanup);

const SAFE_TOP = "pt-[env(safe-area-inset-top)]";

function renderIn(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const shell = { openNewRoom: vi.fn(), openAgentDialog: vi.fn(), mobileTab: "rooms", setMobileTab: vi.fn() } as unknown as Shell;
  return render(
    <QueryClientProvider client={client}>
      <ShellContext.Provider value={shell}>{ui}</ShellContext.Provider>
    </QueryClientProvider>,
  );
}

/** The bar carries the safe-area padding and no fixed height; its single inner row is exactly h-14. */
function expectSafeTopBar(bar: Element, innerRowClasses: string[]) {
  const classes = bar.className.split(/\s+/);
  expect(classes).toContain(SAFE_TOP);
  expect(classes).not.toContain("h-14");
  expect(classes.some((c) => /^h-\[/.test(c))).toBe(false);
  const rows = Array.from(bar.children);
  expect(rows).toHaveLength(1);
  for (const cls of ["h-14", ...innerRowClasses]) expect(rows[0]!.className.split(/\s+/)).toContain(cls);
}

describe("mobile top bars and the iOS safe area", () => {
  it("keeps viewport-fit=cover, which is what makes env(safe-area-inset-top) non-zero on iPhone", () => {
    expect(readFileSync("src/routes/__root.tsx", "utf8")).toContain("viewport-fit=cover");
  });

  it("puts the room header bar below the safe area", () => {
    render(
      <MobileRoomHeader
        room={{ name: "Story lab", turn_mode: "auto" }}
        owner
        agentOnly={false}
        noteCount={0}
        nameDraft={null}
        renamePending={false}
        modePending={false}
        onNameDraftChange={vi.fn()}
        onSubmitRename={vi.fn()}
        onTurnMode={vi.fn()}
        onOpenBlackboard={vi.fn()}
        onOpenTools={vi.fn()}
      />,
    );
    const header = screen.getByTestId("mobile-room-header");
    expect(header.tagName).toBe("HEADER");
    expect(header.className).toContain("md:hidden");
    expectSafeTopBar(header, ["flex", "items-center"]);
  });

  it("puts the Rooms tab header below the safe area and keeps it sticky", () => {
    renderIn(<MobileRoomsTab rooms={[]} />);
    const bar = screen.getByRole("heading", { level: 1, name: "Rooms" }).parentElement!.parentElement!;
    expect(bar.className).toContain("sticky");
    expect(bar.className).toContain("top-0");
    expectSafeTopBar(bar, ["grid"]);
  });

  it("puts the Agents tab header below the safe area and keeps it sticky", () => {
    renderIn(<MobileAgentsTab agents={[]} />);
    const bar = screen.getByRole("heading", { level: 1, name: "Agents" }).parentElement!.parentElement!;
    expect(bar.className).toContain("sticky");
    expect(bar.className).toContain("top-0");
    expectSafeTopBar(bar, ["grid"]);
  });

  it("puts the You tab header below the safe area and keeps it sticky", () => {
    renderIn(
      <MobileYouTab
        profile={{ displayName: "Red", email: "red@example.com", avatarUrl: null }}
        music={{ available: true, audible: false, status: "idle", toggle: vi.fn() }}
        atmosphereTheme="Stardust"
        onOpenAtmosphere={vi.fn()}
      />,
    );
    const bar = screen.getByRole("heading", { level: 1, name: "You" }).parentElement!.parentElement!;
    expect(bar.className).toContain("sticky");
    expect(bar.className).toContain("top-0");
    expectSafeTopBar(bar, ["flex"]);
  });

  it("leaves the tablet and desktop headers without safe-area padding", () => {
    const room = readFileSync("src/routes/_authenticated/app.$roomId.tsx", "utf8");
    expect(room).toContain('<header className="hidden h-14 shrink-0 items-center gap-2 border-b px-3 md:flex">');
    expect(room).not.toContain(SAFE_TOP);
  });
});
