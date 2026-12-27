import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, deletion, filters, selected } = vi.hoisted(() => ({
  from: vi.fn(), deletion: vi.fn(), filters: vi.fn(), selected: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/background.server", () => ({ runInBackground: vi.fn() }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn() }));
vi.mock("@/lib/crypto.server", () => ({ randomToken: vi.fn() }));

import { deleteRoom } from "@/lib/rooms.server";

const owner = "owner";
const roomId = "room";
function lookup(data: unknown) {
  const chain = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data }) };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  return chain;
}
function prepare(userId: string, result: { data: unknown; error: unknown } = { data: { id: roomId }, error: null }) {
  const chain = { delete: deletion, eq: filters, select: selected, maybeSingle: vi.fn().mockResolvedValue(result) };
  deletion.mockReturnValue(chain);
  filters.mockReturnValue(chain);
  selected.mockReturnValue(chain);
  from.mockReturnValueOnce(lookup({ id: "membership", display_name: "Member" }))
    .mockReturnValueOnce(lookup({ created_by: owner }));
  if (userId === owner) from.mockReturnValueOnce(chain);
}

describe("confirmed room deletion", () => {
  beforeEach(() => vi.resetAllMocks());

  it("requires explicit confirmation before touching room data", async () => {
    await expect(deleteRoom(owner, roomId, false)).rejects.toThrow("Confirm");
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects a non-owner without deleting anything", async () => {
    prepare("member");
    await expect(deleteRoom("member", roomId, true)).rejects.toThrow("Only the room owner");
    expect(deletion).not.toHaveBeenCalled();
  });

  it("deletes only the owned room, leaving saved agents and connections untouched", async () => {
    prepare(owner);
    await expect(deleteRoom(owner, roomId, true)).resolves.toEqual({ ok: true });
    expect(from.mock.calls.map(([table]) => table)).toEqual(["room_members", "rooms", "rooms"]);
    expect(deletion).toHaveBeenCalledOnce();
    expect(filters.mock.calls).toEqual([["id", roomId], ["created_by", owner]]);
  });

  it("does not report success when deletion fails or the room disappeared", async () => {
    prepare(owner, { data: null, error: { message: "failure" } });
    await expect(deleteRoom(owner, roomId, true)).rejects.toThrow("Could not delete");
  });
});