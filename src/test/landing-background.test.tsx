import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LandingBackground } from "@/components/agentroom/LandingBackground";

describe("landing background playback", () => {
  let motion: EventTarget & { matches: boolean };
  let connection: EventTarget & { saveData: boolean; effectiveType: string };
  let play: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    motion = Object.assign(new EventTarget(), { matches: false });
    connection = Object.assign(new EventTarget(), { saveData: false, effectiveType: "4g" });
    vi.spyOn(window, "matchMedia").mockReturnValue(motion as unknown as MediaQueryList);
    Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("probably");
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, "connection");
  });

  it("sets muted before playing, prefers WebM, and supports user pause/resume", async () => {
    play.mockImplementation(function (this: HTMLVideoElement) {
      expect(this.muted).toBe(true);
      return Promise.resolve();
    });
    render(<LandingBackground />);
    const video = screen.getByTestId("landing-background-video");
    expect([...video.querySelectorAll("source")].map((source) => source.getAttribute("src"))).toEqual([
      "/videos/hero-blue-star.webm", "/videos/hero-blue-star.mp4",
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Pause background animation" }));
    expect(screen.getByRole("button", { name: "Play background animation" })).toBeInTheDocument();
    const calls = play.mock.calls.length;
    fireEvent(document, new Event("visibilitychange"));
    expect(play).toHaveBeenCalledTimes(calls);
    fireEvent.click(screen.getByRole("button", { name: "Play background animation" }));
    await screen.findByRole("button", { name: "Pause background animation" });
    expect(play.mock.calls.length).toBe(calls + 1);
  });

  it("keeps the image and hides the video on autoplay rejection", async () => {
    play.mockRejectedValue(new Error("autoplay blocked"));
    const { container } = render(<LandingBackground />);
    await waitFor(() => expect(container.querySelectorAll("source")).toHaveLength(0));
    expect(screen.getByTestId("landing-background-video")).toHaveStyle({ opacity: "0" });
    expect(container.querySelector("img")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("loads no sources for reduced motion and reacts to preference changes", async () => {
    motion.matches = true;
    render(<LandingBackground />);
    expect(screen.getByTestId("landing-background-video").querySelectorAll("source")).toHaveLength(0);
    expect(play).not.toHaveBeenCalled();
    act(() => { motion.matches = false; motion.dispatchEvent(new Event("change")); });
    await screen.findByRole("button", { name: "Pause background animation" });
    act(() => { motion.matches = true; motion.dispatchEvent(new Event("change")); });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByTestId("landing-background-video").querySelectorAll("source")).toHaveLength(0);
  });

  it.each(["saveData", "slow-2g", "2g"])("loads no video for %s", (mode) => {
    connection.saveData = mode === "saveData";
    connection.effectiveType = mode;
    render(<LandingBackground />);
    expect(screen.getByTestId("landing-background-video").querySelectorAll("source")).toHaveLength(0);
    expect(play).not.toHaveBeenCalled();
  });

  it("only includes supported formats", async () => {
    vi.mocked(HTMLMediaElement.prototype.canPlayType).mockImplementation((type) => type.includes("mp4") ? "probably" : "");
    render(<LandingBackground />);
    await screen.findByRole("button", { name: "Pause background animation" });
    expect(screen.getByTestId("landing-background-video").querySelectorAll("source")).toHaveLength(1);
    expect(screen.getByTestId("landing-background-video").querySelector("source")).toHaveAttribute("src", "/videos/hero-blue-star.mp4");
  });

  it("pauses while hidden and resumes when visible", async () => {
    render(<LandingBackground />);
    await screen.findByRole("button", { name: "Pause background animation" });
    const calls = play.mock.calls.length;
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(calls);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    expect(play).toHaveBeenCalledTimes(calls + 1);
  });
});