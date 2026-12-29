import { sanitizeAppearance } from "./appearance";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { encryptJson, randomToken, sha256Hex } from "./crypto.server";
import { normalizeAvatar } from "./avatars";
import { museSettings } from "./muse";
import { requireRoomOwner } from "./rooms.server";
import { normalizeWebhookSecret, type WebhookTrigger } from "./turns";
import { sendTestWebhook } from "./webhooks.server";
import { assertPublicHttpsUrl } from "./url-safety";

export function cleanWebhookUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return assertPublicHttpsUrl(trimmed, "Webhook URL").toString();
}

/** A fresh bearer token. Only its hash and a short hint are ever stored. */
export async function newAccessToken(): Promise<{ token: string; hash: string; hint: string }> {
  const token = `arm_${randomToken(32)}`;
  return { token, hash: await sha256Hex(token), hint: `${token.slice(0, 8)}…${token.slice(-4)}` };
}

export async function listRoomTokens(userId: string, roomId: string) {
  await requireRoomOwner(roomId, userId);
  const { data } = await supabaseAdmin
    .from("room_mcp_tokens")
    .select("id, token_hint, revoked_at, last_used_at, created_at, webhook_url, webhook_secret_enc, webhook_trigger, last_webhook_at, last_webhook_status, last_webhook_error, is_muse, muse_email, incoming_kind, room_members(display_name, role, avatar_url, appearance)")
    .eq("room_id", roomId)
    .order("created_at", { ascending: false });
  // The webhook secret never leaves the server: the browser only learns whether one is set.
  return (data ?? []).map((t) => ({
    id: t.id,
    hint: t.token_hint,
    revoked: t.revoked_at !== null,
    lastUsedAt: t.last_used_at,
    createdAt: t.created_at,
    agentName: t.room_members.display_name,
    role: t.room_members.role,
    avatarUrl: t.room_members.avatar_url,
    appearance: t.room_members.appearance,
    webhookUrl: t.webhook_url,
    webhookTrigger: (t.webhook_trigger === "mention" ? "mention" : "all") as WebhookTrigger,
    has_webhook_secret: t.webhook_secret_enc !== null,
    lastWebhookAt: t.last_webhook_at,
    lastWebhookStatus: t.last_webhook_status,
    lastWebhookError: t.last_webhook_error,
    isMuse: t.is_muse,
    museEmail: t.muse_email,
    incomingKind: t.is_muse ? "muse" : t.incoming_kind === "grokbot" ? "grokbot" : "other",
  }));
}

export async function createRoomToken(
  userId: string,
  input: {
    roomId: string;
    agentName: string;
    role: "companion" | "advisor" | "specialist";
    webhookUrl?: string | null | undefined;
    webhookSecret?: string | null | undefined;
    webhookTrigger?: WebhookTrigger | undefined;
    avatar?: string | null | undefined;
    appearance?: string | null | undefined;
    isMuse?: boolean | undefined;
    museEmail?: string | null | undefined;
    incomingKind?: "grokbot" | "muse" | "other" | undefined;
  },
) {
  await requireRoomOwner(input.roomId, userId);
  const muse = museSettings(input.incomingKind === undefined ? (input.isMuse ?? false) : input.incomingKind === "muse", input.museEmail);
  const avatarUrl = normalizeAvatar(input.avatar, userId);
  const webhookUrl = cleanWebhookUrl(input.webhookUrl);
  const secret = normalizeWebhookSecret(input.webhookSecret);
  const webhookSecretEnc = secret ? await encryptJson(secret) : null;
  const { data: member, error } = await supabaseAdmin
    .from("room_members")
    .insert({ room_id: input.roomId, kind: "external", display_name: input.agentName, role: input.role, added_by: userId, avatar_url: avatarUrl, appearance: sanitizeAppearance(input.appearance) })
    .select("id")
    .single();
  if (error || !member) throw new Error("Could not add the external agent.");
  const { token, hash, hint } = await newAccessToken();
  const { error: tokenError } = await supabaseAdmin.from("room_mcp_tokens").insert({
    room_id: input.roomId,
    member_id: member.id,
    token_hash: hash,
    token_hint: hint,
    created_by: userId,
    webhook_url: webhookUrl,
    webhook_secret_enc: webhookSecretEnc,
    webhook_trigger: input.webhookTrigger ?? "all",
    ...muse,
    ...(input.incomingKind === undefined ? {} : { incoming_kind: input.incomingKind }),
  });
  if (tokenError) {
    await supabaseAdmin.from("room_members").delete().eq("id", member.id);
    throw new Error("Could not create the token.");
  }
  return { token };
}

/** webhookSecret: a string sets it, null clears it, undefined keeps the stored one. avatar works the same way. */
export async function updateRoomTokenWebhook(
  userId: string,
  tokenId: string,
  input: {
    webhookUrl: string | null;
    webhookSecret?: string | null | undefined;
    webhookTrigger: WebhookTrigger;
    avatar?: string | null | undefined;
    appearance?: string | null | undefined;
    /** Leaving isMuse out keeps the saved Muse choice and address. */
    isMuse?: boolean | undefined;
    museEmail?: string | null | undefined;
    incomingKind?: "grokbot" | "muse" | "other" | undefined;
  },
) {
  const { data: token } = await supabaseAdmin.from("room_mcp_tokens").select("id, room_id, member_id, revoked_at").eq("id", tokenId).maybeSingle();
  if (!token) throw new Error("Token not found.");
  await requireRoomOwner(token.room_id, userId);
  if (token.revoked_at) throw new Error("This token has been revoked.");
  const avatarUrl = input.avatar === undefined ? undefined : normalizeAvatar(input.avatar, userId);
  const patch: { webhook_url: string | null; webhook_trigger: WebhookTrigger; webhook_secret_enc?: string | null; is_muse?: boolean; muse_email?: string | null; incoming_kind?: string } = {
    webhook_url: cleanWebhookUrl(input.webhookUrl),
    webhook_trigger: input.webhookTrigger,
    ...(input.incomingKind !== undefined
      ? { ...museSettings(input.incomingKind === "muse", input.museEmail), incoming_kind: input.incomingKind }
      : input.isMuse === undefined ? {} : museSettings(input.isMuse, input.museEmail)),
  };
  if (input.webhookSecret !== undefined) {
    const secret = normalizeWebhookSecret(input.webhookSecret);
    patch.webhook_secret_enc = secret ? await encryptJson(secret) : null;
  }
  const { error } = await supabaseAdmin.from("room_mcp_tokens").update(patch).eq("id", tokenId);
  if (error) throw new Error("Could not save the webhook.");
  if (avatarUrl !== undefined) {
    const { error: avatarError } = await supabaseAdmin.from("room_members").update({ avatar_url: avatarUrl }).eq("id", token.member_id);
    if (avatarError) throw new Error("Could not save the avatar.");
  }
  if (input.appearance !== undefined) {
    const { error: appearanceError } = await supabaseAdmin.from("room_members").update({ appearance: sanitizeAppearance(input.appearance) }).eq("id", token.member_id);
    if (appearanceError) throw new Error("Could not save the appearance.");
  }
  return { ok: true };
}

export async function revokeRoomToken(userId: string, tokenId: string) {
  const { data: token } = await supabaseAdmin.from("room_mcp_tokens").select("id, room_id, member_id").eq("id", tokenId).maybeSingle();
  if (!token) throw new Error("Token not found.");
  await requireRoomOwner(token.room_id, userId);
  await supabaseAdmin.from("room_mcp_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", tokenId);
  await supabaseAdmin.from("room_members").update({ enabled: false }).eq("id", token.member_id);
  return { ok: true };
}

/** Owner-only: sends a test event to the token's webhook and reports what came back. */
export async function testRoomTokenWebhook(userId: string, tokenId: string) {
  const { data: token } = await supabaseAdmin
    .from("room_mcp_tokens")
    .select("id, room_id, revoked_at, webhook_url, webhook_secret_enc, is_muse, incoming_kind")
    .eq("id", tokenId)
    .maybeSingle();
  if (!token) throw new Error("Token not found.");
  await requireRoomOwner(token.room_id, userId);
  if (token.revoked_at) throw new Error("This token has been revoked.");
  if (token.is_muse || token.incoming_kind === "muse") throw new Error("Muse does not use webhooks. Its saved webhook is paused.");
  if (!token.webhook_url) throw new Error("Add a webhook URL first.");
  const outcome = await sendTestWebhook(
    { table: "room_mcp_tokens", id: token.id },
    { webhook_url: token.webhook_url, webhook_secret_enc: token.webhook_secret_enc },
    token.room_id,
  );
  return { ok: outcome.ok, status: outcome.status, error: outcome.error };
}
