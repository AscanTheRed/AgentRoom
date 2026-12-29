import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { AudienceMember } from "./image-audience";

export interface AudienceContext {
  roomKind: string | null;
  members: AudienceMember[];
}

/** Room kind and every member (disabled ones too, for names). On failure, fail closed. */
export async function loadAudienceContext(roomId: string): Promise<AudienceContext> {
  try {
    const [{ data: room }, { data: members }] = await Promise.all([
      supabaseAdmin.from("rooms").select("kind").eq("id", roomId).maybeSingle(),
      supabaseAdmin.from("room_members").select("id, display_name, kind").eq("room_id", roomId),
    ]);
    return { roomKind: room?.kind ?? null, members: members ?? [] };
  } catch {
    return { roomKind: null, members: [] };
  }
}
