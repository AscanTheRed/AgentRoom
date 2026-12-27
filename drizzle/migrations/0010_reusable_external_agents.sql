ALTER TABLE public.agents DROP CONSTRAINT agents_connector_check;
ALTER TABLE public.agents ADD CONSTRAINT agents_connector_check CHECK (connector = ANY (ARRAY['mcp_remote'::text, 'openai_compatible'::text, 'external'::text]));

CREATE TABLE public.agent_mcp_tokens (
  agent_id uuid PRIMARY KEY REFERENCES public.agents(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  token_hint text NOT NULL,
  token_revoked_at timestamptz,
  token_last_used_at timestamptz,
  webhook_url text,
  webhook_secret_enc text,
  webhook_trigger text NOT NULL DEFAULT 'all' CHECK (webhook_trigger IN ('all', 'mention')),
  last_webhook_at timestamptz,
  last_webhook_status integer,
  last_webhook_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.agent_mcp_tokens FROM anon, authenticated;
GRANT ALL ON public.agent_mcp_tokens TO service_role;
ALTER TABLE public.agent_mcp_tokens ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.agent_mcp_tokens IS 'Reusable external agent credentials. Server only: no client grants and no policies.';