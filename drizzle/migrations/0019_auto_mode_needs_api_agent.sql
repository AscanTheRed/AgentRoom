-- Auto needs a model for the Room Orchestrator: an enabled API agent in the room, or a saved API
-- agent of the room owner. Room owners hold a direct UPDATE grant on rooms.turn_mode, so the rule
-- is enforced here as well as in updateRoomSettings.
CREATE OR REPLACE FUNCTION public.room_auto_mode_available(p_room_id uuid, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.agents a
    WHERE a.connector = 'openai_compatible'
      AND (
        a.owner_id = p_owner_id
        OR a.id IN (SELECT m.agent_id FROM public.room_members m WHERE m.room_id = p_room_id AND m.enabled AND m.agent_id IS NOT NULL)
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.guard_room_auto_mode()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Only a switch to Auto is checked: rooms already in Auto keep it and use the fallback.
  IF NEW.turn_mode = 'auto'
     AND (TG_OP = 'INSERT' OR OLD.turn_mode IS DISTINCT FROM 'auto')
     AND NOT public.room_auto_mode_available(NEW.id, NEW.created_by) THEN
    RAISE EXCEPTION 'Auto mode requires at least one API agent in My Agents or in this room.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

REVOKE EXECUTE ON FUNCTION public.room_auto_mode_available(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_room_auto_mode() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER rooms_guard_auto_mode BEFORE INSERT OR UPDATE OF turn_mode ON public.rooms
  FOR EACH ROW EXECUTE FUNCTION public.guard_room_auto_mode();