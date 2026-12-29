import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { AudienceMember } from "./image-audience";

export interface AudienceContext {
  roomKind: string | null;
  roomType?: string | null;
  members: (AudienceMember & {
    enabled?: boolean | null;
    in_room?: boolean | null;
    sort_order?: number | null;
    created_at?: string | null;
  })[];
}

/** Room kind and every member (disabled ones too, for names). On failure, fail closed. */
export async function loadAudienceContext(roomId: string): Promise<AudienceContext> {
  try {
    const [{ data: room }, { data: members }] = await Promise.all([
      supabaseAdmin.from("rooms").select("kind, room_type").eq("id", roomId).maybeSingle(),
      supabaseAdmin.from("room_members").select("id, display_name, kind, enabled, in_room, sort_order, created_at").eq("room_id", roomId),
    ]);
    return { roomKind: room?.kind ?? null, roomType: room?.room_type ?? null, members: members ?? [] };
  } catch {
    return { roomKind: null, members: [] };
  }
}
