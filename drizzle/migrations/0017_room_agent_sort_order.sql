ALTER TABLE public.room_members ADD COLUMN sort_order integer;

COMMENT ON COLUMN public.room_members.sort_order IS 'Position of an agent in its room (0 first). NULL sorts last, then created_at. Written only by server code.';

-- Keep the order rooms have today: agents by the time they were added.
UPDATE public.room_members AS m
SET sort_order = ranked.position
FROM (
  SELECT id, (row_number() OVER (PARTITION BY room_id ORDER BY created_at, id) - 1)::integer AS position
  FROM public.room_members
  WHERE kind <> 'user'
) AS ranked
WHERE ranked.id = m.id;

CREATE INDEX room_members_room_order_idx ON public.room_members (room_id, sort_order, created_at);

-- The browser may still only update last_read_at: the order is saved through a server function.
REVOKE UPDATE (sort_order), INSERT (sort_order) ON public.room_members FROM anon, authenticated;