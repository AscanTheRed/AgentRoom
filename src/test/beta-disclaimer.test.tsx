// One-time Beta & Non-Profit notice: gate on /app and the short note on the sign-up form.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { navigate, signOut, accept, profileState } = vi.hoisted(() => ({
  navigate: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  accept: vi.fn(),
  profileState: { acceptedAt: null as string | null, loaded: true },
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, children, ...rest }: { to: string; children?: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  Outlet: () => <div data-testid="app-outlet">rooms</div>,
  useNavigate: () => navigate,
  useMatch: () => undefined,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { signOut, getSession: async () => ({ data: { session: null } }) } },
}));
vi.mock("@/lib/profile.functions", () => ({ acceptBetaDisclaimer: accept, saveProfile: vi.fn() }));
vi.mock("@/lib/queries", () => ({
  profileQuery: () => ({
    queryKey: ["profile"],
    queryFn: async () =>
      profileState.loaded
        ? { id: "u1", email: "a@b.c", displayName: "A", avatarUrl: null, accentColor: null, betaDisclaimerAcceptedAt: profileState.acceptedAt }
        : new Promise(() => {}),
  }),
  roomsQuery: () => ({ queryKey: ["rooms"], queryFn: async () => [] }),
  agentsQuery: () => ({ queryKey: ["agents"], queryFn: async () => [] }),
}));
vi.mock("@/hooks/use-realtime", () => ({ useSidebarRealtime: () => {} }));
vi.mock("@/components/agentroom/Sidebar", () => ({ Sidebar: () => <div data-testid="sidebar" /> }));
vi.mock("@/components/agentroom/mobile/MobileBottomNav", () => ({ MobileBottomNav: () => <div data-testid="mobile-nav" /> }));
vi.mock("@/components/agentroom/NewRoomDialog", () => ({ NewRoomDialog: () => null }));
vi.mock("@/components/agentroom/AgentDialog", () => ({ AgentDialog: () => null }));
vi.mock("@/lib/agents.functions", () => ({ startAgentOAuth: vi.fn() }));

import { BetaDisclaimerGate } from "@/components/agentroom/BetaDisclaimerGate";
import { Route as AppRoute } from "@/routes/_authenticated/app";

function withClient(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  profileState.acceptedAt = null;
  profileState.loaded = true;
  accept.mockReset();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Beta disclaimer gate on /app", () => {
  const AppLayout = AppRoute.options.component!;

  it("blocks /app and shows the approved notice when beta_disclaimer_accepted_at is null", async () => {
    withClient(<AppLayout />);
    expect(await screen.findByRole("heading", { name: "Beta & Non-Profit Notice" })).toBeInTheDocument();
    expect(screen.queryByTestId("app-outlet")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sidebar")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "AgentRoom is an independent, non-profit project built out of passion to let people connect and chat with multiple AI companions (including Animates, API models, incoming bots, and local LLMs) in one shared room. AgentRoom is a fan-made, unofficial fan project. It is not an official Animates release.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("By clicking Approve, you understand and agree that:")).toBeInTheDocument();
    for (const label of ['Free beta, provided "as is":', "Subject to change:", "External services & backups:", "Independent project:"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    const approve = screen.getByRole("button", { name: "Approve & continue" });
    expect(approve.className).toContain("bg-primary");
    expect(approve.className).toContain("text-primary-foreground");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("does not render the gate when beta_disclaimer_accepted_at is already set", async () => {
    profileState.acceptedAt = "2026-12-25T20:00:00.000Z";
    withClient(<AppLayout />);
    expect(await screen.findByTestId("app-outlet")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Beta & Non-Profit Notice" })).not.toBeInTheDocument();
  });

  it("shows a loading state instead of the gate while the profile is still loading", async () => {
    profileState.loaded = false;
    withClient(<AppLayout />);
    expect(await screen.findByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Beta & Non-Profit Notice" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("app-outlet")).not.toBeInTheDocument();
  });

  it("persists acceptance on Approve & continue and unlocks /app", async () => {
    accept.mockImplementation(async () => {
      profileState.acceptedAt = "2026-12-25T21:40:00.000Z";
      return { acceptedAt: profileState.acceptedAt };
    });
    withClient(<AppLayout />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve & continue" }));
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("app-outlet")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Beta & Non-Profit Notice" })).not.toBeInTheDocument();
  });

  it("keeps the gate and offers a retry when saving fails", async () => {
    accept.mockRejectedValueOnce(new Error("network"));
    withClient(<BetaDisclaimerGate />);
    fireEvent.click(screen.getByRole("button", { name: "Approve & continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't save your approval/i);
    expect(screen.getByRole("button", { name: "Approve & continue" })).toBeEnabled();
  });

  it("signs out and returns to / on Sign out", async () => {
    withClient(<BetaDisclaimerGate />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(navigate).toHaveBeenCalledWith({ to: "/", replace: true });
    expect(accept).not.toHaveBeenCalled();
  });
});
