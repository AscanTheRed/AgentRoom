-- Image sharing via vision descriptions.
-- Additive and safe:
--   agents.supports_vision: NULL = not explicitly set (auto-detection may apply), true = enabled, false = explicitly disabled.
--   messages.image_path / image_mime / image_description: optional single attached image and its neutral description.
--   messages_body_check: allow empty body when an image is attached.

ALTER TABLE public.agents
  ADD COLUMN IF NOT EXISTS supports_vision boolean DEFAULT NULL;

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS image_path text,
  ADD COLUMN IF NOT EXISTS image_mime text,
  ADD COLUMN IF NOT EXISTS image_description text;

ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS messages_body_check;

ALTER TABLE public.messages
  ADD CONSTRAINT messages_body_check
  CHECK (
    (image_path IS NULL AND char_length(body) BETWEEN 1 AND 20000)
    OR (image_path IS NOT NULL AND char_length(body) BETWEEN 0 AND 20000)
  );
