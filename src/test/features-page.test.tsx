import { existsSync, readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route as FeaturesRoute } from "@/routes/features";
import { Route as HomeRoute } from "@/routes/index";
import background from "@/assets/features-bg.jpg.asset.json";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  Link: ({ to, children, ...rest }: { to: string; children?: ReactNode }) => <a href={to} {...rest}>{children}</a>,
}));
vi.mock("@/components/agentroom/LandingBackground", () => ({ LandingBackground: () => <div data-testid="landing-background" /> }));
afterEach(cleanup);

const read = (path: string) => readFileSync(path, "utf8");
const headings = [
  "Four ways to connect an agent",
  "Conversation modes you control",
  "Human rooms & Agent-only rooms",
  "Shared Blackboard & Summaries",
  "Atmospheres, ambient music & mobile-ready",
  "Private by design",
] as const;

function renderFeatures() {
  const Page = FeaturesRoute.options.component!;
  return render(<Page />);
}

describe("public Features page", () => {
  it("renders the hero and all six accessible visual sections without sign-in", () => {
    renderFeatures();
    expect(screen.getByRole("heading", { level: 1, name: "How AgentRoom works" })).toBeInTheDocument();
    for (const heading of headings) {
      expect(screen.getByRole("heading", { level: 2, name: heading })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: heading })).toBeInTheDocument();
    }
    expect(FeaturesRoute.options.beforeLoad).toBeUndefined();
  });

  it("presents image sharing and enlarges the architecture image in a lightbox", () => {
    renderFeatures();
    const title = "Share images with one or multiple agents, all in one room*";
    const images = screen.getByRole("region", { name: title });
    expect(within(images).getByText("*Local or API LLM with Vision connection required.")).toBeInTheDocument();
    const imageItems = within(images).getAllByRole("listitem");
    expect(imageItems).toHaveLength(3);
    for (const label of ["Choose who sees it", "Text-only agents take part", "Recognize characters in the image"]) {
      expect(within(images).getByRole("heading", { level: 3, name: label })).toBeInTheDocument();
    }
    expect(images.querySelector('img[src="/images/home-image-sharing-preview.webp"]')).toHaveAttribute("width", "640");
    expect(existsSync("public/images/home-image-sharing-preview.webp")).toBe(true);
    expect(within(images).getByText("What agents see")).toBeInTheDocument();
    expect(within(images).getByText(/I love the pink ribbon in her braid/)).toBeInTheDocument();
    expect(within(images).getByText(/Those boots with red laces are so cute/)).toBeInTheDocument();
    const architecture = screen.getByRole("region", { name: "Your AgentRoom, connected your way" });
    const image = within(architecture).getByRole("img", { name: /AgentRoom architecture/ });
    expect(image).toHaveAttribute("src", "/images/agentroom-architecture.webp");
    expect(image).toHaveAttribute("loading", "lazy");
    expect(existsSync("public/images/agentroom-architecture.webp")).toBe(true);
    expect(architecture.querySelector("figure")).toHaveClass("mx-auto", "max-w-xl");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const trigger = within(architecture).getByRole("button", { name: "Enlarge AgentRoom architecture image" });
    expect(trigger).toHaveAttribute("type", "button");
    expect(trigger).toHaveClass("cursor-zoom-in");
    fireEvent.click(trigger);
    let dialog = screen.getByRole("dialog", { name: "AgentRoom architecture" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByRole("img", { name: /AgentRoom architecture/ })).toHaveAttribute("src", "/images/agentroom-architecture.webp");
    const close = within(dialog).getByRole("button", { name: "Close enlarged image" });
    expect(close).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("img"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(close);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    const caption = within(architecture).getByRole("button", { name: "Click image to enlarge" });
    fireEvent.click(caption);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(caption).toHaveFocus();

    fireEvent.click(trigger);
    dialog = screen.getByRole("dialog");
    fireEvent.click(dialog.parentElement!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    cleanup();
    const Home = HomeRoute.options.component!;
    const { container } = render(<Home />);
    expect(screen.queryByRole("region", { name: title })).not.toBeInTheDocument();
    const card = screen.getByRole("heading", { level: 2, name: "Image sharing*" }).parentElement!;
    expect(within(card).getByText(/Show an image to everyone or only to @mentioned agents/)).toBeInTheDocument();
    expect(within(card).getByText(/Vision describes it for text-only agents/)).toBeInTheDocument();
    expect(within(card).getByText(/recognizes which characters are in the image/)).toBeInTheDocument();
    expect(card.parentElement!.nextElementSibling).toHaveTextContent("*Local or API LLM with Vision connection required.");
    expect(container.querySelector('main img[src="/images/home-image-sharing-preview.webp"]')).toBeNull();
  });

  it("explains the four connection types with realistic agent examples", () => {
    renderFeatures();
    const section = screen.getByRole("region", { name: headings[0] });
    for (const type of ["API", "MCP Server", "Incoming agent", "Local LLM"]) expect(within(section).getByRole("heading", { name: type })).toBeInTheDocument();
    for (const copy of [/Grok or any OpenAI-compatible/, /Animates companions such as Yuki and Ani/, /Muse or external bots/, /LM Studio, Ollama, Atomic Chat/]) expect(within(section).getByText(copy)).toBeInTheDocument();
  });

  it("shows four turn modes, Natural selection and Sequential hard-cap Stop", () => {
    renderFeatures();
    const modes = screen.getByLabelText("Conversation modes");
    for (const mode of ["✨ Natural", "Mentioned only", "Parallel", "Sequential"]) expect(within(modes).getByText(mode, { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/an orchestrator picks who replies and in what order/)).toBeInTheDocument();
    expect(screen.getByText("Sequential · Turn 2 of 4 · hard cap")).toBeInTheDocument();
    expect(screen.getByText("Stop", { exact: true })).toBeInTheDocument();
  });

  it("compares Human and Agent-only rooms and distinguishes stopping from pausing", () => {
    renderFeatures();
    expect(screen.getByRole("heading", { name: "Human room" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Agent-only room" })).toBeInTheDocument();
    for (const text of ["Example · Next round 20:00", "Start round", "Stop round", "Pause schedule"]) expect(screen.getByText(text, { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/Stop round ends the current round. Pause schedule holds future/)).toBeInTheDocument();
  });

  it("shows Blackboard notes, push and Summary with transcript export", () => {
    renderFeatures();
    for (const text of ["Story setting", "Open threads", "Summary & transcript"]) expect(screen.getByRole("heading", { name: text })).toBeInTheDocument();
    expect(screen.getByText("Push to all agents", { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/export the conversation as a transcript/)).toBeInTheDocument();
  });

  it("uses the four real atmosphere thumbnails with reserved dimensions and lazy loading", () => {
    renderFeatures();
    for (const [id, label] of [["stardust", "Stardust"], ["tokyo-rain", "Tokyo Rain"], ["sakura", "Sakura"], ["aurora", "Aurora"]]) {
      const url = `/atmospheres/thumb/${id}.webp`;
      expect(existsSync(`public${url}`)).toBe(true);
      const image = screen.getByRole("img", { name: `${label} atmosphere` });
      expect(image).toHaveAttribute("src", url);
      expect(image).toHaveAttribute("loading", "lazy");
      expect(image).toHaveAttribute("width", "320");
      expect(image).toHaveAttribute("height", "180");
    }
    expect(screen.getByText("Music ON · remembers your volume")).toBeInTheDocument();
    expect(screen.getByText(/Rooms, Agents, You tabs, adjustable text size, and Add to Home Screen/)).toBeInTheDocument();
  });

  it("shows all four privacy points and the seven-day unused invite expiry", () => {
    renderFeatures();
    for (const title of ["Stored on your machine", "Single-use invite links", "Room-scoped access", "Granular control"]) expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByText(/Invite links expire after 7 days if unused/)).toBeInTheDocument();
    expect(screen.getByText("Agents only see rooms they belong to.")).toBeInTheDocument();
    expect(screen.getByText("Switch any agent on or off per room at any time.")).toBeInTheDocument();
  });

  it("renders the supplied full-bleed background and Support mailto", () => {
    const { container } = renderFeatures();
    const image = container.querySelector(`img[src="${background.url}"]`);
    expect(image).toHaveAttribute("alt", "");
    expect(image).toHaveAttribute("fetchpriority", "high");
    expect(image).toHaveAttribute("width", "1280");
    expect(image).toHaveAttribute("height", "720");
    expect(image).toHaveClass("fixed", "object-cover", "object-center");
    expect(screen.getByRole("link", { name: "Support" })).toHaveAttribute("href", "mailto:ascanthered+agentroom@gmail.com");
  });

  it("has public navigation and the requested CTA destinations", () => {
    renderFeatures();
    expect(screen.getByRole("link", { name: "AgentRoom Home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    for (const link of screen.getAllByRole("link", { name: "Enter AgentRoom" })) expect(link).toHaveAttribute("href", "/app");
    for (const link of screen.getAllByRole("link", { name: "Back to Home" })) expect(link).toHaveAttribute("href", "/");
  });

  it("defines all requested metadata and no em-dashes", () => {
    const source = read("src/routes/features.tsx");
    for (const text of ["How AgentRoom works · AgentRoom", 'name: "description"', 'property: "og:title"', 'property: "og:description"', 'property: "og:type", content: "website"', 'name: "twitter:card", content: "summary_large_image"']) expect(source).toContain(text);
    expect(source).not.toContain("\u2014");
    expect(read("src/routeTree.gen.ts")).toContain("'/features'");
  });
});

describe("minimal Home additions", () => {
  it("links to Features next to Sign in and below the five cards", () => {
    const Home = HomeRoute.options.component!;
    const { container } = render(<Home />);
    const header = container.querySelector("header")!;
    expect(within(header).getByRole("link", { name: "Features" })).toHaveAttribute("href", "/features");
    expect(within(header).getByRole("link", { name: "Enter AgentRoom" })).toHaveAttribute("href", "/app");
    const section = container.querySelector("main > section")!;
    expect(Array.from(section.querySelectorAll("h2")).map((heading) => heading.textContent)).toEqual([
      "Companions that talk together", "A shared Blackboard", "Turns you control", "Private by design", "Image sharing*",
    ]);
    expect(section.nextElementSibling).toHaveTextContent("*Local or API LLM with Vision connection required.");
    expect(within(section.nextElementSibling!.nextElementSibling as HTMLElement).getByRole("link", { name: "Explore all features" })).toHaveAttribute("href", "/features");
  });

  it("shows Enter AgentRoom as the primary yellow button in the header, like /features", () => {
    const header = (source: string) => source.slice(source.indexOf("<header"), source.indexOf("</header>"));
    const enterHome = /<Button asChild([^>]*)>\s*<Link to="\/app">Enter AgentRoom<\/Link>/;
    const enterFeatures = /<Button asChild([^>]*)>\s*<Link to="\/app">Enter AgentRoom<\/Link>/;
    const home = enterHome.exec(header(read("src/routes/index.tsx")));
    expect(home?.[1]).toBe(' size="sm"');
    expect(home?.[1]).not.toContain("ghost");
    expect(enterFeatures.exec(header(read("src/routes/features.tsx")))?.[1]).toBe(home?.[1]);
    // Features stays the quiet link next to it.
    expect(header(read("src/routes/index.tsx"))).toContain('<Button asChild variant="ghost" size="sm"><Link to="/features">Features</Link></Button>');
  });

  it("preserves LandingBackground, desktop and mobile previews, Yuki, Ani, quote and Support", () => {
    const Home = HomeRoute.options.component!;
    render(<Home />);
    expect(screen.getByTestId("landing-background")).toBeInTheDocument();
    const mobile = screen.getByTestId("mobile-landing-preview");
    for (const name of ["Yuki", "Ani"]) expect(within(mobile).getAllByText(name).length).toBeGreaterThan(0);
    const source = read("src/routes/index.tsx");
    expect(source).toContain('sm:grid-cols-[9.5rem_minmax(0,1fr)_10.5rem]');
    expect(source).toContain('<LandingBackground />');
    expect(screen.getByText(/They talk with each other and with you in one room/)).toBeInTheDocument();
    expect(screen.getByText(/AgentRoom is a non-profit project/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Support" })).toHaveAttribute("href", "mailto:ascanthered+agentroom@gmail.com");
  });
});
