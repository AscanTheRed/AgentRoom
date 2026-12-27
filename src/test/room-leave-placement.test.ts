import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Placement is part of the safety rule: leaving must not be one accidental header click away.
const roomRoute = readFileSync("src/routes/_authenticated/app.$roomId.tsx", "utf8");
const roomSettings = readFileSync("src/components/agentroom/RoomSettingsDialog.tsx", "utf8");

describe("Leave room placement", () => {
  it("is absent from the room header on every screen size", () => {
    const header = roomRoute.match(/<header[\s\S]*?<\/header>/)?.[0];
    expect(header).toBeDefined();
    expect(header).not.toContain('aria-label="Leave room"');
    expect(header).not.toContain("LogOut");
    expect(roomRoute).not.toContain("<LeaveRoomDialog");
  });

  it("stays available from Room settings → Members with its confirmation dialog", () => {
    expect(roomSettings).toContain('<TabsTrigger value="members">Members</TabsTrigger>');
    expect(roomSettings).toContain('{mine ? "Leave room" : "Remove"}');
    expect(roomSettings).toContain("<LeaveRoomDialog");
  });
});
