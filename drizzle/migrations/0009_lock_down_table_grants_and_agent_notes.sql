-- New tables in this database start with every privilege granted to anon and authenticated,
-- so the column-level grants in earlier migrations never narrowed anything. Reset and re-grant.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (display_name, avatar_url) ON public.profiles TO authenticated;

GRANT SELECT ON public.agents TO authenticated;

GRANT SELECT ON public.rooms TO authenticated;
GRANT UPDATE (name, turn_mode, max_auto_turns) ON public.rooms TO authenticated;

GRANT SELECT ON public.room_members TO authenticated;
GRANT UPDATE (last_read_at) ON public.room_members TO authenticated;

GRANT SELECT ON public.room_invites TO authenticated;
GRANT SELECT ON public.messages TO authenticated;

GRANT SELECT, DELETE ON public.blackboard_notes TO authenticated;
GRANT INSERT (room_id, title, body) ON public.blackboard_notes TO authenticated;
GRANT UPDATE (title, body) ON public.blackboard_notes TO authenticated;

GRANT SELECT ON public.room_runs TO authenticated;
GRANT UPDATE (cancel_requested) ON public.room_runs TO authenticated;

-- A membership row may only be updated in place, in a room the person already belongs to.
DROP POLICY "Users update own membership" ON public.room_members;
CREATE POLICY "Users update own membership" ON public.room_members FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()) AND room_id IN (select public.user_room_ids()))
  WITH CHECK (user_id = (select auth.uid()) AND room_id IN (select public.user_room_ids()));

-- Which agent wrote a note, so an agent can be limited to its own notes.
ALTER TABLE public.blackboard_notes
  ADD COLUMN author_member_id uuid REFERENCES public.room_members(id) ON DELETE SET NULL;
CREATE INDEX blackboard_notes_author_member_idx ON public.blackboard_notes (author_member_id);