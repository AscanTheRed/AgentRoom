// The You tab on phones (below 768px): profile, reading and appearance, Help and Log out.
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, CircleHelp, LogOut, Pencil, Sparkles, Type, Volume2, VolumeX } from "lucide-react";
import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import type { RoomMusic } from "@/hooks/use-room-music";
import { cn } from "@/lib/utils";
import { ParticipantAvatar } from "../Avatar";
import { ProfileDialog } from "../ProfileDialog";
import { MobileTextSizeControl } from "./MobileTextSize";

const card = "rounded-2xl border border-border/60 bg-card/80 p-1 backdrop-blur-sm";
const heading = "px-3 pt-2 font-mono text-[11px] font-semibold uppercase tracking-widest text-primary";
const row = "grid min-h-12 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 text-left text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60";

export function MobileYouTab({
  profile,
  music,
  atmosphereTheme,
  onOpenAtmosphere,
}: {
  profile: { displayName: string; email: string; avatarUrl: string | null };
  music: Pick<RoomMusic, "available" | "audible" | "status" | "toggle">;
  /** The saved Home theme's name, e.g. Stardust. */
  atmosphereTheme: string;
  onOpenAtmosphere: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [profileOpen, setProfileOpen] = useState(false);
  const failed = music.status === "error";

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await fetch("/api/public/leave-session", { method: "POST" }).catch(() => undefined);
    void navigate({ to: "/", replace: true });
  }


  return (
    <div data-testid="mobile-you-tab" className="flex min-w-0 flex-1 flex-col pb-24 md:hidden">
      <div className="sticky top-0 z-10 shrink-0 border-b border-border/60 bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="flex h-14 items-center px-4">
          <h1 className="truncate text-lg font-semibold">You</h1>
        </div>
      </div>
      <div className="space-y-3 px-3 py-3">
        <section aria-label="Profile" className={cn(card, "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 p-3")}>
          <ParticipantAvatar value={profile.avatarUrl} name={profile.displayName} className="size-12 text-base" />
          <span className="min-w-0">
            <span className="block truncate font-semibold">{profile.displayName}</span>
          </span>
          <button type="button" onClick={() => setProfileOpen(true)} className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-border/60 bg-card/60 px-3 text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            <Pencil className="size-3.5" aria-hidden="true" /> Edit profile
          </button>
        </section>

        <section aria-label="Reading & Appearance" className={card}>
          <p className={heading}>Reading & Appearance</p>
          <div data-testid="mobile-you-text-size" className="px-3 py-2">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Type className="size-4 text-muted-foreground" aria-hidden="true" /> Chat text size
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">How large messages appear in rooms on this phone.</p>
            <MobileTextSizeControl className="mt-2" />
          </div>
          {music.available ? (
            <div className="grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-1.5">
              {music.audible && !failed ? <Volume2 className="size-4 text-primary" aria-hidden="true" /> : <VolumeX className={cn("size-4", failed ? "text-destructive" : "text-muted-foreground")} aria-hidden="true" />}
              <label htmlFor="mobile-home-music-switch" className="min-w-0">
                <span className="block text-sm font-medium">Music {music.audible ? "ON" : "OFF"}</span>
                <span className="block text-xs text-muted-foreground">
                  {failed ? "Music could not load. Tap to retry" : music.audible ? "On iPhone, adjust volume with the side buttons" : "Muted"}
                </span>
              </label>
              <Switch id="mobile-home-music-switch" aria-label="Music" checked={music.audible} onCheckedChange={() => music.toggle()} className="mr-1 scale-125" />
            </div>
          ) : (
            <p className="flex min-h-12 items-center gap-3 px-3 text-sm text-muted-foreground">
              <VolumeX className="size-4" aria-hidden="true" /> Classic theme has no music
            </p>
          )}
          <button type="button" onClick={onOpenAtmosphere} className={row}>
            <Sparkles className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate font-medium">Atmosphere</span>
              <span className="block truncate text-xs text-muted-foreground">{atmosphereTheme}</span>
            </span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </button>
        </section>

        <section aria-label="Help & Account" className={card}>
          <p className={heading}>Help & Account</p>
          <Link to="/app/help" className={row}>
            <CircleHelp className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="truncate font-medium">Help</span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
          <button type="button" onClick={() => void signOut()} className={row}>
            <LogOut className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="truncate font-medium">Log out</span>
            <span />
          </button>
        </section>
      </div>
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
    </div>
  );
}
