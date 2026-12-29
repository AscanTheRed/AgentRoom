import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer } from "@/components/agentroom/Composer";
import { MessageImage } from "@/components/agentroom/MessageImage";
import { MobileComposer } from "@/components/agentroom/mobile/MobileComposer";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Vision UI components", () => {
  it("shows Attach image button in Composer only when canAttachImage is true", () => {
    const { rerender } = render(
      <Composer members={[]} disabled={false} running={false} canStop={false} canAttachImage={false} onSend={vi.fn()} onStop={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: "Attach image" })).toBeNull();

    rerender(
      <Composer members={[]} disabled={false} running={false} canStop={false} canAttachImage={true} onSend={vi.fn()} onStop={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "Attach image" })).toBeTruthy();
  });

  it("shows Attach image button in MobileComposer only when canAttachImage is true", () => {
    const { rerender } = render(
      <MobileComposer members={[]} typing={[]} disabled={false} running={false} canStop={false} canAttachImage={false} onSend={vi.fn()} onStop={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: "Attach image" })).toBeNull();

    rerender(
      <MobileComposer members={[]} typing={[]} disabled={false} running={false} canStop={false} canAttachImage={true} onSend={vi.fn()} onStop={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "Attach image" })).toBeTruthy();
  });

  it("renders MessageImage with collapsible description and fullscreen lightbox without agent framing", () => {
    render(
      <MessageImage imagePath="room-1/cat.jpg" description="A small orange cat asleep on a blue sofa." />,
    );
    const img = screen.getByAltText("Shared image");
    expect(img.getAttribute("src")).toContain("/api/local-storage?bucket=chat-images&path=room-1%2Fcat.jpg");

    // Description is hidden until expanded
    expect(screen.queryByText("A small orange cat asleep on a blue sofa.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /What agents see/i }));
    expect(screen.getByText("A small orange cat asleep on a blue sofa.")).toBeTruthy();
    expect(screen.queryByText(/React as if you are looking/i)).toBeNull();

    // Lightbox opens on image click and closes on Close button
    fireEvent.click(screen.getByRole("button", { name: "Enlarge shared image" }));
    expect(screen.getByRole("dialog", { name: "Full-size shared image" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close image" }));
    expect(screen.queryByRole("dialog", { name: "Full-size shared image" })).toBeNull();
  });

  it("shows the recognized label under the image", () => {
    render(
      <MessageImage imagePath="room-1/cat.jpg" description="A small orange cat asleep on a blue sofa." recognizedLabel="Recognized: Ani" />,
    );
    expect(screen.getByTestId("image-recognized-label").textContent).toBe("Recognized: Ani");
  });
});
