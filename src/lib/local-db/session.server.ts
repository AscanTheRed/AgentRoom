// Resolves the caller's userId from the optional guest cookie, defaulting to the local owner.
import { randomUUID } from "node:crypto";
import { GUEST_COOKIE_NAME, LOCAL_USER_ID } from "./constants";
import { getLocalDb } from "./pglite.server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCookieValue(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function resolveRequestUserId(request: Request | null | undefined): Promise<string> {
  const raw = parseCookieValue(request?.headers.get("cookie"), GUEST_COOKIE_NAME);
  if (!raw || !UUID_RE.test(raw) || raw === LOCAL_USER_ID) return LOCAL_USER_ID;
  const db = await getLocalDb();
  const res = await db.query<{ id: string }>("SELECT id::text FROM public.profiles WHERE id = $1::uuid", [raw]);
  return res.rows[0]?.id ?? LOCAL_USER_ID;
}

export async function createGuestProfile(displayName: string): Promise<{ userId: string; setCookieHeader: string }> {
  const clean = displayName.trim().slice(0, 60);
  if (!clean) throw new Error("Choose a name to join the room.");
  const userId = randomUUID();
  const db = await getLocalDb();
  await db.query(
    `INSERT INTO auth.users (id, email, raw_user_meta_data)
     VALUES ($1::uuid, '', $2::jsonb)`,
    [userId, JSON.stringify({ display_name: clean })],
  );
  await db.query(
    `INSERT INTO public.profiles (id, display_name, beta_disclaimer_accepted_at)
     VALUES ($1::uuid, $2, now())
     ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, beta_disclaimer_accepted_at = now()`,
    [userId, clean],
  );
  const setCookieHeader = `${GUEST_COOKIE_NAME}=${encodeURIComponent(userId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;
  return { userId, setCookieHeader };
}
