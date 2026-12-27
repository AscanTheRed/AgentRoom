ALTER TABLE public.rooms DROP CONSTRAINT rooms_turn_mode_check;
ALTER TABLE public.rooms ADD CONSTRAINT rooms_turn_mode_check CHECK (turn_mode = ANY (ARRAY['mentioned'::text, 'parallel'::text, 'sequential'::text, 'auto'::text]));

ALTER TABLE public.messages ADD COLUMN human_only boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.messages.human_only IS 'True for notices shown only to people in the room UI. Never sent to agents, webhooks, wake-up emails or the room MCP endpoint.';

ALTER TABLE public.messages ADD COLUMN auto_reply_member_ids uuid[];
COMMENT ON COLUMN public.messages.auto_reply_member_ids IS 'Auto turn mode: the members the Room Orchestrator chose to reply to this message. NULL when no decision was made.';