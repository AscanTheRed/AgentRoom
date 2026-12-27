ALTER TABLE public.room_runs
  ADD COLUMN planned_member_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN next_turn integer NOT NULL DEFAULT 0,
  ADD COLUMN parallel boolean NOT NULL DEFAULT false,
  ADD COLUMN claimed_until timestamptz;

-- Records one finished agent turn and closes the run after the last one. One statement, so
-- turns that finish at the same moment never lose a count.
CREATE OR REPLACE FUNCTION public.finish_run_turn(p_run_id uuid, p_member_id uuid)
RETURNS text
LANGUAGE sql SET search_path = public
AS $$
  UPDATE public.room_runs r
  SET turns_used = r.turns_used + 1,
      heartbeat_at = now(),
      active_member_ids = CASE
        WHEN r.next_turn >= cardinality(r.planned_member_ids) AND r.turns_used + 1 >= cardinality(r.planned_member_ids) THEN '{}'::uuid[]
        ELSE array_remove(r.active_member_ids, p_member_id) END,
      claimed_until = CASE WHEN r.parallel THEN r.claimed_until ELSE NULL END,
      status = CASE
        WHEN r.next_turn >= cardinality(r.planned_member_ids) AND r.turns_used + 1 >= cardinality(r.planned_member_ids) THEN 'done'
        ELSE r.status END,
      finished_at = CASE
        WHEN r.next_turn >= cardinality(r.planned_member_ids) AND r.turns_used + 1 >= cardinality(r.planned_member_ids) THEN now()
        ELSE r.finished_at END
  WHERE r.id = p_run_id AND r.status = 'running'
  RETURNING r.status;
$$;
REVOKE EXECUTE ON FUNCTION public.finish_run_turn(uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_run_turn(uuid, uuid) TO service_role;