DROP POLICY "Users read own avatar files" ON storage.objects;
CREATE POLICY "Signed-in users read avatars" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'avatars');

ALTER TABLE public.profiles DROP CONSTRAINT profiles_avatar_ck;
ALTER TABLE public.agents DROP CONSTRAINT agents_avatar_ck;
ALTER TABLE public.room_members DROP CONSTRAINT room_members_avatar_ck;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_avatar_ck CHECK (avatar_url IS NULL OR avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]{1,1000}|upload:[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|gif))$') NOT VALID;
ALTER TABLE public.agents ADD CONSTRAINT agents_avatar_ck CHECK (avatar_url IS NULL OR avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]{1,1000}|upload:[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|gif))$');
ALTER TABLE public.room_members ADD CONSTRAINT room_members_avatar_ck CHECK (avatar_url IS NULL OR avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]{1,1000}|upload:[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|gif))$') NOT VALID;