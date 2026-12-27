// Everything the desktop header keeps in its toolbar, as one bottom sheet on phones.
import { ChevronRight, Download, FileText, Lock, Pencil, Settings, Sparkles, Type, Volume2, VolumeX } from "lucide-react";
import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import type { RoomMusic } from "@/hooks/use-room-music";
import type { Tables } from "@/integrations/supabase/types";
import { OWNER_ONLY_HINT } from "@/lib/permissions";
import { MAX_ROUNDS_HINT } from "@/lib/turns";
import { cn } from "@/lib/utils";
import { MobileTextSizeControl } from "./MobileTextSize";

type Room = Tables<"rooms">;

function Row({ icon, label, detail, disabled, onClick }: { icon: ReactNode; label: string; detail?: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="grid min-h-12 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 text-left text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60 disabled:opacity-60"
    >
      <span className="text-muted-foreground">{icon}</span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{label}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
    </button>
  );
}

export function MobileRoomToolsSheet({
  open,
  onOpenChange,
  room,
  owner,
  agentOnly,
  music,
  atmosphereTheme,
  downloading,
  maxRoundsPending,
  onOpenAtmosphere,
  onOpenSummary,
  onDownload,
  onRename,
  onMaxRounds,
  onOpenSettings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: Pick<Room, "turn_mode" | "max_auto_turns">;
  owner: boolean;
  agentOnly: boolean;
  music: Pick<RoomMusic, "available" | "audible" | "status" | "toggle">;
  /** The saved theme's name, e.g. Stardust. */
  atmosphereTheme: string;
  downloading: boolean;
  maxRoundsPending: boolean;
  onOpenAtmosphere: () => void;
  onOpenSummary: () => void;
  onDownload: () => void;
  onRename: () => void;
  onMaxRounds: (rounds: number) => void;
  onOpenSettings: () => void;
}) {
  // A dialog opened from here replaces the sheet instead of stacking on it.
  const leave = (action: () => void) => () => {
    onOpenChange(false);
    action();
  };
  const failed = music.status === "error";
  const sequential = !agentOnly && room.turn_mode === "sequential";

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl border-border/60 bg-background/95 px-3 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl md:hidden">
        <SheetTitle className="px-3 text-base">Room tools</SheetTitle>
        <SheetDescription className="sr-only">Atmosphere and music, summary, download, rename and settings for this room.</SheetDescription>

        <section aria-label="Atmosphere & Music" data-testid="mobile-atmosphere-music" className="mt-3 rounded-2xl border border-border/60 bg-card/60 p-1">
          <p className="px-3 pt-2 font-mono text-[11px] font-semibold uppercase tracking-widest text-primary">Atmosphere & Music</p>
          {music.available ? (
            <div className="grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-1.5">
              {music.audible && !failed ? <Volume2 className="size-4 text-primary" aria-hidden="true" /> : <VolumeX className={cn("size-4", failed ? "text-destructive" : "text-muted-foreground")} aria-hidden="true" />}
              <label htmlFor="mobile-music-switch" className="min-w-0">
                <span className="block text-sm font-medium">Music {music.audible ? "ON" : "OFF"}</span>
                <span className="block text-xs text-muted-foreground">
                  {failed ? "Music could not load. Tap to retry" : music.audible ? "On iPhone, adjust volume with the side buttons" : "Muted"}
                </span>
              </label>
              <Switch id="mobile-music-switch" aria-label="Music" checked={music.audible} onCheckedChange={() => music.toggle()} className="mr-1 scale-125" />
            </div>
          ) : (
            <p className="flex min-h-12 items-center gap-3 px-3 text-sm text-muted-foreground">
              <VolumeX className="size-4" aria-hidden="true" /> Classic theme has no music
            </p>
          )}
          <Row icon={<Sparkles className="size-4" />} label="Atmosphere" detail={atmosphereTheme} onClick={leave(onOpenAtmosphere)} />
        </section>

        <section aria-label="Text size" data-testid="mobile-text-size" className="mt-2 rounded-2xl border border-border/60 bg-card/60 px-3 py-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Type className="size-4 text-muted-foreground" aria-hidden="true" /> Text size
          </p>
          <MobileTextSizeControl className="mt-2" />
        </section>

        <div className="mt-2 space-y-0.5">
          <Row icon={<FileText className="size-4" />} label="Summary" detail="Discussed, decided and still open" onClick={leave(onOpenSummary)} />
          <Row icon={<Download className="size-4" />} label={downloading ? "Preparing transcript…" : "Download transcript"} detail="The whole chat as a text file" disabled={downloading} onClick={onDownload} />
          {owner && <Row icon={<Pencil className="size-4" />} label="Rename room" onClick={leave(onRename)} />}
          {sequential && (
            <div data-testid="mobile-max-rounds" className="rounded-xl px-3 py-2">
              <p className="text-sm font-medium">Max rounds</p>
              <p className="text-xs text-muted-foreground">{MAX_ROUNDS_HINT}</p>
              <div role="radiogroup" aria-label="Max rounds" className="mt-2 grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={room.max_auto_turns === n}
                    aria-label={`Max ${n} ${n === 1 ? "round" : "rounds"}`}
                    disabled={!owner || maxRoundsPending}
                    onClick={() => room.max_auto_turns !== n && onMaxRounds(n)}
                    className={cn(
                      "h-11 rounded-lg border text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
                      room.max_auto_turns === n ? "border-primary bg-primary text-primary-foreground" : "border-border/60 bg-card/60",
                      !owner && room.max_auto_turns !== n && "opacity-50",
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
              {!owner && (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Lock className="size-3 shrink-0" /> {OWNER_ONLY_HINT}
                </p>
              )}
            </div>
          )}
          <Row icon={<Settings className="size-4" />} label="Room settings" detail="Members, invites, agents" onClick={leave(onOpenSettings)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
