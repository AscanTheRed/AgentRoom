ALTER TABLE public.agents ADD COLUMN accent_color text CONSTRAINT agents_accent_color_check CHECK (accent_color IS NULL OR accent_color IN ('pink','blue','violet','emerald','amber','coral','cyan','lime'));
ALTER TABLE public.profiles ADD COLUMN accent_color text CONSTRAINT profiles_accent_color_check CHECK (accent_color IS NULL OR accent_color IN ('pink','blue','violet','emerald','amber','coral','cyan','lime'));
ALTER TABLE public.room_members ADD COLUMN accent_color text CONSTRAINT room_members_accent_color_check CHECK (accent_color IS NULL OR accent_color IN ('pink','blue','violet','emerald','amber','coral','cyan','lime'));

REVOKE INSERT (accent_color), UPDATE (accent_color) ON public.agents FROM anon, authenticated;
REVOKE INSERT (accent_color), UPDATE (accent_color) ON public.profiles FROM anon, authenticated;
REVOKE INSERT (accent_color), UPDATE (accent_color) ON public.room_members FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fill_member_avatar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.kind = 'user' THEN
    SELECT avatar_url, accent_color INTO NEW.avatar_url, NEW.accent_color FROM public.profiles WHERE id = NEW.user_id;
  ELSIF NEW.kind = 'agent' THEN
    SELECT avatar_url, accent_color INTO NEW.avatar_url, NEW.accent_color FROM public.agents WHERE id = NEW.agent_id;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.sync_agent_member()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at := now();
  IF NEW.name IS DISTINCT FROM OLD.name OR NEW.role IS DISTINCT FROM OLD.role OR NEW.avatar_url IS DISTINCT FROM OLD.avatar_url OR NEW.accent_color IS DISTINCT FROM OLD.accent_color THEN
    UPDATE public.room_members SET display_name = NEW.name, role = NEW.role, avatar_url = NEW.avatar_url, accent_color = NEW.accent_color WHERE agent_id = NEW.id;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.sync_profile_member_name()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at := now();
  IF NEW.display_name IS DISTINCT FROM OLD.display_name OR NEW.avatar_url IS DISTINCT FROM OLD.avatar_url OR NEW.accent_color IS DISTINCT FROM OLD.accent_color THEN
    UPDATE public.room_members SET display_name = NEW.display_name, avatar_url = NEW.avatar_url, accent_color = NEW.accent_color WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END $function$;