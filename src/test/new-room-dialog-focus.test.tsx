import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewRoomDialog } from "@/components/agentroom/NewRoomDialog";
import { SummaryDialog } from "@/components/agentroom/SummaryDialog";

const { mutate, reset } = vi.hoisted(() => ({ mutate: vi.fn(), reset: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutate, reset, isPending: false, data: undefined, error: null }),
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useSuspenseQuery: () => ({
    data: [
      { id: "agent-1", name: "Yuki", avatar_url: "preset:yuki", role: "companion", connector: "mcp_remote" },
      { id: "agent-2", name: "Grok", avatar_url: "preset:grokbot", role: "advisor", connector: "openai_compatible" },
    ],
  }),
}));
vi.mock("@/lib/queries", () => ({ agentsQuery: () => ({ queryKey: ["agents"] }) }));
vi.mock("@/lib/rooms.functions", () => ({ createRoom: vi.fn() }));
vi.mock("@/components/agentroom/shell-context", () => ({ useShell: () => ({ openAgentDialog: vi.fn() }) }));
vi.mock("@/components/agentroom/RoomIcon", () => ({ RoomIconField: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("dialog opening focus", () => {
  it("focuses the Room name input without opening the Room type help", async () => {
    const onOpenChange = vi.fn();
    const view = render(<NewRoomDialog open={false} onOpenChange={onOpenChange} />);
    expect(document.getElementById("room-name")).not.toBeInTheDocument();

    view.rerender(<NewRoomDialog open onOpenChange={onOpenChange} />);

    const nameInput = document.getElementById("room-name");
    expect(nameInput).toBeInTheDocument();
    await waitFor(() => expect(nameInput).toHaveFocus());
    expect(screen.getByRole("button", { name: "Help: Room type" })).not.toHaveFocus();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("keeps focus inside Summary without opening its help", async () => {
    const onOpenChange = vi.fn();
    const generate = vi.fn();
    const view = render(
      <SummaryDialog open={false} onOpenChange={onOpenChange} title="Room summary" filename={() => "summary.txt"} generate={generate} />,
    );

    view.rerender(<SummaryDialog open onOpenChange={onOpenChange} title="Room summary" filename={() => "summary.txt"} generate={generate} />);

    const dialog = screen.getByRole("dialog", { name: "Room summary" });
    await waitFor(() => expect(dialog).toHaveFocus());
    expect(screen.getByRole("button", { name: "Help: Summary" })).not.toHaveFocus();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
