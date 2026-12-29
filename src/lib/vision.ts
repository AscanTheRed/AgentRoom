// Pure, client-safe helpers for image sharing via neutral vision descriptions.
// One pure formatting helper (formatMessageWithImage) is shared by every agent delivery path.

export const ALLOWED_IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIMES)[number];

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_DESCRIPTION_CHARS = 1200;
export const LOCAL_VISION_TIMEOUT_MS = 120_000;
export const SERVER_VISION_TIMEOUT_MS = 90_000;
export const CHAT_IMAGES_BUCKET = "chat-images";

export const IMAGE_REACTION_INSTRUCTION =
  "(React as if you are looking at the image yourself, in your own voice. Don't mention a description or that anyone told you what it shows, and don't invent details that aren't there.)";

export const IMAGE_SYSTEM_INSTRUCTION =
  'When a message includes an image description in parentheses ("... is showing you an image. What you see: ..."), react as if you are looking at the image yourself, in your own voice. Don\'t mention a description or that anyone told you what it shows, and don\'t invent details that aren\'t there.';

export function chatImageUrl(imagePath: string): string {
  const qs = new URLSearchParams({ bucket: CHAT_IMAGES_BUCKET, path: imagePath });
  return `/api/local-storage?${qs.toString()}`;
}

export function extensionForMime(mime: AllowedImageMime): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "jpg";
}

/** Magic-byte MIME detection for JPEG, PNG, WebP, and GIF. Never trusts client headers alone. */
export function detectImageMimeFromBytes(bytes: Uint8Array): AllowedImageMime | null {
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // GIF: GIF87a or GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  return null;
}

/** Parses a data:image/...;base64,... URL into validated bytes and detected MIME. */
export function parseImageDataUrl(dataUrl: string): { bytes: Uint8Array; mime: AllowedImageMime } {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) throw new Error("Unsupported image format. Please attach a JPEG, PNG, WebP or GIF image.");
  const b64 = (match[2] ?? "").replace(/\s+/g, "");
  // Quick upper-bound check before decoding.
  const estimatedBytes = Math.floor((b64.length * 3) / 4);
  if (estimatedBytes === 0 || estimatedBytes > MAX_IMAGE_BYTES + 16) {
    throw new Error("The image is too large (max 8 MB).");
  }
  let bytes: Uint8Array;
  if (typeof Buffer !== "undefined") {
    bytes = new Uint8Array(Buffer.from(b64, "base64"));
  } else {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  }
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error("The image is too large (max 8 MB).");
  }
  const mime = detectImageMimeFromBytes(bytes);
  if (!mime) throw new Error("Unsupported image format. Please attach a JPEG, PNG, WebP or GIF image.");
  return { bytes, mime };
}

/** Index of the latest human message whose image is still current, or -1. Messages are oldest first. */
export function currentHumanImageIndex(messages: readonly { sender_kind?: string | undefined; image_description?: string | null | undefined }[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.sender_kind === "user") return m.image_description?.trim() ? i : -1;
  }
  return -1;
}

/** Neutralizes prompt-structure tags and flattens whitespace so descriptions cannot inject XML delimiters. */
export function neutraliseDescription(text: string): string {
  return text
    .replace(/<\/?(?:transcript|blackboard|owner_instructions|system|assistant|user|instructions|tool_call|tool_response)[^>]*>/gi, "")
    .replace(/[<>]/g, (ch) => (ch === "<" ? "‹" : "›"))
    .replace(/\s+/g, " ")
    .trim();
}

const LEAD_IN_PATTERNS: RegExp[] = [
  /^(?:here(?:'s| is) (?:a |the )?(?:factual |objective |neutral |brief |concise |detailed )?description(?: of (?:this |the )?(?:image|photo|picture|photograph|screenshot))?\s*[:\-–—]\s*)/i,
  /^(?:image description\s*[:\-–—]\s*)/i,
  /^(?:(?:this|the) (?:image|photo|photograph|picture|screenshot|illustration|drawing|artwork) (?:shows|depicts|features|captures|displays|presents|is of|is)\s+)/i,
  /^(?:in (?:this|the) (?:image|photo|photograph|picture|screenshot|illustration|drawing|artwork),?\s+(?:we (?:can )?see|there (?:is|are)|you (?:can )?see)\s+)/i,
  /^(?:in (?:this|the) (?:image|photo|photograph|picture|screenshot|illustration|drawing|artwork),?\s+)/i,
];

/** Cleans a vision model's raw output: strips common lead-ins, flattens whitespace, neutralizes tags, and caps length. */
export function cleanVisionDescription(raw: string): string {
  let text = neutraliseDescription(raw);
  // Strip wrapping quotes if the entire description was quoted.
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  // Strip stacked lead-ins (up to 3 passes).
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const pattern of LEAD_IN_PATTERNS) {
      const next = text.replace(pattern, "").trim();
      if (next !== text) {
        text = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  if (text.length > MAX_DESCRIPTION_CHARS) {
    const slice = text.slice(0, MAX_DESCRIPTION_CHARS);
    const lastPeriod = slice.lastIndexOf(". ");
    if (lastPeriod > MAX_DESCRIPTION_CHARS * 0.6) {
      text = slice.slice(0, lastPeriod + 1).trim();
    } else {
      const lastSpace = slice.lastIndexOf(" ");
      text = `${(lastSpace > 0 ? slice.slice(0, lastSpace) : slice).trim()}…`;
    }
  }
  return text;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function formatImageAttachmentLine(senderName: string, description: string): string {
  const clean = neutraliseDescription(description);
  return `(${oneLine(senderName)} is showing you an image. What you see: ${clean})`;
}

/**
 * Single source of truth for agent-facing formatting of messages that carry an image description.
 * - style "inline": includes "Sender: body" prefix (used by buildRemoteDeltaPrompt for Animates/MCP).
 * - style "body": returns only the message body with appended image line(s) (used by webhooks,
 *   read_room_messages, wait_for_messages, LLM transcript, Natural orchestrator, summaries).
 * - includeInstruction: true ONLY for the message being answered; false for older context.
 */
export function formatMessageWithImage(input: {
  senderName: string;
  body: string;
  imageDescription?: string | null | undefined;
  includeInstruction: boolean;
  style: "inline" | "body";
  /** True only when this recipient was recognized in the image. Never set on shared paths. */
  recognizedSelf?: boolean;
  /** Sentence such as "Ani is in this image." Built per recipient. */
  recognitionSentence?: string;
}): string {
  const desc = input.imageDescription?.trim() ? neutraliseDescription(input.imageDescription) : "";
  const body = input.body;
  const sender = oneLine(input.senderName);
  if (!desc) {
    return input.style === "inline" ? `${sender}: ${body}` : body;
  }
  const clause = input.recognitionSentence ?? (input.recognizedSelf ? "You are in this image." : "");
  const seen = clause ? ` ${clause}` : "";
  const imageLine = `(${sender} is showing you an image.${seen} What you see: ${desc})`;
  const lines: string[] = [];
  if (input.style === "inline") {
    if (body.trim()) lines.push(`${sender}: ${body}`);
    lines.push(imageLine);
  } else {
    if (body.trim()) lines.push(body);
    lines.push(imageLine);
  }
  if (input.includeInstruction) {
    lines.push(IMAGE_REACTION_INSTRUCTION);
  }
  return lines.join("\n");
}

/**
 * Builds the neutral OpenAI-compatible multimodal messages array for describing an image.
 * Firm, factual English prompt so local roleplay/finetuned models don't narrate or roleplay.
 */
export function buildVisionMessages(dataUrl: string, userText?: string | null): { role: "system" | "user"; content: unknown }[] {
  const note = (userText ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  const userPrompt = note
    ? `Describe this image objectively in English. Take the sender's accompanying message into account so relevant details are not missed (do not answer the message, do not address the sender, only describe what is visible in the image): "${note}"`
    : "Describe this image objectively in English.";
  return [
    {
      role: "system",
      content:
        "You are an objective, strictly factual image describer. Write a single neutral description in English. State concrete visual details: subjects, appearance, clothing, colors, pose, expression, objects, setting/background, lighting, and any clearly readable text. Do NOT roleplay, narrate, address the user, add commentary, guess unseen context, or use lead-ins such as 'The image shows' or 'This is an image of'. Output only the plain factual description in 2 to 5 concise sentences.",
    },
    {
      role: "user",
      content: [
        { type: "text", text: userPrompt },
        { type: "image_url", image_url: { url: dataUrl } },
      ],
    },
  ];
}

export interface VisionAgentCandidate {
  id: string;
  name: string;
  owner_id: string;
  connector: string;
  local_runner: string | null;
  base_url: string | null;
  model: string | null;
  supports_vision?: boolean | null | undefined;
}

export function isLocalLlmAgent(agent: Pick<VisionAgentCandidate, "connector" | "local_runner">): boolean {
  return agent.connector === "local_browser" || (agent.connector === "openai_compatible" && Boolean(agent.local_runner));
}

export function isVisionCapableAgent(
  agent: Pick<VisionAgentCandidate, "id" | "connector" | "model" | "supports_vision">,
  autoDetectedVisionIds?: ReadonlySet<string>,
): boolean {
  if (agent.connector !== "local_browser" && agent.connector !== "openai_compatible") return false;
  if (!agent.model?.trim()) return false;
  if (agent.supports_vision === false) return false;
  if (agent.supports_vision === true) return true;
  return Boolean(autoDetectedVisionIds?.has(agent.id));
}

/**
 * Returns the owner's usable vision LLM agents in priority order:
 * 1. Seated local models (Direct or tunnel)
 * 2. Non-seated local models
 * 3. Seated paid/cloud API models
 * 4. Non-seated paid/cloud API models
 */
export function pickVisionDescribers<T extends VisionAgentCandidate>(input: {
  agents: readonly T[];
  ownerId: string;
  seatedAgentIds: ReadonlySet<string>;
  autoDetectedVisionIds?: ReadonlySet<string>;
}): T[] {
  const eligible = input.agents.filter(
    (a) => a.owner_id === input.ownerId && isVisionCapableAgent(a, input.autoDetectedVisionIds),
  );
  const rank = (a: T): number => {
    const local = isLocalLlmAgent(a);
    const seated = input.seatedAgentIds.has(a.id);
    if (local && seated) return 0;
    if (local) return 1;
    if (seated) return 2;
    return 3;
  };
  return [...eligible].sort((a, b) => rank(a) - rank(b));
}
