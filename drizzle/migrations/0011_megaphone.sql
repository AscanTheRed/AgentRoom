CREATE TABLE public.megaphone_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX megaphone_broadcasts_user_idx ON public.megaphone_broadcasts (user_id, created_at DESC);
REVOKE ALL ON public.megaphone_broadcasts FROM anon, authenticated;
GRANT SELECT ON public.megaphone_broadcasts TO authenticated;
GRANT ALL ON public.megaphone_broadcasts TO service_role;
ALTER TABLE public.megaphone_broadcasts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own broadcasts" ON public.megaphone_broadcasts FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

CREATE TABLE public.megaphone_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id uuid NOT NULL REFERENCES public.megaphone_broadcasts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  room_id uuid REFERENCES public.rooms(id) ON DELETE SET NULL,
  user_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  reply_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'waiting_external', 'replied', 'error')),
  error text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX megaphone_deliveries_broadcast_idx ON public.megaphone_deliveries (broadcast_id);
CREATE INDEX megaphone_deliveries_user_idx ON public.megaphone_deliveries (user_id, created_at DESC);
CREATE INDEX megaphone_deliveries_agent_idx ON public.megaphone_deliveries (agent_id);
CREATE INDEX megaphone_deliveries_room_idx ON public.megaphone_deliveries (room_id);
CREATE INDEX megaphone_deliveries_user_message_idx ON public.megaphone_deliveries (user_message_id);
CREATE INDEX megaphone_deliveries_reply_message_idx ON public.megaphone_deliveries (reply_message_id);
CREATE INDEX megaphone_deliveries_waiting_idx ON public.megaphone_deliveries (agent_id, room_id, created_at) WHERE status = 'waiting_external';
REVOKE ALL ON public.megaphone_deliveries FROM anon, authenticated;
GRANT SELECT ON public.megaphone_deliveries TO authenticated;
GRANT ALL ON public.megaphone_deliveries TO service_role;
ALTER TABLE public.megaphone_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own deliveries" ON public.megaphone_deliveries FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

CREATE OR REPLACE FUNCTION public.touch_megaphone_delivery() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER megaphone_deliveries_touch BEFORE UPDATE ON public.megaphone_deliveries FOR EACH ROW EXECUTE FUNCTION public.touch_megaphone_delivery();

ALTER PUBLICATION supabase_realtime ADD TABLE public.megaphone_deliveries;