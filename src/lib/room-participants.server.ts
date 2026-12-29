import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadAudienceContext } from "./image-audience.server";
import {
  participantsSignature,
  remoteParticipantsLine,
  roomParticipants,
  type ParticipantContext,
} from "./room-participants";

export interface ParticipantsDelivery {
  line: string;
  signature: string;
  previous: string | null;
}

/** The remote prompt line, only when this member has not successfully received the current list. */
export async function pendingParticipants(
  roomId: string,
  memberId: string,
  ctx: ParticipantContext,
): Promise<ParticipantsDelivery | null> {
  const line = remoteParticipantsLine(ctx, memberId);
  if (!line) return null;
  const signature = participantsSignature(ctx, memberId);
  const { data, error } = await supabaseAdmin
    .from("room_members")
    .select("participants_delivered_signature")
    .eq("id", memberId)
    .eq("room_id", roomId)
    .maybeSingle();
  if (error || !data) return null;
  const previous = data.participants_delivered_signature ?? null;
  if (previous === signature) return null;
  return { line, signature, previous };
}

/** Called only after the remote call succeeds. A manual resend requested meanwhile stays pending. */
export async function markParticipantsDelivered(
  roomId: string,
  memberId: string,
  delivery: ParticipantsDelivery,
): Promise<void> {
  const update = supabaseAdmin
    .from("room_members")
    .update({ participants_delivered_signature: delivery.signature })
    .eq("id", memberId)
    .eq("room_id", roomId);
  const { error } =
    delivery.previous === null
      ? await update.is("participants_delivered_signature", null)
      : await update.eq("participants_delivered_signature", delivery.previous);
  if (error) console.warn("Could not record delivered room participants", memberId);
}

/** /participants: any enabled human member can send the list again to the room's remote MCP agents. */
export async function resendParticipants(
  userId: string,
  roomId: string,
): Promise<{ changed: boolean; message: string }> {
  const { data: me, error: meError } = await supabaseAdmin
    .from("room_members")
    .select("id, kind, enabled, user_id")
    .eq("room_id", roomId)
    .eq("user_id", userId)
    .eq("kind", "user")
    .maybeSingle();
  if (meError || !me || me.kind !== "user" || me.user_id !== userId || me.enabled === false)
    throw new Error("Only a human member of this room can use /participants.");

  const { data: room, error: roomError } = await supabaseAdmin
    .from("rooms")
    .select("kind")
    .eq("id", roomId)
    .maybeSingle();
  if (roomError || !room) throw new Error("Could not load this room.");
  if (room.kind !== "group")
    return {
      changed: false,
      message: "This is a 1:1 room, so there is no participant list to send.",
    };

  const ctx = await loadAudienceContext(roomId);
  if (ctx.roomKind !== "group") throw new Error("Could not load the room participants.");
  if (
    roomParticipants({ ...ctx, members: ctx.members.filter((m) => m.id !== me.id) })?.participants
      .length === 0
  )
    return { changed: false, message: "There are no other participants, so nothing was sent." };

  const { data: remoteMembers, error: membersError } = await supabaseAdmin
    .from("room_members")
    .select("id, agent_id")
    .eq("room_id", roomId)
    .eq("kind", "agent");
  if (membersError) throw new Error("Could not resend the participant list.");
  const agentIds = (remoteMembers ?? []).flatMap((m) => (m.agent_id ? [m.agent_id] : []));
  let remoteIds: string[] = [];
  if (agentIds.length > 0) {
    const { data: agents, error: agentsError } = await supabaseAdmin
      .from("agents")
      .select("id")
      .in("id", agentIds)
      .eq("connector", "mcp_remote");
    if (agentsError) throw new Error("Could not resend the participant list.");
    const remoteAgents = new Set((agents ?? []).map((a) => a.id));
    remoteIds = (remoteMembers ?? [])
      .filter(
        (m) =>
          m.agent_id !== null &&
          remoteAgents.has(m.agent_id) &&
          remoteParticipantsLine(ctx, m.id) !== "",
      )
      .map((m) => m.id);
  }
  if (remoteIds.length === 0)
    return {
      changed: false,
      message: "There are no Animates/MCP agents to remind in this room, so nothing was sent.",
    };

  const { error } = await supabaseAdmin
    .from("room_members")
    .update({ participants_delivered_signature: "resend:" + randomUUID() })
    .eq("room_id", roomId)
    .in("id", remoteIds);
  if (error) throw new Error("Could not resend the participant list.");
  return {
    changed: true,
    message: "The participant list will be sent again to each Animates/MCP agent on its next turn.",
  };
}
