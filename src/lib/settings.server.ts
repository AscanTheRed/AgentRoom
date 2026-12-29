// Local app settings stored in embedded PGlite (public.app_settings).
// Never hardcodes agentroom.org as PUBLIC_URL.
import { getLocalDb } from "@/lib/local-db/pglite.server";
import { emitLocalDbEvent } from "@/lib/local-db/realtime.server";

const PUBLIC_URL_KEY = "public_url";

export function normalizePublicUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Enter a full URL starting with https:// (for example https://agentroom.yourdomain.com).");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("External access URL must use https:// (or http:// for testing).");
  }
  return parsed.origin;
}

export async function getPublicUrl(): Promise<{ publicUrl: string; source: "database" | "env" | "none" }> {
  const db = await getLocalDb();
  const res = await db.query<{ value: string }>("SELECT value FROM public.app_settings WHERE key = $1", [PUBLIC_URL_KEY]);
  const dbVal = res.rows[0]?.value?.trim();
  if (dbVal) return { publicUrl: dbVal, source: "database" };

  const envVal = process.env["PUBLIC_URL"]?.trim();
  if (envVal) {
    try {
      return { publicUrl: normalizePublicUrl(envVal), source: "env" };
    } catch {
      return { publicUrl: "", source: "none" };
    }
  }
  return { publicUrl: "", source: "none" };
}

export async function setPublicUrl(raw: string): Promise<{ publicUrl: string }> {
  const normalized = normalizePublicUrl(raw);
  const db = await getLocalDb();
  await db.query(
    `INSERT INTO public.app_settings (key, value, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [PUBLIC_URL_KEY, normalized],
  );
  emitLocalDbEvent({ table: "app_settings", action: "upsert" });
  return { publicUrl: normalized };
}
