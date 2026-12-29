// Server-side vision description (for openai_compatible tunnel and API agents),
// server-side vision capability detection, and validated local chat image storage.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadSecrets } from "./agent-secrets.server";
import { resolveLocalStoragePath } from "./local-db/pg-supabase-adapter.server";
import { chatHeaders, type ChatCompletion } from "./openai-chat";
import { DEFAULT_BASE_URL } from "./openai-adapter.server";
import { sameBaseUrl } from "./provider-presets";
import { requireMember } from "./rooms.server";
import { assertPublicHttpsUrl } from "./url-safety";
import {
  buildVisionMessages,
  CHAT_IMAGES_BUCKET,
  cleanVisionDescription,
  extensionForMime,
  parseImageDataUrl,
  SERVER_VISION_TIMEOUT_MS,
  type AllowedImageMime,
} from "./vision";
import { parseRecognition, visionMaxTokens, withRecognitionPrompt } from "./recognition";
import { loadRecognitionCandidates } from "./recognition.server";
import { detectRunnerVision } from "./vision-detect";

/** Validates an uploaded image data URL and writes it into local uploads/chat-images/<roomId>/. */
export function saveChatImage(roomId: string, imageDataUrl: string): { imagePath: string; imageMime: AllowedImageMime } {
  const { bytes, mime } = parseImageDataUrl(imageDataUrl);
  const ext = extensionForMime(mime);
  const imagePath = `${roomId}/${randomUUID()}.${ext}`;
  const filePath = resolveLocalStoragePath(CHAT_IMAGES_BUCKET, imagePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, bytes);
  return { imagePath, imageMime: mime };
}

/** Removes all chat images stored for a deleted room. Best effort: never fails room deletion. */
export function deleteRoomChatImages(roomId: string): void {
  try {
    const roomDir = resolveLocalStoragePath(CHAT_IMAGES_BUCKET, roomId);
    if (fs.existsSync(roomDir)) {
      fs.rmSync(roomDir, { recursive: true, force: true });
    }
  } catch {
    // Best effort cleanup.
  }
}

/** Calls a server-reachable openai_compatible vision LLM (tunnel or cloud API) to describe an image. */
export async function describeImageWithServerAgent(
  userId: string,
  input: { roomId: string; agentId: string; imageDataUrl: string; userText?: string | undefined },
): Promise<{ description: string; recognizedMemberIds: string[] }> {
  await requireMember(input.roomId, userId);
  const { bytes, mime } = parseImageDataUrl(input.imageDataUrl);
  const { data: room } = await supabaseAdmin.from("rooms").select("created_by").eq("id", input.roomId).maybeSingle();
  if (!room) throw new Error("Room not found.");

  const { data: agent } = await supabaseAdmin
    .from("agents")
    .select("id, owner_id, connector, base_url, model, supports_vision")
    .eq("id", input.agentId)
    .maybeSingle();
  if (!agent || (agent.owner_id !== userId && agent.owner_id !== room.created_by)) {
    throw new Error("Vision agent not found.");
  }
  if (agent.connector !== "openai_compatible" || !agent.model?.trim()) {
    throw new Error("This agent cannot describe images from the server.");
  }
  if (agent.supports_vision === false) {
    throw new Error("Vision is disabled on this agent.");
  }

  const base = assertPublicHttpsUrl(agent.base_url || DEFAULT_BASE_URL, "Base URL").toString().replace(/\/+$/, "");
  const secrets = await loadSecrets(agent.id);
  const candidates = await loadRecognitionCandidates(input.roomId);
  const canonicalDataUrl = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

  let response: Response;
  try {
    response = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: chatHeaders(secrets.apiKey),
      body: JSON.stringify({
        model: agent.model,
        messages: withRecognitionPrompt(buildVisionMessages(canonicalDataUrl, input.userText), candidates),
        max_tokens: visionMaxTokens(candidates),
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(SERVER_VISION_TIMEOUT_MS),
    });
  } catch {
    throw new Error("The vision model did not respond in time.");
  }

  if (response.status === 401 || response.status === 403) {
    throw new Error("The vision model rejected the API key.");
  }
  const payload = (await response.json().catch(() => null)) as ChatCompletion | null;
  if (!response.ok) {
    throw new Error(payload?.error?.message ?? `The vision model answered ${response.status}.`);
  }
  const raw = payload?.choices?.[0]?.message?.content ?? "";
  const parsed = parseRecognition(raw, candidates);
  const description = cleanVisionDescription(parsed.text);
  if (!description) {
    throw new Error("The vision model returned an empty description.");
  }
  return { description, recognizedMemberIds: parsed.recognizedMemberIds };
}

/** Server-side vision capability detection for openai_compatible (tunnel / API) agents. */
export async function detectServerAgentVision(
  userId: string,
  input: {
    baseUrl: string;
    model: string;
    runner?: string | null | undefined;
    apiKey?: string | undefined;
    agentId?: string | undefined;
  },
): Promise<{ vision: boolean | null }> {
  let apiKey = input.apiKey?.trim() ?? "";
  if (!apiKey && input.agentId) {
    const { data: agent } = await supabaseAdmin
      .from("agents")
      .select("id, connector, base_url")
      .eq("id", input.agentId)
      .eq("owner_id", userId)
      .maybeSingle();
    if (agent && agent.connector === "openai_compatible" && sameBaseUrl(agent.base_url, input.baseUrl)) {
      apiKey = (await loadSecrets(agent.id)).apiKey ?? "";
    }
  }
  const vision = await detectRunnerVision({
    baseUrl: input.baseUrl,
    model: input.model,
    runner: input.runner,
    apiKey,
    urlRule: assertPublicHttpsUrl,
  });
  return { vision };
}
