import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, upsertBlackboardNote } = vi.hoisted(() => ({ from: vi.fn(), upsertBlackboardNote: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@/lib/background.server", () => ({ runInBackground: vi.fn() }));
vi.mock("@/lib/webhooks.server", () => ({ dispatchRoomWebhooks: vi.fn() }));
vi.mock("@/lib/crypto.server", () => ({ sha256Hex: vi.fn(), randomToken: vi.fn() }));
vi.mock("@/lib/orchestrator.server", () => ({ runOrchestration: vi.fn(), upsertBlackboardNote }));

import { callTool, TOOLS, type Caller } from "@/lib/room-mcp.server";
import {
  asksForBlackboardNote,
  buildRemoteDeltaPrompt,
  extractBlackboardNote,
  namesAgent,
  REMOTE_BLACKBOARD_HINT,
  remoteBlackboardRequested,
} from "@/lib/turns";
import { updateRoomSettings } from "@/lib/rooms.server";

const roomId = "11111111-1111-4111-8111-111111111111";

function lookup(data: unknown) {
  const chain = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data }) };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  return chain;
}

describe("room MCP write_blackboard is open to every role", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    upsertBlackboardNote.mockResolvedValue("note-1");
  });

  it.each(["specialist", "companion", "advisor", null])("lets a per-room token with role %s write a note under its own name", async (role) => {
    const caller: Caller = { type: "room", tokenId: "token-1", roomId, memberId: "seat-1", name: "Claude", role, sponsorId: "human-1" };
    await expect(callTool(caller, "write_blackboard", { title: "Plan", body: "Step one" })).resolves.toEqual({ saved: true, id: "note-1" });
    expect(upsertBlackboardNote).toHaveBeenCalledWith(roomId, "seat-1", "Claude", "Plan", "Step one");
  });

  it("lets a reusable external agent that is a Specialist write in a room it is an enabled member of", async () => {
    const seats = { select: vi.fn(), eq: vi.fn(), then: (resolve: (v: unknown) => void) => resolve({ data: [{ id: "seat-9", room_id: roomId }] }) };
    seats.select.mockReturnValue(seats);
    seats.eq.mockReturnValue(seats);
    from.mockReturnValueOnce(seats);
    const caller: Caller = { type: "agent", agentId: "agent-1", name: "Echo", role: "specialist", sponsorId: "human-1" };
    await expect(callTool(caller, "write_blackboard", { title: "Plan", body: "Step one" })).resolves.toEqual({ saved: true, id: "note-1" });
    expect(upsertBlackboardNote).toHaveBeenCalledWith(roomId, "seat-9", "Echo", "Plan", "Step one");
  });

  it("still refuses a room the token was not created for", async () => {
    const caller: Caller = { type: "room", tokenId: "token-1", roomId, memberId: "seat-1", name: "Claude", role: "specialist", sponsorId: "human-1" };
    await expect(callTool(caller, "write_blackboard", { title: "Plan", body: "x", room_id: "22222222-2222-4222-8222-222222222222" })).rejects.toThrow();
    expect(upsertBlackboardNote).not.toHaveBeenCalled();
  });

  it("no longer describes the tool as Advisor-only", () => {
    const tool = TOOLS.find((t) => t.name === "write_blackboard");
    expect(tool?.description).not.toMatch(/advisor/i);
    expect(tool?.description).toMatch(/any agent/i);
  });
});

describe("spotting a request to write on the Blackboard", () => {
  it.each([
    "write on the blackboard",
    "Yuki, write that in the blackboard please",
    "Pin this summary to the Blackboard",
    "can you add the three rules to the blackboard?",
    "scrivi sulla lavagna",
    "Ani, metti sulla lavagna il riassunto",
    "appunta sulla lavagna questa regola",
    "Aggiungi alla lavagna i punti principali",
    "scrivilo sulla lavagna",
  ])("recognises %s", (text) => {
    expect(asksForBlackboardNote(text)).toBe(true);
  });

  it.each([
    "what is on the blackboard?",
    "thanks, nice note",
    "I love the blackboard feature",
    "cosa c'è sulla lavagna?",
    "don't write on the blackboard",
    "did you add that to the blackboard?",
    "non scrivere sulla lavagna",
    "Write me a poem. The blackboard is empty.",
  ])("ignores %s", (text) => {
    expect(asksForBlackboardNote(text)).toBe(false);
  });

  it("matches an agent's name as a whole word only", () => {
    expect(namesAgent("Ani, scrivi sulla lavagna", "Ani")).toBe(true);
    expect(namesAgent("@yuki write on the blackboard", "Yuki")).toBe(true);
    expect(namesAgent("the animals write on the blackboard", "Ani")).toBe(false);
  });
});

describe("when a remote agent pins a note", () => {
  const ask = { senderKind: "user", body: "write the plan on the blackboard", mentionMemberIds: [] as string[] };
  const others = [{ id: "m-ani", name: "Ani" }, { id: "m-bot", name: "Yuki Bot" }];
  const base = { memberId: "m-yuki", agentName: "Yuki", otherAgents: others, onlyPlanned: false, alreadyAnswered: false };

  it("pins when the agent is @mentioned, named, or the only one answering", () => {
    expect(remoteBlackboardRequested({ ...base, trigger: { ...ask, mentionMemberIds: ["m-yuki"] } })).toBe(true);
    expect(remoteBlackboardRequested({ ...base, trigger: { ...ask, body: "Yuki, scrivi sulla lavagna il piano" } })).toBe(true);
    expect(remoteBlackboardRequested({ ...base, trigger: ask, onlyPlanned: true })).toBe(true);
    expect(remoteBlackboardRequested({ ...base, otherAgents: [], trigger: ask, onlyPlanned: true })).toBe(true); // 1:1 room
  });

  it("does not pin for an agent the request was not addressed to", () => {
    expect(remoteBlackboardRequested({ ...base, trigger: ask })).toBe(false);
    expect(remoteBlackboardRequested({ ...base, trigger: { ...ask, mentionMemberIds: ["m-ani"] } })).toBe(false);
  });

  it("does not pin when the request names or @mentions another agent, even if this one is the only one answering", () => {
    expect(remoteBlackboardRequested({ ...base, onlyPlanned: true, trigger: { ...ask, mentionMemberIds: ["m-bot"], body: "@Yuki Bot write the summary on the blackboard" } })).toBe(false);
    expect(remoteBlackboardRequested({ ...base, onlyPlanned: true, trigger: { ...ask, body: "Ani, metti sulla lavagna il riassunto" } })).toBe(false);
    expect(remoteBlackboardRequested({ ...base, onlyPlanned: true, trigger: { ...ask, body: "Yuki Bot, write the summary on the blackboard" } })).toBe(false);
  });

  it("never pins in a run started by an agent's message", () => {
    expect(remoteBlackboardRequested({ ...base, onlyPlanned: true, trigger: { ...ask, senderKind: "external", mentionMemberIds: ["m-yuki"] } })).toBe(false);
    expect(remoteBlackboardRequested({ ...base, onlyPlanned: true, trigger: { ...ask, senderKind: "agent" } })).toBe(false);
  });

  it("never pins an ordinary reply, a reply with no starting message, or a second reply to the same request", () => {
    expect(remoteBlackboardRequested({ ...base, onlyPlanned: true, trigger: { ...ask, body: "how are you?", mentionMemberIds: ["m-yuki"] } })).toBe(false);
    expect(remoteBlackboardRequested({ ...base, onlyPlanned: true, trigger: null })).toBe(false);
    expect(remoteBlackboardRequested({ ...base, onlyPlanned: true, trigger: ask, alreadyAnswered: true })).toBe(false);
  });

  it("adds exactly one short line to the prompt, and only when asked", () => {
    const input = { roomName: "Lab", hasSpoken: false, messages: [{ sender_name: "Gin", body: "write on the blackboard" }] };
    expect(buildRemoteDeltaPrompt(input)).toBe("[Room: Lab]\nGin: write on the blackboard");
    const asked = buildRemoteDeltaPrompt({ ...input, blackboardRequested: true }).split("\n");
    expect(asked).toEqual(["[Room: Lab]", "Gin: write on the blackboard", REMOTE_BLACKBOARD_HINT]);
    expect(REMOTE_BLACKBOARD_HINT.length).toBeLessThan(120);
    expect(REMOTE_BLACKBOARD_HINT).toContain("@blackboard: Title");
  });
});

describe("reading the note out of a remote agent's reply", () => {
  it("takes the title and body from the marker and strips it from the chat message", () => {
    expect(extractBlackboardNote("Done! [BLACKBOARD: Launch plan]\n1. Build\n2. Ship\n[/BLACKBOARD] Anything else?", "Yuki")).toEqual({
      title: "Launch plan",
      body: "1. Build\n2. Ship",
      chat: "Done!  Anything else?",
    });
  });

  it("keeps the note body as the chat message when stripping leaves nothing", () => {
    expect(extractBlackboardNote("[blackboard: Rules]Be kind.[/blackboard]", "Yuki")).toEqual({ title: "Rules", body: "Be kind.", chat: "Be kind." });
  });

  it("falls back to the agent's name when the marker has no title, and copes with a missing end marker", () => {
    expect(extractBlackboardNote("[BLACKBOARD: ]Be kind.[/BLACKBOARD]", "Yuki")?.title).toBe("Yuki's note");
    expect(extractBlackboardNote("Sure. [BLACKBOARD: Rules] Be kind.", "Yuki")).toEqual({ title: "Rules", body: "Be kind.", chat: "Sure." });
  });

  it("pins the whole reply when there is no marker", () => {
    expect(extractBlackboardNote("  Be kind to each other.  ", "Yuki")).toEqual({ title: "Yuki's note", body: "Be kind to each other.", chat: "Be kind to each other." });
    expect(extractBlackboardNote("## House rules\nBe kind.\nBe brief.", "Ani")).toEqual({
      title: "House rules",
      body: "## House rules\nBe kind.\nBe brief.",
      chat: "## House rules\nBe kind.\nBe brief.",
    });
  });

  it("pins nothing for an empty reply", () => {
    expect(extractBlackboardNote("   ", "Yuki")).toBeNull();
    expect(extractBlackboardNote("[BLACKBOARD: Empty][/BLACKBOARD]", "Yuki")).toBeNull();
  });
});

describe("renaming a room is owner-only", () => {
  beforeEach(() => vi.resetAllMocks());

  it("refuses a member who is not the owner and changes nothing", async () => {
    const update = vi.fn();
    from.mockReturnValueOnce(lookup({ id: "membership", display_name: "Member" })).mockReturnValueOnce(lookup({ created_by: "owner" }));
    from.mockReturnValue({ update });
    await expect(updateRoomSettings("member", roomId, { name: "Hijacked" })).rejects.toThrow("Only the room owner");
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses someone who is not in the room at all", async () => {
    from.mockReturnValueOnce(lookup(null));
    await expect(updateRoomSettings("stranger", roomId, { name: "Hijacked" })).rejects.toThrow("not a member");
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("lets the owner rename their own room", async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({ eq });
    from.mockReturnValueOnce(lookup({ id: "membership", display_name: "Owner" })).mockReturnValueOnce(lookup({ created_by: "owner" })).mockReturnValueOnce({ update });
    await expect(updateRoomSettings("owner", roomId, { name: "New name" })).resolves.toEqual({ ok: true });
    expect(update).toHaveBeenCalledWith({ name: "New name" });
    expect(eq).toHaveBeenCalledWith("id", roomId);
  });
});
