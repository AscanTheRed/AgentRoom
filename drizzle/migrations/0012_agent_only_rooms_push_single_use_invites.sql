-- Single-use invite links
ALTER TABLE public.room_invites
  ADD COLUMN used_at timestamptz,
  ADD COLUMN used_by uuid;

-- Blackboard push
ALTER TABLE public.rooms
  ADD COLUMN blackboard_pushed_at timestamptz,
  ADD COLUMN blackboard_pushed_by_name text;
ALTER TABLE public.room_members
  ADD COLUMN blackboard_push_delivered_at timestamptz;

-- Agent-only rooms. Every existing room stays a room with a human.
ALTER TABLE public.rooms
  ADD COLUMN room_type text NOT NULL DEFAULT 'human' CHECK (room_type IN ('human','agent_only')),
  ADD COLUMN cadence_days integer NOT NULL DEFAULT 7 CHECK (cadence_days BETWEEN 1 AND 30),
  ADD COLUMN turns_per_agent integer CHECK (turns_per_agent IS NULL OR turns_per_agent BETWEEN 1 AND 20),
  ADD COLUMN round_minutes integer NOT NULL DEFAULT 30 CHECK (round_minutes BETWEEN 5 AND 60),
  ADD COLUMN schedule_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN next_round_at timestamptz,
  ADD COLUMN goal_note_id uuid REFERENCES public.blackboard_notes(id) ON DELETE SET NULL;
CREATE INDEX rooms_goal_note_idx ON public.rooms (goal_note_id);
CREATE INDEX rooms_due_rounds_idx ON public.rooms (next_round_at) WHERE room_type = 'agent_only';

CREATE TABLE public.agent_only_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','goal_reached','turn_limit','time_limit','stopped','no_agents')),
  started_by_name text NOT NULL DEFAULT 'Schedule',
  member_ids uuid[] NOT NULL DEFAULT '{}',
  turns_per_agent integer,
  turns_taken integer NOT NULL DEFAULT 0,
  claim_seq integer NOT NULL DEFAULT 0,
  claimed_member_id uuid,
  claimed_until timestamptz,
  agreed_member_ids uuid[] NOT NULL DEFAULT '{}',
  started_at timestamptz NOT NULL DEFAULT now(),
  deadline_at timestamptz NOT NULL,
  finished_at timestamptz
);
REVOKE ALL ON public.agent_only_rounds FROM anon, authenticated;
GRANT SELECT ON public.agent_only_rounds TO authenticated;
GRANT ALL ON public.agent_only_rounds TO service_role;
ALTER TABLE public.agent_only_rounds ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read rounds" ON public.agent_only_rounds FOR SELECT TO authenticated
  USING (room_id IN (select public.user_room_ids()));
-- At most one running round per room.
CREATE UNIQUE INDEX agent_only_rounds_one_running ON public.agent_only_rounds (room_id) WHERE status = 'running';
CREATE INDEX agent_only_rounds_room_idx ON public.agent_only_rounds (room_id, started_at DESC);
ALTER PUBLICATION supabase_realtime ADD TABLE public.agent_only_rounds;

-- Records or withdraws one agent's "goal reached" for a running round, in one statement.
CREATE OR REPLACE FUNCTION public.record_goal_signal(p_round_id uuid, p_member_id uuid, p_agrees boolean)
RETURNS uuid[]
LANGUAGE sql SET search_path = public
AS $$
  UPDATE public.agent_only_rounds r
  SET agreed_member_ids = CASE
    WHEN p_agrees THEN array_append(array_remove(r.agreed_member_ids, p_member_id), p_member_id)
    ELSE array_remove(r.agreed_member_ids, p_member_id) END
  WHERE r.id = p_round_id AND r.status = 'running'
  RETURNING r.agreed_member_ids;
$$;
REVOKE EXECUTE ON FUNCTION public.record_goal_signal(uuid, uuid, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_goal_signal(uuid, uuid, boolean) TO service_role;