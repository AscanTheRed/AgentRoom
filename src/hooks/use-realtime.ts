import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

interface LocalDbEvent {
  table: string;
  action: string;
  roomId?: string;
}

export function useRoomRealtime(roomId: string | undefined) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!roomId || typeof EventSource === "undefined") return;

    const es = new EventSource(`/api/local-events?roomId=${encodeURIComponent(roomId)}`);

    es.onmessage = (msg) => {
      try {
        const ev = JSON.parse(msg.data) as LocalDbEvent;
        switch (ev.table) {
          case "messages":
            void qc.invalidateQueries({ queryKey: ["messages", roomId] });
            void qc.invalidateQueries({ queryKey: ["rooms"] });
            break;
          case "room_members":
          case "profiles":
            void qc.invalidateQueries({ queryKey: ["members", roomId] });
            void qc.invalidateQueries({ queryKey: ["room", roomId] });
            void qc.invalidateQueries({ queryKey: ["rooms"] });
            break;
          case "blackboard_notes":
            void qc.invalidateQueries({ queryKey: ["notes", roomId] });
            break;
          case "room_runs":
            void qc.invalidateQueries({ queryKey: ["run", roomId] });
            break;
          case "room_rounds":
            void qc.invalidateQueries({ queryKey: ["round", roomId] });
            break;
          case "rooms":
            void qc.invalidateQueries({ queryKey: ["room", roomId] });
            void qc.invalidateQueries({ queryKey: ["rooms"] });
            break;
          case "room_invites":
            void qc.invalidateQueries({ queryKey: ["invites", roomId] });
            break;
          case "room_mcp_tokens":
            void qc.invalidateQueries({ queryKey: ["tokens", roomId] });
            break;
          default:
            // RPCs or other mutations that may affect room state
            if (ev.action === "rpc") {
              void qc.invalidateQueries({ queryKey: ["messages", roomId] });
              void qc.invalidateQueries({ queryKey: ["run", roomId] });
              void qc.invalidateQueries({ queryKey: ["round", roomId] });
              void qc.invalidateQueries({ queryKey: ["members", roomId] });
            }
            break;
        }
      } catch {
        // Ignore malformed SSE payload
      }
    };

    return () => {
      es.close();
    };
  }, [roomId, qc]);
}

export function useSidebarRealtime() {
  const qc = useQueryClient();

  useEffect(() => {
    if (typeof EventSource === "undefined") return;

    const es = new EventSource("/api/local-events");

    es.onmessage = (msg) => {
      try {
        const ev = JSON.parse(msg.data) as LocalDbEvent;
        if (ev.table === "rooms" || ev.table === "room_members" || ev.table === "messages" || ev.table === "room_reads") {
          void qc.invalidateQueries({ queryKey: ["rooms"] });
        } else if (ev.table === "agents" || ev.table === "agent_mcp_tokens") {
          void qc.invalidateQueries({ queryKey: ["agents"] });
        } else if (ev.table === "profiles") {
          void qc.invalidateQueries({ queryKey: ["profile"] });
        } else if (ev.table === "app_settings") {
          void qc.invalidateQueries({ queryKey: ["public-url"] });
        }
      } catch {
        // Ignore malformed SSE payload
      }
    };

    return () => {
      es.close();
    };
  }, [qc]);
}
