ALTER TABLE public.room_mcp_tokens
  ADD COLUMN webhook_url text,
  ADD COLUMN webhook_secret_enc text,
  ADD COLUMN webhook_trigger text NOT NULL DEFAULT 'all' CHECK (webhook_trigger IN ('all', 'mention'));