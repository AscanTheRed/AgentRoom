import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { runRoundTurn } from "@/lib/rooms.functions";

const WAIT_MS = 5_000;
const ERROR_WAIT_MS = 20_000;

/**
 * While an agent-only room is open and a round is running, asks for its turns one request at a
 * time, so a slow reply is not cut off. The schedule does the same when nobody has the room open;
 * each turn is handed out once whoever asks.
 */
export function useRoundDriver(roomId: string, roundId: string | null): void {
  const next = useServerFn(runRoundTurn);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!roundId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pause = (ms: number) => new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)));
    const loop = async () => {
      while (live) {
        let state: "ran" | "waiting" | "finished" | "error";
        try {
          state = (await next({ data: { roomId } })).state;
        } catch {
          state = "error";
        }
        if (!live) return;
        void queryClient.invalidateQueries({ queryKey: ["round", roomId] });
        if (state === "finished") return;
        if (state !== "ran") await pause(state === "error" ? ERROR_WAIT_MS : WAIT_MS);
      }
    };
    void loop();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [next, queryClient, roomId, roundId]);
}
