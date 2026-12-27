import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { answerLocalTurn, LOCAL_BROWSER, pickLocalSpeakers, readLocalKey } from "@/lib/local-llm";
import { agentsQuery } from "@/lib/queries";
import { claimLocalTurns, getLocalAutoRequest, submitLocalTurn } from "@/lib/rooms.functions";

/** How often the open room asks whether one of this person's Local LLM agents has a turn waiting. */
const POLL_MS = 1_500;
const ERROR_POLL_MS = 8_000;
/** After localhost could not be reached, this browser lets the server pick the speakers for a while. */
const AUTO_RETRY_MS = 2 * 60_000;

/** The ids of the signed-in person's "Direct from this browser" Local LLM agents. */
function useOwnLocalAgentIds(): Set<string> {
  const { data: agents } = useQuery(agentsQuery());
  return useMemo(() => new Set((agents ?? []).filter((a) => a.connector === LOCAL_BROWSER).map((a) => a.id)), [agents]);
}

/**
 * While a room is open and its agents are replying, takes the turns waiting for this person's
 * own Local LLM agents, asks the model on this PC and reports the reply (or that localhost is
 * unreachable) back. Does nothing unless such an agent sits enabled in the room, so a browser
 * that owns none never asks.
 */
export function useLocalTurns(roomId: string, members: readonly { agent_id: string | null; enabled: boolean }[], active: boolean): void {
  const claim = useServerFn(claimLocalTurns);
  const submit = useServerFn(submitLocalTurn);
  const own = useOwnLocalAgentIds();
  const seated = members.some((m) => m.enabled && m.agent_id !== null && own.has(m.agent_id));
  const enabled = active && seated;

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let wait = POLL_MS;
      try {
        const turns = await claim({ data: { roomId } });
        // Each turn is answered on its own, so a slow model never holds up the next look.
        for (const turn of turns) {
          void answerLocalTurn(turn, { apiKey: readLocalKey(turn.agentId) })
            .then((report) => submit({ data: report }))
            .catch(() => undefined);
        }
      } catch {
        wait = ERROR_POLL_MS;
      }
      if (live) timer = setTimeout(() => void tick(), wait);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [claim, enabled, roomId, submit]);
}

/**
 * ✨ Natural with a Local LLM orchestrator: returns a function that, for a message this person
 * just sent, asks the model on this PC who should reply and gives back the chosen member ids.
 * Undefined in every other case (another turn mode, no Local LLM agent of their own, the server
 * decides, localhost unreachable or slow, an answer that is not the expected JSON): the server
 * then plans the turn itself (a Sequential fallback when this agent is the room's chosen
 * orchestrator), so the room never waits on this PC.
 */
export function useLocalOrchestrator(roomId: string, turnMode: string): (messageId: string) => Promise<string[] | undefined> {
  const request = useServerFn(getLocalAutoRequest);
  const own = useOwnLocalAgentIds();
  const state = useRef({ turnMode, hasLocal: own.size > 0, failedAt: 0 });
  state.current.turnMode = turnMode;
  state.current.hasLocal = own.size > 0;
  return useCallback(
    async (messageId: string) => {
      const now = Date.now();
      if (state.current.turnMode !== "auto" || !state.current.hasLocal || now - state.current.failedAt < AUTO_RETRY_MS) return undefined;
      try {
        const wanted = await request({ data: { roomId, messageId } });
        if (!wanted) return undefined;
        const picks = await pickLocalSpeakers(wanted, { apiKey: readLocalKey(wanted.agentId) });
        if (!picks) state.current.failedAt = Date.now();
        return picks ?? undefined;
      } catch {
        return undefined;
      }
    },
    [request, roomId],
  );
}
