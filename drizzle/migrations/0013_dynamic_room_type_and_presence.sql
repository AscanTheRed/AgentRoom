-- The type a room was created with, so a room that returns to agent-only knows whether to ask for a schedule.
ALTER TABLE public.rooms
  ADD COLUMN initial_room_type text NOT NULL DEFAULT 'human' CHECK (initial_room_type IN ('human', 'agent_only'));
UPDATE public.rooms SET initial_room_type = room_type;

-- Membership (visibility, ownership) is separate from being inside the conversation.
ALTER TABLE public.room_members
  ADD COLUMN in_room boolean NOT NULL DEFAULT true;
UPDATE public.room_members m
  SET in_room = false
  FROM public.rooms r
  WHERE r.id = m.room_id AND r.room_type = 'agent_only' AND m.kind = 'user';

CREATE INDEX room_members_humans_inside_idx ON public.room_members (room_id) WHERE kind = 'user' AND in_room;