-- Restricted image audience.
-- Additive: messages.image_audience_member_ids is NULL when every agent may see the image
-- description, and lists the room member ids allowed to see it when a person shared an image
-- in a group room while @mentioning agents (not @everyone). Saved member ids stay stable when
-- agents are renamed, disabled or removed, so removing a mentioned agent never makes it public.

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS image_audience_member_ids uuid[] DEFAULT NULL;

-- Pre-existing images: derive the audience from the saved mentions, ignoring mentions of people.
-- A mentioned member that no longer exists still counts (fail closed).
UPDATE public.messages m
SET image_audience_member_ids = sub.ids
FROM (
  SELECT m2.id,
    ARRAY(
      SELECT mid
      FROM unnest(m2.mention_member_ids) AS mid
      WHERE NOT EXISTS (
        SELECT 1 FROM public.room_members rm
        WHERE rm.id = mid AND rm.kind = 'user'
      )
    ) AS ids
  FROM public.messages m2
  JOIN public.rooms r ON r.id = m2.room_id
  WHERE m2.image_description IS NOT NULL
    AND m2.sender_kind = 'user'
    AND r.kind <> 'direct'
    AND m2.body !~* '(^|[[:space:](])@everyone([^[:alnum:]_]|$)'
) sub
WHERE m.id = sub.id
  AND m.image_audience_member_ids IS NULL
  AND cardinality(sub.ids) > 0;
