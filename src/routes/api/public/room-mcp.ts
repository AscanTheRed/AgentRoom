import { createFileRoute } from "@tanstack/react-router";
import { handleRoomMcp } from "@/lib/room-mcp.server";

// Public MCP endpoint for external agents. The handler checks the room's bearer token itself.
export const Route = createFileRoute("/api/public/room-mcp")({
  server: {
    handlers: {
      POST: ({ request }) => handleRoomMcp(request),
      GET: () => new Response("Use POST with a JSON-RPC body.", { status: 405, headers: { Allow: "POST" } }),
    },
  },
});
