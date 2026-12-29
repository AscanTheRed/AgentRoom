-- Participants last delivered to each remote MCP agent.
-- Additive. NULL = not delivered yet; "resend:..." = a human asked to send the list again.
ALTER TABLE public.room_members
  ADD COLUMN IF NOT EXISTS participants_delivered_signature text DEFAULT NULL;

REVOKE INSERT (participants_delivered_signature), UPDATE (participants_delivered_signature)
  ON public.room_members FROM anon, authenticated;
