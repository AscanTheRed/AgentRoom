ALTER TABLE public.room_mcp_tokens
  ADD COLUMN last_webhook_at timestamptz,
  ADD COLUMN last_webhook_status integer,
  ADD COLUMN last_webhook_error text;