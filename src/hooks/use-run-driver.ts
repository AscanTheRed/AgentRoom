import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { runNextTurn } from "@/lib/rooms.functions";

const WAIT_MS = 4_000;
const ERROR_WAIT_MS = 15_000;
/** A Sequential run is waiting for an incoming agent to post: ask again almost at once. */
const EXTERNAL_WAIT_MS = 500;
/** Matches PARALLEL_LANES on the server: replies of a parallel run requested at once. */
const PARALLEL_REQUESTS = 3;

/**
 * Drives an agent run from the open room: asks the server for one reply at a time until the
 * run is over. Each reply lives inside its own request, so a slow one is not cut off. If
 * another member's room is already producing a reply, this one waits and asks again. While a
 * Sequential run waits for an incoming agent (webhook or listening), the request itself stays
 * open on the server, so the loop keeps asking until that agent posts or its 60 seconds pass.
 */
export function useRunDriver(roomId: string, run: { id: string; parallel: boolean } | null): void {
  const next = useServerFn(runNextTurn);
  const queryClient = useQueryClient();
  const runId = run?.id ?? null;
  const requests = run?.parallel ? PARALLEL_REQUESTS : 1;

  useEffect(() => {
    if (!runId) return;
    let live = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const pause = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          resolve();
        }, ms);
        timers.add(timer);
      });
    const lane = async () => {
      while (live) {
        let state: "ran" | "waiting" | "external" | "finished" | "error";
        try {
          state = (await next({ data: { runId } })).state;
        } catch {
          state = "error";
        }
        if (!live) return;
        if (state === "finished") {
          void queryClient.invalidateQueries({ queryKey: ["run", roomId] });
          return;
        }
        if (state !== "ran") await pause(state === "error" ? ERROR_WAIT_MS : state === "external" ? EXTERNAL_WAIT_MS : WAIT_MS);
      }
    };
    for (let i = 0; i < requests; i++) void lane();
    return () => {
      live = false;
      for (const timer of timers) clearTimeout(timer);
    };
  }, [next, queryClient, requests, roomId, runId]);
}
