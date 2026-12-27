import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { AccentKey } from "./accent-colors";
import { normalizeAvatar } from "./avatars";

/** Saves the signed-in person's own name, avatar and message border color; triggers copy them onto their room memberships. */
export async function saveProfile(userId: string, input: { displayName: string; avatar: string | null; accentColor?: AccentKey | null | undefined }) {
  const { error } = await supabaseAdmin
    .from("profiles")
    .update({
      display_name: input.displayName,
      avatar_url: normalizeAvatar(input.avatar, userId),
      // Left out, the saved color is kept.
      ...(input.accentColor === undefined ? {} : { accent_color: input.accentColor }),
    })
    .eq("id", userId);
  if (error) {
    console.error("profile save failed", error.code);
    throw new Error("Could not save your profile.");
  }
  try {
    const { LOCAL_USER_ID } = await import("@/lib/local-db/constants");
    if (userId === LOCAL_USER_ID) {
      const { getLocalDb } = await import("@/lib/local-db/pglite.server");
      const db = await getLocalDb();
      await db.query(
        `INSERT INTO public.app_settings (key, value, updated_at)
         VALUES ('owner_name_set', 'true', now())
         ON CONFLICT (key) DO UPDATE SET value = 'true', updated_at = now()`,
      );
    }
  } catch {
    // Non-fatal in mocked unit tests
  }
  return { ok: true };
}

/**
 * Stores the approval time of the one-time beta notice on the person's own profile.
 * Written with the admin client because the browser has no UPDATE grant on this column.
 * If the profile row is missing (trigger not run yet), it is created first.
 */
export async function acceptBetaDisclaimer(userId: string) {
  const acceptedAt = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from("profiles")
    .update({ beta_disclaimer_accepted_at: acceptedAt })
    .eq("id", userId)
    .select("beta_disclaimer_accepted_at")
    .maybeSingle();
  if (error) {
    console.error("beta disclaimer save failed", error.code);
    throw new Error("Could not save your approval.");
  }
  if (data) return { acceptedAt: data.beta_disclaimer_accepted_at ?? acceptedAt };

  const { data: userData } = await supabaseAdmin.auth.admin.getUserById(userId);
  const meta = userData?.user?.user_metadata ?? {};
  const email = userData?.user?.email ?? "";
  const rawName = typeof meta["display_name"] === "string" ? meta["display_name"].trim() : "";
  const displayName = (rawName || email.split("@")[0] || "Member").slice(0, 60) || "Member";
  const { error: insertError } = await supabaseAdmin
    .from("profiles")
    .upsert({ id: userId, display_name: displayName, beta_disclaimer_accepted_at: acceptedAt }, { onConflict: "id" });
  if (insertError) {
    console.error("beta disclaimer profile create failed", insertError.code);
    throw new Error("Could not save your approval.");
  }
  return { acceptedAt };
}
