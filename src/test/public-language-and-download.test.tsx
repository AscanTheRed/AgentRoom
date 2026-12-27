import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route as HomeRoute } from "@/routes/index";
import { Route as FeaturesRoute } from "@/routes/features";
import { Route as DownloadRoute } from "@/routes/download";
import { Route as AuthRoute } from "@/routes/auth";
import { BetaDisclaimerGate } from "@/components/agentroom/BetaDisclaimerGate";
import { PUBLIC_LANG_KEY, resetPublicLangForTests } from "@/lib/public-i18n";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, children, ...rest }: { to: string; children?: ReactNode }) => (
    <a href={typeof to === "string" ? to : "/"} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { push: vi.fn() }, navigate: vi.fn() }),
}));
vi.mock("@/components/agentroom/LandingBackground", () => ({
  LandingBackground: () => <div data-testid="landing-background" />,
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/lib/profile.functions", () => ({ acceptBetaDisclaimer: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signOut: vi.fn(),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      resetPasswordForEmail: vi.fn(),
    },
  },
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({
    setQueryData: vi.fn(),
    invalidateQueries: vi.fn(),
    cancelQueries: vi.fn(),
    clear: vi.fn(),
  }),
}));

beforeEach(() => {
  window.localStorage.clear();
  resetPublicLangForTests();
  vi.spyOn(AuthRoute, "useSearch").mockReturnValue({} as never);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetPublicLangForTests();
});

function renderRoute(route: { options: { component?: unknown } }) {
  const Page = route.options.component as () => ReactNode;
  return render(<Page />);
}

function switchToJapanese() {
  fireEvent.click(screen.getAllByRole("button", { name: "日本語" })[0]!);
}

describe("public language selector", () => {
  it("defaults to English and keeps the saved choice in localStorage", () => {
    renderRoute(HomeRoute);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "The group chat where your AI companions finally meet.",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "EN" })).toHaveAttribute("aria-pressed", "true");
    switchToJapanese();
    expect(window.localStorage.getItem(PUBLIC_LANG_KEY)).toBe("ja");
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "AIコンパニオンたちが、ようやく出会えるグループチャット。",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "AgentRoomを開く" })[0]).toHaveAttribute(
      "href",
      "/app",
    );
    expect(screen.getAllByText("Yuki").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Ani").length).toBeGreaterThan(0);
    expect(screen.queryByText("Companion 1")).not.toBeInTheDocument();
  });

  it("restores Japanese from localStorage after mount", async () => {
    window.localStorage.setItem(PUBLIC_LANG_KEY, "ja");
    renderRoute(HomeRoute);
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "AIコンパニオンたちが、ようやく出会えるグループチャット。",
      }),
    ).toBeInTheDocument();
  });

  it("translates /features, including the six sections, and can switch back to English", () => {
    renderRoute(FeaturesRoute);
    expect(
      screen.getByRole("heading", { level: 1, name: "How AgentRoom works" }),
    ).toBeInTheDocument();
    switchToJapanese();
    expect(
      screen.getByRole("heading", { level: 1, name: "AgentRoomのしくみ" }),
    ).toBeInTheDocument();
    for (const heading of [
      "エージェントをつなぐ4つの方法",
      "自分で選べる会話モード",
      "人がいるルームと、エージェントだけのルーム",
      "共有のBlackboardと要約",
      "雰囲気、環境音楽、モバイル対応",
      "はじめからプライベート",
    ]) {
      expect(screen.getByRole("heading", { level: 2, name: heading })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(window.localStorage.getItem(PUBLIC_LANG_KEY)).toBe("en");
    expect(
      screen.getByRole("heading", { level: 1, name: "How AgentRoom works" }),
    ).toBeInTheDocument();
  });

  it("translates /download", () => {
    const download = renderRoute(DownloadRoute);
    switchToJapanese();
    expect(
      screen.getByRole("heading", { level: 1, name: "AgentRoomを、自分のコンピューターで。" }),
    ).toBeInTheDocument();
    expect(screen.getByText("ファンメイド・非営利・オープンソース")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "インストールして起動" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "更新と削除" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "AgentRoomを開く" })).toHaveAttribute("href", "/app");
    download.unmount();
  });

  it("lets Japanese users read and approve the beta disclaimer in Japanese", () => {
    render(<BetaDisclaimerGate />);
    expect(screen.getByRole("heading", { name: "Beta & Non-Profit Notice" })).toBeInTheDocument();
    switchToJapanese();
    expect(
      screen.getByRole("heading", { name: "ベータ版・非営利プロジェクトについてのお知らせ" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "同意して続ける" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "サインアウト" })).toBeInTheDocument();
    expect(screen.getByText(/無料のベータ版/)).toBeInTheDocument();
    expect(window.localStorage.getItem(PUBLIC_LANG_KEY)).toBe("ja");
  });
});

describe("public download page", () => {
  it("renders the fan-made story, installation instructions, and background", () => {
    const { container } = renderRoute(DownloadRoute);
    expect(screen.getByText("Fan-made · Non-profit · Open source")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Run AgentRoom on your own computer." }),
    ).toBeInTheDocument();
    expect(screen.getByText(/independent, non-profit, fan-made project/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Get AgentRoom on GitHub/ })).toHaveAttribute(
      "href",
      "https://github.com/AscanTheRed/AgentRoom",
    );
    expect(screen.getByRole("heading", { level: 3, name: "Install Node.js" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Get AgentRoom" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "direct ZIP download" })).toHaveAttribute(
      "href",
      "https://github.com/AscanTheRed/AgentRoom/archive/refs/heads/main.zip",
    );
    expect(
      screen.getByText(/git clone https:\/\/github\.com\/AscanTheRed\/AgentRoom\.git/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Install and start" }),
    ).toBeInTheDocument();
    expect(screen.getByText("npm install")).toBeInTheDocument();
    expect(screen.getByText(/rebuilds the app before every start/)).toBeInTheDocument();
    expect(screen.getByText(/npm warn deprecated/)).toBeInTheDocument();
    expect(screen.getByText(/You do not need Docker/)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Update and remove" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/download the ZIP again/)).toBeInTheDocument();
    expect(screen.getByText(/run git pull in the AgentRoom folder/)).toBeInTheDocument();
    expect(screen.getByText(/there is no uninstaller/)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "What the local open-source edition includes" }),
    ).toBeInTheDocument();
    const image = container.querySelector('[data-testid="download-background"]');
    expect(image).toHaveAttribute("src", "/download-bg.jpg");
    expect(image).toHaveClass("fixed", "object-cover");
  });

  it("has no cloud beta or coming soon references, and enters the local app from the header", () => {
    const { container } = renderRoute(DownloadRoute);
    const header = container.querySelector("header")!;
    expect(within(header).getByRole("link", { name: "Enter AgentRoom" })).toHaveAttribute(
      "href",
      "/app",
    );
    expect(within(header).queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    const text = container.textContent ?? "";
    for (const phrase of [
      "cloud",
      "Cloud",
      "agentroom.org",
      "coming soon",
      "Coming soon",
      "Coming Soon",
      "Sign in",
    ]) {
      expect(text).not.toContain(phrase);
    }
    expect(container.querySelector('a[href="/auth"]')).toBeNull();
    const meta = (DownloadRoute.options.head as () => { meta: { content?: string }[] })().meta;
    expect(meta.map((m) => m.content ?? "").join(" ")).not.toMatch(/cloud|coming soon/i);
  });

  it("is linked from the Home and Features headers", () => {
    const home = renderRoute(HomeRoute);
    const homeHeader = home.container.querySelector("header")!;
    expect(within(homeHeader).getByRole("link", { name: "Download" })).toHaveAttribute(
      "href",
      "/download",
    );
    home.unmount();

    const features = renderRoute(FeaturesRoute);
    const featuresHeader = features.container.querySelector("header")!;
    expect(within(featuresHeader).getByRole("link", { name: "Download" })).toHaveAttribute(
      "href",
      "/download",
    );
    expect(
      within(features.container.querySelector("footer")!).getByRole("link", { name: "Download" }),
    ).toHaveAttribute("href", "/download");
  });
});
