-- Remembers which kind of incoming agent was added: 'grokbot', 'muse' or 'other'.
-- Additive and safe: existing rows are backfilled from is_muse (Muse -> 'muse', everything else -> 'other').
-- Existing Grok Bot agents are not guessed from their name, so they stay 'other' and keep today's generic fields.
ALTER TABLE public.agent_mcp_tokens
  ADD COLUMN IF NOT EXISTS incoming_kind text;

UPDATE public.agent_mcp_tokens
SET incoming_kind = CASE WHEN is_muse THEN 'muse' ELSE 'other' END
WHERE incoming_kind IS NULL;

-- Same memory for a token created for one room in Room settings.
ALTER TABLE public.room_mcp_tokens
  ADD COLUMN IF NOT EXISTS incoming_kind text;

UPDATE public.room_mcp_tokens
SET incoming_kind = CASE WHEN is_muse THEN 'muse' ELSE 'other' END
WHERE incoming_kind IS NULL;
