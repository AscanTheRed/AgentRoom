
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (display_name, avatar_url) ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own profile" ON public.profiles FOR SELECT TO authenticated USING (id = (select auth.uid()));
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated USING (id = (select auth.uid())) WITH CHECK (id = (select auth.uid()));

CREATE TABLE public.agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  role text NOT NULL DEFAULT 'specialist' CHECK (role IN ('companion','advisor','specialist')),
  connector text NOT NULL CHECK (connector IN ('mcp_remote','openai_compatible')),
  status text NOT NULL DEFAULT 'needs_auth' CHECK (status IN ('connected','needs_auth','error')),
  status_detail text,
  base_url text,
  model text,
  mcp_url text,
  system_prompt text,
  can_write_blackboard boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agents_owner_id_idx ON public.agents (owner_id, created_at);
GRANT SELECT ON public.agents TO authenticated;
GRANT ALL ON public.agents TO service_role;
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read own agents" ON public.agents FOR SELECT TO authenticated USING (owner_id = (select auth.uid()));

CREATE TABLE public.agent_secrets (
  agent_id uuid PRIMARY KEY REFERENCES public.agents(id) ON DELETE CASCADE,
  data_enc text NOT NULL,
  oauth_state_hash text UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.agent_secrets TO service_role;
ALTER TABLE public.agent_secrets ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  kind text NOT NULL DEFAULT 'group' CHECK (kind IN ('direct','group')),
  turn_mode text NOT NULL DEFAULT 'mentioned' CHECK (turn_mode IN ('mentioned','parallel','sequential')),
  max_auto_turns integer NOT NULL DEFAULT 3 CHECK (max_auto_turns BETWEEN 1 AND 5),
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rooms_created_by_idx ON public.rooms (created_by);

CREATE TABLE public.room_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('user','agent','external')),
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  agent_id uuid REFERENCES public.agents(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
  role text CHECK (role IN ('companion','advisor','specialist')),
  enabled boolean NOT NULL DEFAULT true,
  added_by uuid,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_members_kind_ck CHECK (
    (kind = 'user' AND user_id IS NOT NULL AND agent_id IS NULL) OR
    (kind = 'agent' AND agent_id IS NOT NULL AND user_id IS NULL) OR
    (kind = 'external' AND user_id IS NULL AND agent_id IS NULL)
  ),
  UNIQUE (room_id, user_id),
  UNIQUE (room_id, agent_id)
);
CREATE INDEX room_members_user_room_idx ON public.room_members (user_id, room_id);
CREATE INDEX room_members_agent_idx ON public.room_members (agent_id);

CREATE OR REPLACE FUNCTION public.user_room_ids()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT room_id FROM public.room_members WHERE user_id = auth.uid() $$;
REVOKE EXECUTE ON FUNCTION public.user_room_ids() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.user_room_ids() TO authenticated, service_role;

GRANT SELECT ON public.rooms TO authenticated;
GRANT UPDATE (name, turn_mode, max_auto_turns) ON public.rooms TO authenticated;
GRANT ALL ON public.rooms TO service_role;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read their rooms" ON public.rooms FOR SELECT TO authenticated USING (id IN (select public.user_room_ids()));
CREATE POLICY "Members update their rooms" ON public.rooms FOR UPDATE TO authenticated USING (id IN (select public.user_room_ids())) WITH CHECK (id IN (select public.user_room_ids()));

GRANT SELECT ON public.room_members TO authenticated;
GRANT UPDATE (last_read_at) ON public.room_members TO authenticated;
GRANT ALL ON public.room_members TO service_role;
ALTER TABLE public.room_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read room members" ON public.room_members FOR SELECT TO authenticated USING (room_id IN (select public.user_room_ids()));
CREATE POLICY "Users update own membership" ON public.room_members FOR UPDATE TO authenticated USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));

CREATE TABLE public.room_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX room_invites_room_idx ON public.room_invites (room_id);
GRANT SELECT ON public.room_invites TO authenticated;
GRANT ALL ON public.room_invites TO service_role;
ALTER TABLE public.room_invites ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read room invites" ON public.room_invites FOR SELECT TO authenticated USING (room_id IN (select public.user_room_ids()));

CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  sender_kind text NOT NULL CHECK (sender_kind IN ('user','agent','external','system')),
  sender_member_id uuid REFERENCES public.room_members(id) ON DELETE SET NULL,
  sender_name text NOT NULL,
  sender_role text,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  mention_member_ids uuid[] NOT NULL DEFAULT '{}',
  run_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_room_created_idx ON public.messages (room_id, created_at DESC);
CREATE INDEX messages_sender_member_idx ON public.messages (sender_member_id);
GRANT SELECT ON public.messages TO authenticated;
GRANT ALL ON public.messages TO service_role;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read room messages" ON public.messages FOR SELECT TO authenticated USING (room_id IN (select public.user_room_ids()));

CREATE TABLE public.blackboard_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 8000),
  author_name text NOT NULL DEFAULT '',
  updated_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blackboard_notes_room_idx ON public.blackboard_notes (room_id, updated_at DESC);
GRANT SELECT, DELETE ON public.blackboard_notes TO authenticated;
GRANT INSERT (room_id, title, body) ON public.blackboard_notes TO authenticated;
GRANT UPDATE (title, body) ON public.blackboard_notes TO authenticated;
GRANT ALL ON public.blackboard_notes TO service_role;
ALTER TABLE public.blackboard_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read notes" ON public.blackboard_notes FOR SELECT TO authenticated USING (room_id IN (select public.user_room_ids()));
CREATE POLICY "Members add notes" ON public.blackboard_notes FOR INSERT TO authenticated WITH CHECK (room_id IN (select public.user_room_ids()));
CREATE POLICY "Members edit notes" ON public.blackboard_notes FOR UPDATE TO authenticated USING (room_id IN (select public.user_room_ids())) WITH CHECK (room_id IN (select public.user_room_ids()));
CREATE POLICY "Members delete notes" ON public.blackboard_notes FOR DELETE TO authenticated USING (room_id IN (select public.user_room_ids()));

CREATE TABLE public.room_mcp_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.room_members(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  token_hint text NOT NULL,
  created_by uuid NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX room_mcp_tokens_room_idx ON public.room_mcp_tokens (room_id);
CREATE INDEX room_mcp_tokens_member_idx ON public.room_mcp_tokens (member_id);
GRANT ALL ON public.room_mcp_tokens TO service_role;
ALTER TABLE public.room_mcp_tokens ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.room_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  trigger_message_id uuid NOT NULL UNIQUE REFERENCES public.messages(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','stopped','error')),
  turn_mode text NOT NULL,
  max_turns integer NOT NULL DEFAULT 1,
  turns_used integer NOT NULL DEFAULT 0,
  cancel_requested boolean NOT NULL DEFAULT false,
  active_member_ids uuid[] NOT NULL DEFAULT '{}',
  started_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX room_runs_room_idx ON public.room_runs (room_id, created_at DESC);
GRANT SELECT ON public.room_runs TO authenticated;
GRANT UPDATE (cancel_requested) ON public.room_runs TO authenticated;
GRANT ALL ON public.room_runs TO service_role;
ALTER TABLE public.room_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read runs" ON public.room_runs FOR SELECT TO authenticated USING (room_id IN (select public.user_room_ids()));
CREATE POLICY "Members stop runs" ON public.room_runs FOR UPDATE TO authenticated USING (room_id IN (select public.user_room_ids())) WITH CHECK (room_id IN (select public.user_room_ids()));

CREATE OR REPLACE FUNCTION public.room_unread_counts()
RETURNS TABLE (room_id uuid, unread bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT rm.room_id, count(m.id)
  FROM public.room_members rm
  LEFT JOIN public.messages m
    ON m.room_id = rm.room_id AND m.created_at > rm.last_read_at AND m.sender_member_id IS DISTINCT FROM rm.id
  WHERE rm.user_id = (select auth.uid())
  GROUP BY rm.room_id
$$;
REVOKE EXECUTE ON FUNCTION public.room_unread_counts() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.room_unread_counts() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
  VALUES (
    NEW.id,
    left(coalesce(nullif(trim(NEW.raw_user_meta_data->>'display_name'), ''), nullif(split_part(coalesce(NEW.email, ''), '@', 1), ''), 'Member'), 60)
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM public, anon, authenticated;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.sync_profile_member_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.display_name IS DISTINCT FROM OLD.display_name THEN
    UPDATE public.room_members SET display_name = NEW.display_name WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.sync_profile_member_name() FROM public, anon, authenticated;
CREATE TRIGGER profiles_sync_member_name BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sync_profile_member_name();

CREATE OR REPLACE FUNCTION public.sync_agent_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.name IS DISTINCT FROM OLD.name OR NEW.role IS DISTINCT FROM OLD.role THEN
    UPDATE public.room_members SET display_name = NEW.name, role = NEW.role WHERE agent_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.sync_agent_member() FROM public, anon, authenticated;
CREATE TRIGGER agents_sync_member BEFORE UPDATE ON public.agents FOR EACH ROW EXECUTE FUNCTION public.sync_agent_member();

CREATE OR REPLACE FUNCTION public.stamp_blackboard_note()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE who text;
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    SELECT display_name INTO who FROM public.room_members WHERE room_id = NEW.room_id AND user_id = auth.uid();
    who := coalesce(who, 'Member');
    IF TG_OP = 'INSERT' THEN NEW.author_name := who; END IF;
    NEW.updated_by_name := who;
  ELSIF TG_OP = 'INSERT' AND NEW.updated_by_name = '' THEN
    NEW.updated_by_name := NEW.author_name;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.stamp_blackboard_note() FROM public, anon, authenticated;
CREATE TRIGGER blackboard_notes_stamp BEFORE INSERT OR UPDATE ON public.blackboard_notes FOR EACH ROW EXECUTE FUNCTION public.stamp_blackboard_note();

ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
ALTER PUBLICATION supabase_realtime ADD TABLE public.blackboard_notes;
ALTER PUBLICATION supabase_realtime ADD TABLE public.room_runs;
ALTER PUBLICATION supabase_realtime ADD TABLE public.room_members;
ALTER PUBLICATION supabase_realtime ADD TABLE public.rooms;
ALTER PUBLICATION supabase_realtime ADD TABLE public.agents;
