// Who is in a shared image, as told to each agent that may see the description.
// The recognized recipient is told "You are in this image."; every other recipient that may
// see the image is told the recognized names. Names come from the current room members.

export interface RecognizedMessage {
  image_description?: string | null | undefined;
  image_recognized_member_ids?: string[] | null | undefined;
}

export interface RecognitionMember {
  id: string;
  display_name: string;
}

export function recognizedSelf(
  message: RecognizedMessage,
  viewerMemberId: string | null | undefined,
): boolean {
  if (!viewerMemberId) return false;
  if (!message.image_description?.trim()) return false;
  const ids = message.image_recognized_member_ids;
  return Array.isArray(ids) && ids.includes(viewerMemberId);
}

function sanitizeName(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? " " : ch;
  }
  return out.replace(/\s+/g, " ").trim().slice(0, 80);
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Recognized members that still exist, in saved order, with sanitized names. */
export function recognizedNames(
  message: RecognizedMessage,
  members: readonly RecognitionMember[],
): { id: string; name: string }[] {
  if (!message.image_description?.trim()) return [];
  const ids = message.image_recognized_member_ids;
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const byId = new Map(members.map((m) => [m.id, m.display_name]));
  const out: { id: string; name: string }[] = [];
  for (const id of ids) {
    if (out.some((item) => item.id === id)) continue;
    const raw = byId.get(id);
    if (raw === undefined) continue;
    const name = sanitizeName(raw);
    if (!name) continue;
    out.push({ id, name });
  }
  return out;
}

/**
 * The sentence placed after "is showing you an image."
 * - recognized recipient, alone: "You are in this image."
 * - recognized recipient, with others: "You and Ani are in this image."
 * - other recipient: "Ani is in this image." / "Ani and Yuki are in this image."
 * Empty when nobody recognized still exists, or the viewer may not see the description.
 */
export function recognitionSentence(
  message: RecognizedMessage,
  viewerMemberId: string | null | undefined,
  members: readonly RecognitionMember[] | undefined,
): string {
  if (!members) return recognizedSelf(message, viewerMemberId) ? "You are in this image." : "";
  const found = recognizedNames(message, members);
  if (found.length === 0) return "";
  const self = Boolean(viewerMemberId) && found.some((item) => item.id === viewerMemberId);
  const others = found.filter((item) => item.id !== viewerMemberId).map((item) => item.name);
  const parts = self ? ["You", ...others] : found.map((item) => item.name);
  if (parts.length === 0) return "";
  const verb = parts.length === 1 && parts[0] !== "You" ? "is" : "are";
  return `${joinNames(parts)} ${verb} in this image.`;
}

/** Human label under the image, e.g. "Recognized: Ani" or "Recognized: Ani and Yuki". */
export function recognizedLabel(
  message: RecognizedMessage,
  members: readonly RecognitionMember[],
): string | null {
  const found = recognizedNames(message, members);
  if (found.length === 0) return null;
  return `Recognized: ${joinNames(found.map((item) => item.name))}`;
}
