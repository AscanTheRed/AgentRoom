ALTER TABLE public.agents DROP CONSTRAINT agents_connector_check;
ALTER TABLE public.agents ADD CONSTRAINT agents_connector_check CHECK (connector = ANY (ARRAY['mcp_remote'::text, 'openai_compatible'::text, 'external'::text, 'local_browser'::text]));

-- Set for Local LLM agents only (both roads): which local runner the owner picked.
ALTER TABLE public.agents ADD COLUMN local_runner text;
ALTER TABLE public.agents ADD CONSTRAINT agents_local_runner_check CHECK (local_runner IS NULL OR local_runner = ANY (ARRAY['lmstudio'::text, 'ollama'::text, 'atomic'::text, 'custom'::text]));

-- Natural needs a model for the Room Orchestrator: an API agent or a Local LLM agent, enabled in
-- the room or saved by the room owner.
CREATE OR REPLACE FUNCTION public.room_auto_mode_available(p_room_id uuid, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.agents a
    WHERE a.connector IN ('openai_compatible', 'local_browser')
      AND (
        a.owner_id = p_owner_id
        OR a.id IN (SELECT m.agent_id FROM public.room_members m WHERE m.room_id = p_room_id AND m.enabled AND m.agent_id IS NOT NULL)
      )
  );
$$;
REVOKE EXECUTE ON FUNCTION public.room_auto_mode_available(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A turn waiting for the owner's browser to ask the model on their own PC. Server-only: rows are
-- handed out and answered through server functions that check ownership and room membership.
CREATE TABLE public.local_agent_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.room_members(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  prompt jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'done', 'failed')),
  reply_text text,
  reply_note jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz
);
REVOKE ALL ON public.local_agent_turns FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.local_agent_turns TO service_role;
ALTER TABLE public.local_agent_turns ENABLE ROW LEVEL SECURITY;
CREATE INDEX local_agent_turns_owner_room_idx ON public.local_agent_turns (owner_id, room_id, status);
CREATE INDEX local_agent_turns_room_idx ON public.local_agent_turns (room_id);
CREATE INDEX local_agent_turns_member_idx ON public.local_agent_turns (member_id);
CREATE INDEX local_agent_turns_agent_idx ON public.local_agent_turns (agent_id);