// Per-recipient "You are in this image." Only the recognized recipient gets it,
// and only when that recipient may see the image description.

export interface RecognizedMessage {
  image_description?: string | null | undefined;
  image_recognized_member_ids?: string[] | null | undefined;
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
