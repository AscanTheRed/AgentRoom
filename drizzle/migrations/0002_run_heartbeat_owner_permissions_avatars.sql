-- 3. Run heartbeat + stale recovery
ALTER TABLE public.room_runs ADD COLUMN heartbeat_at timestamptz;
ALTER TABLE public.room_runs DROP CONSTRAINT IF EXISTS room_runs_status_check;
ALTER TABLE public.room_runs ADD CONSTRAINT room_runs_status_ck CHECK (status IN ('running','done','stopped','error','failed'));
CREATE INDEX room_runs_running_idx ON public.room_runs (created_at) WHERE status = 'running';

CREATE OR REPLACE FUNCTION public.fail_stale_runs(p_room_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  WITH stale AS (
    UPDATE public.room_runs
    SET status = 'failed', active_member_ids = '{}', finished_at = now()
    WHERE status = 'running'
      AND coalesce(heartbeat_at, created_at) < now() - interval '10 minutes'
      AND (p_room_id IS NULL OR room_id = p_room_id)
    RETURNING id, room_id
  ), notices AS (
    INSERT INTO public.messages (room_id, sender_kind, sender_name, body, run_id)
    SELECT room_id, 'system', 'AgentRoom', 'A previous agent run timed out and was stopped.', id FROM stale
    RETURNING 1
  )
  SELECT count(*) INTO n FROM stale;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.fail_stale_runs(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_stale_runs(uuid) TO service_role;

-- 4. Room owner permissions
CREATE OR REPLACE FUNCTION public.owned_room_ids()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT r.id FROM public.rooms r
  JOIN public.room_members m ON m.room_id = r.id AND m.user_id = auth.uid()
  WHERE r.created_by = auth.uid()
$$;
REVOKE EXECUTE ON FUNCTION public.owned_room_ids() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.owned_room_ids() TO authenticated, service_role;

DROP POLICY "Members update their rooms" ON public.rooms;
CREATE POLICY "Owners update their rooms" ON public.rooms FOR UPDATE TO authenticated
  USING (id IN (select public.owned_room_ids())) WITH CHECK (id IN (select public.owned_room_ids()));

DROP POLICY "Members stop runs" ON public.room_runs;
CREATE POLICY "Owners stop runs" ON public.room_runs FOR UPDATE TO authenticated
  USING (room_id IN (select public.owned_room_ids())) WITH CHECK (room_id IN (select public.owned_room_ids()));

DROP POLICY "Members read room invites" ON public.room_invites;
CREATE POLICY "Owners read room invites" ON public.room_invites FOR SELECT TO authenticated
  USING (room_id IN (select public.owned_room_ids()));

ALTER TABLE public.blackboard_notes ADD COLUMN author_user_id uuid;
CREATE INDEX blackboard_notes_author_idx ON public.blackboard_notes (author_user_id);

ALTER TABLE public.blackboard_notes DISABLE TRIGGER blackboard_notes_stamp;
UPDATE public.blackboard_notes n
SET author_user_id = m.user_id
FROM public.room_members m
WHERE m.room_id = n.room_id AND m.kind = 'user' AND m.display_name = n.author_name
  AND NOT EXISTS (
    SELECT 1 FROM public.room_members o
    WHERE o.room_id = n.room_id AND o.display_name = n.author_name AND o.id <> m.id
  );
ALTER TABLE public.blackboard_notes ENABLE TRIGGER blackboard_notes_stamp;

CREATE OR REPLACE FUNCTION public.stamp_blackboard_note()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE who text;
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' THEN
    NEW.author_user_id := OLD.author_user_id;
  END IF;
  IF auth.uid() IS NOT NULL THEN
    SELECT display_name INTO who FROM public.room_members WHERE room_id = NEW.room_id AND user_id = auth.uid();
    who := coalesce(who, 'Member');
    IF TG_OP = 'INSERT' THEN
      NEW.author_name := who;
      NEW.author_user_id := auth.uid();
    END IF;
    NEW.updated_by_name := who;
  ELSIF TG_OP = 'INSERT' AND NEW.updated_by_name = '' THEN
    NEW.updated_by_name := NEW.author_name;
  END IF;
  RETURN NEW;
END $$;

DROP POLICY "Members edit notes" ON public.blackboard_notes;
CREATE POLICY "Authors and owners edit notes" ON public.blackboard_notes FOR UPDATE TO authenticated
  USING (room_id IN (select public.user_room_ids()) AND (author_user_id = (select auth.uid()) OR room_id IN (select public.owned_room_ids())))
  WITH CHECK (room_id IN (select public.user_room_ids()) AND (author_user_id = (select auth.uid()) OR room_id IN (select public.owned_room_ids())));
DROP POLICY "Members delete notes" ON public.blackboard_notes;
CREATE POLICY "Authors and owners delete notes" ON public.blackboard_notes FOR DELETE TO authenticated
  USING (room_id IN (select public.user_room_ids()) AND (author_user_id = (select auth.uid()) OR room_id IN (select public.owned_room_ids())));

-- 5. Avatars
ALTER TABLE public.agents ADD COLUMN avatar_url text;
ALTER TABLE public.room_members ADD COLUMN avatar_url text;

UPDATE public.room_members m SET avatar_url = p.avatar_url FROM public.profiles p WHERE m.user_id = p.id AND p.avatar_url IS NOT NULL;

ALTER TABLE public.profiles ADD CONSTRAINT profiles_avatar_ck CHECK (avatar_url IS NULL OR avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]{1,1000})$') NOT VALID;
ALTER TABLE public.agents ADD CONSTRAINT agents_avatar_ck CHECK (avatar_url IS NULL OR avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]{1,1000})$');
ALTER TABLE public.room_members ADD CONSTRAINT room_members_avatar_ck CHECK (avatar_url IS NULL OR avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]{1,1000})$') NOT VALID;

CREATE OR REPLACE FUNCTION public.sync_profile_member_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.display_name IS DISTINCT FROM OLD.display_name OR NEW.avatar_url IS DISTINCT FROM OLD.avatar_url THEN
    UPDATE public.room_members SET display_name = NEW.display_name, avatar_url = NEW.avatar_url WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.sync_agent_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.name IS DISTINCT FROM OLD.name OR NEW.role IS DISTINCT FROM OLD.role OR NEW.avatar_url IS DISTINCT FROM OLD.avatar_url THEN
    UPDATE public.room_members SET display_name = NEW.name, role = NEW.role, avatar_url = NEW.avatar_url WHERE agent_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.fill_member_avatar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.kind = 'user' THEN
    SELECT avatar_url INTO NEW.avatar_url FROM public.profiles WHERE id = NEW.user_id;
  ELSIF NEW.kind = 'agent' THEN
    SELECT avatar_url INTO NEW.avatar_url FROM public.agents WHERE id = NEW.agent_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.fill_member_avatar() FROM public, anon, authenticated;
CREATE TRIGGER room_members_fill_avatar BEFORE INSERT ON public.room_members FOR EACH ROW EXECUTE FUNCTION public.fill_member_avatar();

CREATE POLICY "Users upload own avatars" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY "Users read own avatar files" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY "Users update own avatars" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text)
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY "Users delete own avatars" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);