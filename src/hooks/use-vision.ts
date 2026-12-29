import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import type { Tables } from "@/integrations/supabase/types";
import { detectAgentVision } from "@/lib/agents.functions";
import { assertLoopbackUrl, describeImageLocal, LOCAL_BROWSER, LOCAL_RUNNERS, readLocalKey } from "@/lib/local-llm";
import { describeRoomImage, getRoomRecognitionCandidates } from "@/lib/rooms.functions";
import type { RecognitionCandidate } from "@/lib/recognition";
import { isLocalLlmAgent, pickVisionDescribers, type VisionAgentCandidate } from "@/lib/vision";
import { detectRunnerVision } from "@/lib/vision-detect";

type Agent = Tables<"agents">;
type Member = Tables<"room_members">;

const DETECT_STALE_MS = 5 * 60_000;
/** An unreachable runner (or an unknown answer) is probed again soon: the user may just have started it. */
export const DETECT_RETRY_MS = 10_000;

function hasUnknownVision(data: Record<string, boolean | null> | undefined): boolean {
  return data !== undefined && Object.values(data).some((v) => v === null);
}

export function useVision({
  roomId,
  ownerId,
  agents,
  members,
}: {
  roomId: string;
  ownerId: string;
  agents: Agent[];
  members: Member[];
}) {
  const detectServer = useServerFn(detectAgentVision);
  const describeServer = useServerFn(describeRoomImage);
  const loadCandidates = useServerFn(getRoomRecognitionCandidates);

  // Agents whose supports_vision is unset (null) and whose runner can be queried for vision support.
  const probeCandidates = useMemo(
    () =>
      agents.filter(
        (a) =>
          a.supports_vision === null &&
          Boolean(a.model?.trim()) &&
          (a.connector === LOCAL_BROWSER || (a.connector === "openai_compatible" && Boolean(a.local_runner))),
      ),
    [agents],
  );

  const probeKey = useMemo(
    () =>
      probeCandidates
        .map((a) => `${a.id}:${a.connector}:${a.local_runner ?? ""}:${a.base_url ?? ""}:${a.model ?? ""}`)
        .join("|"),
    [probeCandidates],
  );

  const { data: detectedMap = {} } = useQuery<Record<string, boolean | null>>({
    queryKey: ["vision-detect", probeKey],
    enabled: probeCandidates.length > 0,
    staleTime: (query) => (hasUnknownVision(query.state.data) ? DETECT_RETRY_MS : DETECT_STALE_MS),
    refetchInterval: (query) => (hasUnknownVision(query.state.data) ? DETECT_RETRY_MS : false),
    retry: false,
    queryFn: async () => {
      const entries = await Promise.all(
        probeCandidates.map(async (agent): Promise<[string, boolean | null]> => {
          try {
            if (agent.connector === LOCAL_BROWSER) {
              if (!agent.base_url?.trim() || !agent.model?.trim()) return [agent.id, false];
              const res = await detectRunnerVision({
                baseUrl: agent.base_url,
                model: agent.model,
                runner: agent.local_runner,
                apiKey: readLocalKey(agent.id),
                urlRule: assertLoopbackUrl,
              });
              return [agent.id, res];
            }
            if (!agent.base_url?.trim() || !agent.model?.trim()) return [agent.id, false];
            const runner = LOCAL_RUNNERS.find((r) => r.id === agent.local_runner)?.id ?? "custom";
            const { vision } = await detectServer({
              data: { agentId: agent.id, baseUrl: agent.base_url, model: agent.model, runner },
            });
            return [agent.id, vision ?? null];
          } catch {
            return [agent.id, null];
          }
        }),
      );
      return Object.fromEntries(entries);
    },
  });

  const seatedAgentIds = useMemo(
    () => new Set(members.filter((m) => m.kind !== "user" && m.enabled && m.agent_id).map((m) => m.agent_id as string)),
    [members],
  );

  const describers = useMemo(() => {
    const autoDetectedVisionIds = new Set(
      Object.entries(detectedMap)
        .filter(([, ok]) => ok)
        .map(([id]) => id),
    );
    const candidates: VisionAgentCandidate[] = agents.map((a) => ({
      id: a.id,
      owner_id: a.owner_id,
      name: a.name,
      connector: a.connector,
      local_runner: a.local_runner,
      base_url: a.base_url,
      model: a.model,
      supports_vision: a.supports_vision,
    }));
    return pickVisionDescribers({ agents: candidates, ownerId, seatedAgentIds, autoDetectedVisionIds });
  }, [agents, detectedMap, ownerId, seatedAgentIds]);

  const describeImage = useCallback(
    async (imageDataUrl: string, userText: string): Promise<{ description: string; recognizedMemberIds: string[] }> => {
      if (describers.length === 0) {
        throw new Error("No vision-capable model is enabled. Turn on Vision on a local or API agent first.");
      }
      let candidates: RecognitionCandidate[] = [];
      try {
        candidates = await loadCandidates({ data: { roomId } });
      } catch {
        candidates = [];
      }
      let lastError: Error | null = null;
      // Never spend API tokens silently after a local model fails: fall back only within the same tier.
      const useLocal = describers.some(isLocalLlmAgent);
      const attempts = useLocal ? describers.filter(isLocalLlmAgent) : describers;
      for (const agent of attempts) {
        try {
          if (agent.connector === LOCAL_BROWSER) {
            if (!agent.base_url?.trim() || !agent.model?.trim()) continue;
            const res = await describeImageLocal({
              baseUrl: agent.base_url,
              model: agent.model,
              apiKey: readLocalKey(agent.id),
              dataUrl: imageDataUrl,
              userText,
              candidates,
            });
            if (res.ok && res.description) return { description: res.description, recognizedMemberIds: res.recognizedMemberIds };
            if (!res.ok) lastError = new Error(res.message);
          } else {
            const { description, recognizedMemberIds } = await describeServer({
              data: { roomId, agentId: agent.id, imageDataUrl, userText },
            });
            if (description) return { description, recognizedMemberIds };
          }
        } catch (err) {
          lastError = err instanceof Error ? err : new Error("Could not describe the image.");
        }
      }
      throw lastError ?? new Error("Could not describe the image. Check that your vision model is running and try again.");
    },
    [describers, describeServer, loadCandidates, roomId],
  );

  return {
    hasVision: describers.length > 0,
    describers,
    describeImage,
  };
}
