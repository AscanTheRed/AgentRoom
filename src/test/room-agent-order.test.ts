import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const orchestrator = read("src/lib/orchestrator.server.ts");
const agentOnly = read("src/lib/agent-only.server.ts");
const roomsServer = read("src/lib/rooms.server.ts");
const sidebar = read("src/components/agentroom/Sidebar.tsx");
const roomAgents = read("src/components/agentroom/RoomAgents.tsx");
const migration = read("drizzle/migrations/0017_room_agent_sort_order.sql");

describe("room agent order wiring", () => {
  it("orders agent-only rounds by the saved sidebar order", () => {
    expect(agentOnly).toMatch(/\.order\("sort_order", \{ ascending: true, nullsFirst: false \}\)\s*\.order\("created_at", \{ ascending: true \}\)/);
  });

  it("plans runs in the saved room order and shuffles only Parallel rooms", () => {
    expect(orchestrator).toMatch(/\.order\("sort_order", \{ ascending: true, nullsFirst: false \}\)\s*\.order\("created_at", \{ ascending: true \}\)/);
    expect(orchestrator).toContain('room.turn_mode === "parallel" ? (releaseDelays ? byReleaseOrder(eligible, releaseDelays) : shuffled(eligible)) : eligible');
  });

  it("saves the order only for room members, through the server", () => {
    const fn = roomsServer.slice(roomsServer.indexOf("export async function reorderRoomAgents"), roomsServer.indexOf("export async function setMemberEnabled"));
    expect(fn).toContain("await requireMember(roomId, userId);");
    expect(fn).toContain("planAgentOrder(");
    expect(fn).toContain('.neq("kind", "user")');
  });

  it("keeps the existing order and gives the browser no way to write the position", () => {
    expect(migration).toContain("row_number() OVER (PARTITION BY room_id ORDER BY created_at, id) - 1");
    expect(migration).not.toMatch(/GRANT[^;]*sort_order/i);
    expect(migration).not.toMatch(/GRANT\s+UPDATE\s+ON/i);
  });

  it("shows Room Agents inside a room and My Agents elsewhere", () => {
    expect(sidebar).toContain('{activeRoomId ? "Room Agents" : "My Agents"}');
    expect(sidebar).toContain("{activeRoomId && <RoomAgents roomId={activeRoomId} />}");
    expect(roomAgents).toContain('filter((m) => m.kind !== "user")');
    expect(roomAgents).toContain("setActivatorNodeRef");
    expect(roomAgents).toContain('queryKey: ["members", roomId]');
  });
});
