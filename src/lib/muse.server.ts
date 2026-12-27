// Muse listening state and the wake-up email. The state lives on the incoming agent's token row,
// which no browser can read.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sendTemplateEmail } from "./email-templates/send-email";
import { museWakeSendOptions, wakeIfSleeping, type MuseSeat } from "./muse";
import { triggersAgents } from "./notices";

export type ListenStore =
  { table: "room_mcp_tokens"; id: string } | { table: "agent_mcp_tokens"; agentId: string };

/** Records that this incoming agent is listening now, which also ends its sleeping period. Never throws. */
export async function markListening(store: ListenStore): Promise<void> {
  const patch = { last_listen_at: new Date().toISOString(), wake_sent_at: null };
  try {
    if (store.table === "room_mcp_tokens")
      await supabaseAdmin.from("room_mcp_tokens").update(patch).eq("id", store.id);
    else await supabaseAdmin.from("agent_mcp_tokens").update(patch).eq("agent_id", store.agentId);
  } catch {
    // Best effort: a missed mark only makes a wake-up email more likely.
  }
}

async function wake(store: ListenStore, seat: MuseSeat): Promise<void> {
  const stamp = new Date().toISOString();
  const key = store.table === "room_mcp_tokens" ? `room-${store.id}` : `agent-${store.agentId}`;
  const outcome = await wakeIfSleeping(seat, Date.now(), {
    // Compare-and-swap: only one of several simultaneous messages gets to send the email.
    claim: async () => {
      const query =
        store.table === "room_mcp_tokens"
          ? supabaseAdmin
              .from("room_mcp_tokens")
              .update({ wake_sent_at: stamp })
              .eq("id", store.id)
              .is("wake_sent_at", null)
              .select("id")
          : supabaseAdmin
              .from("agent_mcp_tokens")
              .update({ wake_sent_at: stamp })
              .eq("agent_id", store.agentId)
              .is("wake_sent_at", null)
              .select("agent_id");
      const { data } = await query;
      return (data ?? []).length > 0;
    },
    send: async (email) => {
      await sendTemplateEmail("muse-wake", email, museWakeSendOptions(key, Date.parse(stamp)));
    },
    release: async () => {
      if (store.table === "room_mcp_tokens")
        await supabaseAdmin
          .from("room_mcp_tokens")
          .update({ wake_sent_at: null })
          .eq("id", store.id)
          .eq("wake_sent_at", stamp);
      else
        await supabaseAdmin
          .from("agent_mcp_tokens")
          .update({ wake_sent_at: null })
          .eq("agent_id", store.agentId)
          .eq("wake_sent_at", stamp);
    },
  });
  if (outcome === "failed") console.error("muse wake-up email failed", store.table);
}

/**
 * After a message is saved: every Muse in the room that has an address, did not write the message
 * and is not listening gets one wake-up email for this sleeping period. Never throws.
 */
export async function wakeSleepingMuse(roomId: string, messageId: string, only: Set<string> | null = null): Promise<void> {
  try {
    const { data: message } = await supabaseAdmin
      .from("messages")
      .select("room_id, sender_kind, human_only, sender_member_id")
      .eq("id", messageId)
      .maybeSingle();
    if (!message || message.room_id !== roomId || !triggersAgents(message)) return;

    const [{ data: roomTokens }, { data: seats }] = await Promise.all([
      supabaseAdmin
        .from("room_mcp_tokens")
        .select("id, member_id, muse_email, last_listen_at, wake_sent_at, room_members(enabled)")
        .eq("room_id", roomId)
        .eq("is_muse", true)
        .is("revoked_at", null)
        .is("wake_sent_at", null)
        .not("muse_email", "is", null),
      supabaseAdmin
        .from("room_members")
        .select("id, agent_id")
        .eq("room_id", roomId)
        .eq("kind", "agent")
        .eq("enabled", true)
        .not("agent_id", "is", null),
    ]);
    const agentIds = (seats ?? [])
      // `only`: in an Auto room, the members the Room Orchestrator chose; nobody else is woken.
      .filter((s) => s.id !== message.sender_member_id && (only === null || only.has(s.id)))
      .flatMap((s) => (s.agent_id ? [s.agent_id] : []));
    const { data: agentTokens } =
      agentIds.length === 0
        ? { data: [] }
        : await supabaseAdmin
            .from("agent_mcp_tokens")
            .select("agent_id, muse_email, last_listen_at, wake_sent_at")
            .in("agent_id", agentIds)
            .eq("is_muse", true)
            .is("token_revoked_at", null)
            .is("wake_sent_at", null)
            .not("muse_email", "is", null);

    const jobs: Promise<void>[] = [];
    for (const t of roomTokens ?? []) {
      if (t.member_id === message.sender_member_id || !t.room_members.enabled) continue;
      if (only !== null && !only.has(t.member_id)) continue;
      jobs.push(
        wake(
          { table: "room_mcp_tokens", id: t.id },
          {
            isMuse: true,
            email: t.muse_email,
            lastListenAt: t.last_listen_at,
            wakeSentAt: t.wake_sent_at,
          },
        ),
      );
    }
    for (const t of agentTokens ?? []) {
      jobs.push(
        wake(
          { table: "agent_mcp_tokens", agentId: t.agent_id },
          {
            isMuse: true,
            email: t.muse_email,
            lastListenAt: t.last_listen_at,
            wakeSentAt: t.wake_sent_at,
          },
        ),
      );
    }
    await Promise.allSettled(jobs);
  } catch (error) {
    console.error(
      "muse wake-up check failed",
      error instanceof Error ? error.name : "unknown error",
    );
  }
}
