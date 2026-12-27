CREATE SEQUENCE public.messages_seq_seq AS bigint;
REVOKE ALL ON SEQUENCE public.messages_seq_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.messages_seq_seq TO service_role;

ALTER TABLE public.messages ADD COLUMN seq bigint;
ALTER TABLE public.messages ADD COLUMN idempotency_key text;

UPDATE public.messages m
SET seq = o.rn
FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS rn FROM public.messages) o
WHERE m.id = o.id;

SELECT setval('public.messages_seq_seq', COALESCE((SELECT max(seq) FROM public.messages), 0) + 1, false);

ALTER TABLE public.messages ALTER COLUMN seq SET DEFAULT nextval('public.messages_seq_seq');
ALTER TABLE public.messages ALTER COLUMN seq SET NOT NULL;
ALTER SEQUENCE public.messages_seq_seq OWNED BY public.messages.seq;

CREATE UNIQUE INDEX messages_seq_key ON public.messages (seq);
CREATE INDEX messages_room_seq_idx ON public.messages (room_id, seq);
CREATE UNIQUE INDEX messages_sender_idempotency_key ON public.messages (sender_member_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Numbers are handed out one room at a time, so within a room a higher number is never
-- visible before a lower one: a reader that resumes after number N cannot miss a message.
CREATE FUNCTION public.assign_message_seq() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.room_id::text, 7421));
  NEW.seq := nextval('public.messages_seq_seq');
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_message_seq() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER messages_assign_seq BEFORE INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.assign_message_seq();

ALTER TABLE public.agent_mcp_tokens
  ADD COLUMN is_muse boolean NOT NULL DEFAULT false,
  ADD COLUMN muse_email text,
  ADD COLUMN last_listen_at timestamptz,
  ADD COLUMN wake_sent_at timestamptz;

ALTER TABLE public.room_mcp_tokens
  ADD COLUMN is_muse boolean NOT NULL DEFAULT false,
  ADD COLUMN muse_email text,
  ADD COLUMN last_listen_at timestamptz,
  ADD COLUMN wake_sent_at timestamptz;