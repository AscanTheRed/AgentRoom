ALTER TABLE public.profiles DROP CONSTRAINT profiles_avatar_ck;
ALTER TABLE public.agents DROP CONSTRAINT agents_avatar_ck;
ALTER TABLE public.room_members DROP CONSTRAINT room_members_avatar_ck;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_avatar_ck CHECK (avatar_url IS NULL OR (char_length(avatar_url) <= 1000 AND avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]+|upload:[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|gif))$'));
ALTER TABLE public.agents ADD CONSTRAINT agents_avatar_ck CHECK (avatar_url IS NULL OR (char_length(avatar_url) <= 1000 AND avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]+|upload:[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|gif))$'));
ALTER TABLE public.room_members ADD CONSTRAINT room_members_avatar_ck CHECK (avatar_url IS NULL OR (char_length(avatar_url) <= 1000 AND avatar_url ~ '^(preset:[a-z0-9-]{1,40}|https://[^[:space:]]+|upload:[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|gif))$'));