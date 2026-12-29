import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { PromptMessage } from "./turns";
import { canSeeImageDescription } from "./image-audience";
import { loadAudienceContext } from "./image-audience.server";

const FIELDS = "id, seq, sender_kind, sender_name, body, image_description, image_audience_member_ids, image_recognized_member_ids, mention_member_ids, human_only";

export interface ActiveImage {
  message: PromptMessage;
  /** Agents that already replied after this image. */
  replied: Set<string>;
}

/**
 * The human trigger message's image, while that message is still the latest human message.
 */
export async function activeImageForTrigger(
  roomId: string,
  triggerMessageId: string,
): Promise<ActiveImage | null> {
  const { data: trigger } = await supabaseAdmin
    .from("messages")
    .select(FIELDS)
    .eq("id", triggerMessageId)
    .eq("room_id", roomId)
    .maybeSingle();
  if (!trigger || trigger.human_only) return null;

  if (trigger.sender_kind !== "user") return null;
  const image = trigger;
  if (!image.image_description?.trim()) return null;

  const [{ data: newer }, { data: replies }] = await Promise.all([
    supabaseAdmin
      .from("messages")
      .select("id")
      .eq("room_id", roomId)
      .eq("sender_kind", "user")
      .eq("human_only", false)
      .gt("seq", image.seq)
      .limit(1)
      .maybeSingle(),
    supabaseAdmin
      .from("messages")
      .select("sender_member_id")
      .eq("room_id", roomId)
      .eq("human_only", false)
      .in("sender_kind", ["agent", "external"])
      .gt("seq", image.seq),
  ]);
  if (newer) return null;
  return {
    message: {
      id: image.id,
      sender_kind: image.sender_kind,
      sender_name: image.sender_name,
      body: image.body,
      image_description: image.image_description,
      image_audience_member_ids: image.image_audience_member_ids,
      image_recognized_member_ids: image.image_recognized_member_ids,
      mention_member_ids: image.mention_member_ids,
    },
    replied: new Set(
      (replies ?? []).flatMap((r) => (r.sender_member_id ? [r.sender_member_id] : [])),
    ),
  };
}

/** The image this agent should react to on this turn, or null. */
export async function imageForRun(
  roomId: string,
  runId: string,
  memberId: string,
): Promise<PromptMessage | null> {
  const { data: run } = await supabaseAdmin
    .from("room_runs")
    .select("trigger_message_id")
    .eq("id", runId)
    .maybeSingle();
  if (!run?.trigger_message_id) return null;
  const active = await activeImageForTrigger(roomId, run.trigger_message_id);
  if (!active || active.replied.has(memberId)) return null;
  // A restricted image only gets its reaction instruction for agents in its audience.
  const ctx = await loadAudienceContext(roomId);
  if (!canSeeImageDescription(active.message, memberId, ctx)) return null;
  return active.message;
}
