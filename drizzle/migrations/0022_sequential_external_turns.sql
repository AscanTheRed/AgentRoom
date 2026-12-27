-- Sequential rooms: an incoming agent (webhook or listening) now takes a planned turn. The run
-- records when that turn started; it ends when the agent posts or after 60 seconds.
ALTER TABLE public.room_runs ADD COLUMN external_turn_started_at timestamptz;
COMMENT ON COLUMN public.room_runs.external_turn_started_at IS 'Set while a Sequential run waits for an incoming agent to post on its turn (planned_member_ids[next_turn - 1]); null otherwise.';
REVOKE INSERT (external_turn_started_at), UPDATE (external_turn_started_at) ON public.room_runs FROM anon, authenticated;

-- Ends the incoming agent's turn that is being waited for, once: only the turn with this index,
-- and only while it is still open. A late post or a second caller changes nothing.
CREATE OR REPLACE FUNCTION public.finish_external_turn(p_run_id uuid, p_turn_index integer)
RETURNS boolean
LANGUAGE sql
SET search_path TO 'public'
AS $$
  WITH done AS (
    UPDATE public.room_runs r
    SET turns_used = r.turns_used + 1,
        heartbeat_at = now(),
        external_turn_started_at = NULL,
        claimed_until = NULL,
        active_member_ids = '{}'::uuid[],
        status = CASE
          WHEN r.next_turn >= cardinality(r.planned_member_ids) AND r.turns_used + 1 >= cardinality(r.planned_member_ids) THEN 'done'
          ELSE r.status END,
        finished_at = CASE
          WHEN r.next_turn >= cardinality(r.planned_member_ids) AND r.turns_used + 1 >= cardinality(r.planned_member_ids) THEN now()
          ELSE r.finished_at END
    WHERE r.id = p_run_id
      AND r.status = 'running'
      AND NOT r.parallel
      AND r.next_turn = p_turn_index + 1
      AND r.external_turn_started_at IS NOT NULL
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM done);
$$;
REVOKE EXECUTE ON FUNCTION public.finish_external_turn(uuid, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_external_turn(uuid, integer) TO service_role;