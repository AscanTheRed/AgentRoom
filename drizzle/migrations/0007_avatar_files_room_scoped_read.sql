DROP POLICY "Signed-in users read avatars" ON storage.objects;

CREATE POLICY "Users read own and room avatars" ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      (storage.foldername(name))[1] = (select auth.uid())::text
      OR EXISTS (
        SELECT 1 FROM public.room_members m
        WHERE m.avatar_url = 'upload:' || storage.objects.name
          AND m.room_id IN (SELECT public.user_room_ids())
      )
    )
  );

CREATE INDEX room_members_upload_avatar_idx ON public.room_members (avatar_url) WHERE avatar_url LIKE 'upload:%';