-- Character recognition in shared images.
-- Additive.
-- agents.appearance / room_members.appearance:
--   NULL = use the default appearance of a matching Animates companion, if any;
--   ''   = the user cleared the field, so this agent is not recognized;
--   text = the appearance the user saved.
-- room_members.appearance is used only for room-specific incoming agents, which have no agents row.
-- messages.image_recognized_member_ids: room members clearly recognized in the image, or NULL/empty when none.

ALTER TABLE public.agents
  ADD COLUMN IF NOT EXISTS appearance text DEFAULT NULL;

ALTER TABLE public.room_members
  ADD COLUMN IF NOT EXISTS appearance text DEFAULT NULL;

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS image_recognized_member_ids uuid[] DEFAULT NULL;
