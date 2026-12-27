-- An uploaded avatar ("upload:<user id>/<file>") may only point into its owner's own folder.
-- The storage read rule trusts room_members.avatar_url, which is copied from profiles and agents,
-- so a value naming someone else's folder would hand out that person's private file.

-- 1. The browser can no longer write profiles.avatar_url at all (display_name stays editable).
--    The app saves avatars through its server (service role), after normalizeAvatar.
REVOKE UPDATE (avatar_url), INSERT (avatar_url) ON public.profiles FROM anon, authenticated;

-- 2. The rule itself, enforced for every writer. TG_ARGV[0] names the column holding the owner's id.
CREATE OR REPLACE FUNCTION public.guard_avatar_owner()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  owner_id text := to_jsonb(NEW) ->> TG_ARGV[0];
BEGIN
  IF NEW.avatar_url LIKE 'upload:%' AND split_part(substr(NEW.avatar_url, 8), '/', 1) IS DISTINCT FROM owner_id THEN
    RAISE EXCEPTION 'An uploaded avatar must be a file in its owner''s own folder.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

REVOKE EXECUTE ON FUNCTION public.guard_avatar_owner() FROM PUBLIC, anon, authenticated;

-- Named to run before the *_sync_member* triggers, which copy the avatar onto room memberships.
CREATE TRIGGER profiles_guard_avatar BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_avatar_owner('id');
CREATE TRIGGER agents_guard_avatar BEFORE INSERT OR UPDATE ON public.agents
  FOR EACH ROW EXECUTE FUNCTION public.guard_avatar_owner('owner_id');