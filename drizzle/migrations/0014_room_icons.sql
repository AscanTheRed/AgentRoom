ALTER TABLE public.rooms ADD COLUMN icon_url text;
GRANT SELECT (icon_url) ON public.rooms TO authenticated;
CREATE INDEX rooms_icon_url_idx ON public.rooms (icon_url) WHERE icon_url IS NOT NULL;

DROP POLICY "Users read own and room avatars" ON storage.objects;
CREATE POLICY "Users read own and room avatars" ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'avatars'
  AND (
    (storage.foldername(name))[1] = ((select auth.uid()))::text
    OR EXISTS (
      SELECT 1 FROM public.room_members m
      WHERE m.avatar_url = ('upload:' || objects.name)
        AND m.room_id IN (SELECT public.user_room_ids())
    )
    OR EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.icon_url = ('upload:' || objects.name)
        AND r.id IN (SELECT public.user_room_ids())
    )
  )
);