-- Reading times are private: they move out of room_members (readable by every room member)
-- into a table no browser role can reach.
CREATE TABLE public.room_read_marks (
  member_id uuid PRIMARY KEY REFERENCES public.room_members(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.room_read_marks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.room_read_marks TO service_role;
ALTER TABLE public.room_read_marks ENABLE ROW LEVEL SECURITY;

INSERT INTO public.room_read_marks (member_id, last_read_at)
SELECT id, last_read_at FROM public.room_members;

-- The visible column stops carrying reading activity.
UPDATE public.room_members SET last_read_at = created_at WHERE last_read_at IS DISTINCT FROM created_at;

COMMENT ON COLUMN public.room_members.last_read_at IS
  'Write-only inbox: a written value is moved to room_read_marks and the stored value stays equal to created_at.';

CREATE OR REPLACE FUNCTION public.capture_read_mark() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    INSERT INTO public.room_read_marks (member_id, last_read_at)
    VALUES (NEW.id, NEW.last_read_at)
    ON CONFLICT (member_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at;
  END IF;
  NEW.last_read_at := NEW.created_at;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_read_mark() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER room_members_hide_read_time_on_insert
  BEFORE INSERT ON public.room_members
  FOR EACH ROW EXECUTE FUNCTION public.capture_read_mark();

CREATE TRIGGER room_members_capture_read_mark
  BEFORE UPDATE OF last_read_at ON public.room_members
  FOR EACH ROW EXECUTE FUNCTION public.capture_read_mark();

-- Unread counts read the private marks, only for the caller's own memberships.
CREATE OR REPLACE FUNCTION public.room_unread_counts()
RETURNS TABLE(room_id uuid, unread bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT rm.room_id, count(m.id)
  FROM public.room_members rm
  LEFT JOIN public.room_read_marks rk ON rk.member_id = rm.id
  LEFT JOIN public.messages m
    ON m.room_id = rm.room_id
   AND m.created_at > COALESCE(rk.last_read_at, rm.created_at)
   AND m.sender_member_id IS DISTINCT FROM rm.id
  WHERE rm.user_id = (select auth.uid())
  GROUP BY rm.room_id
$$;
REVOKE ALL ON FUNCTION public.room_unread_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.room_unread_counts() TO authenticated, service_role;