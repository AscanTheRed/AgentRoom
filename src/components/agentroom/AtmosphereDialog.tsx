import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { isIosDevice, type RoomMusic } from "@/hooks/use-room-music";
import {
  ATMOSPHERES,
  atmosphereThumbUrl,
  getDefaultAtmosphereDim,
  isMobileAtmosphereViewport,
  type AtmosphereId,
  type AtmospherePreference,
  type AtmosphereSurface,
  type MusicPreference,
} from "@/lib/room-atmospheres";
import { cn } from "@/lib/utils";

/** The slider stops at 90%: darker than that hides the art altogether. */
const DIM_SLIDER_MAX = 90;

function Picker({
  surface,
  saved,
  music,
  onPreview,
  onSave,
  onCancel,
}: {
  surface: AtmosphereSurface;
  saved: AtmospherePreference;
  music: RoomMusic;
  onPreview: (preference: AtmospherePreference) => void;
  onSave: (preference: AtmospherePreference) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(saved);
  const change = (next: AtmospherePreference) => {
    setDraft(next);
    onPreview(next);
  };
  const pick = (theme: AtmosphereId) => {
    if (theme === draft.theme) return;
    // Coming from Classic there is no dimming chosen yet, so start from the theme's recommended one.
    const seed = draft.theme === "classic" && theme !== "classic";
    change({ ...draft, theme, dim: seed ? getDefaultAtmosphereDim(theme, { surface, mobile: isMobileAtmosphereViewport() }) : draft.dim });
  };
  const classic = draft.theme === "classic";
  // Music is previewed like the theme. It starts as it sounds now: a saved "on" that no tap has
  // started yet shows as off, so opening the dialog never starts sound by itself.
  const [sound, setSound] = useState<MusicPreference>({ enabled: music.savedAudible, volume: music.saved.volume });
  const [soundTouched, setSoundTouched] = useState(false);
  const changeSound = (next: MusicPreference) => {
    setSound(next);
    setSoundTouched(true);
    music.setPreview(next);
  };
  const musicOn = sound.enabled && !classic;
  const volumePercent = Math.round(sound.volume * 100);
  const ios = isIosDevice();
  const percent = Math.min(DIM_SLIDER_MAX, Math.round(draft.dim * 100));

  return (
    <>
      <div role="radiogroup" aria-label="Atmosphere theme" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ATMOSPHERES.map((theme) => {
          const active = theme.id === draft.theme;
          return (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={active}
              data-testid={`atmosphere-${theme.id}`}
              onClick={() => pick(theme.id)}
              className={cn(
                "relative overflow-hidden rounded-lg border text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                active ? "border-primary ring-2 ring-primary" : "hover:border-primary/50",
              )}
            >
              {theme.id === "classic" ? (
                <span className="block aspect-video w-full bg-background" />
              ) : (
                <img src={atmosphereThumbUrl(theme.id)} alt="" width={320} height={180} loading="lazy" className="block aspect-video w-full object-cover" />
              )}
              <span className="block truncate bg-card px-2 py-1.5 text-xs font-medium">{theme.label}</span>
              {active && (
                <span className="absolute right-1.5 top-1.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-3.5" aria-hidden="true" />
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="atmosphere-dim">Dimming</Label>
            <span className="text-xs tabular-nums text-muted-foreground">{percent}%</span>
          </div>
          <Slider
            id="atmosphere-dim"
            aria-label="Dimming"
            min={0}
            max={DIM_SLIDER_MAX}
            step={1}
            disabled={classic}
            value={[percent]}
            onValueChange={(v) => change({ ...draft, dim: (v[0] ?? 0) / 100 })}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="atmosphere-motion">Animations</Label>
          <Switch id="atmosphere-motion" disabled={classic} checked={draft.motion} onCheckedChange={(motion) => change({ ...draft, motion })} />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <Label htmlFor="atmosphere-music">Music</Label>
              {classic && <p className="text-xs text-muted-foreground">Classic is silent</p>}
            </div>
            <Switch
              id="atmosphere-music"
              disabled={classic}
              checked={musicOn}
              onCheckedChange={(enabled) => {
                // Sound must be unlocked inside this tap, before anything is loaded.
                if (enabled) music.arm();
                changeSound({ ...sound, enabled });
              }}
            />
          </div>
          {musicOn && music.status === "loading" && (
            <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Loading music…
            </p>
          )}
          {musicOn && music.status === "error" && (
            <div role="alert" className="flex items-center justify-between gap-2 text-xs text-destructive">
              <span>The music could not be loaded.</span>
              <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={music.retry}>
                Retry
              </Button>
            </div>
          )}
          {musicOn &&
            (ios ? (
              <p className="text-xs text-muted-foreground">Use device volume buttons on iOS</p>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="atmosphere-volume">Volume</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">{volumePercent}%</span>
                </div>
                <Slider
                  id="atmosphere-volume"
                  aria-label="Volume"
                  min={0}
                  max={100}
                  step={1}
                  value={[volumePercent]}
                  onValueChange={(v) => changeSound({ ...sound, volume: (v[0] ?? 0) / 100 })}
                />
              </div>
            ))}
        </div>
      </div>
      <DialogFooter className="gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => {
            // An untouched music choice is left exactly as it was saved.
            if (soundTouched) music.save(sound);
            onSave(draft);
          }}
        >
          Save
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Chooses a personal atmosphere. Every change is previewed live behind the dialog through
 * `onPreview`; only Save keeps it, and closing any other way reverts with `onPreview(null)`.
 * Music is previewed and reverted the same way through `music.setPreview`.
 */
export function AtmosphereDialog({
  open,
  onOpenChange,
  surface,
  saved,
  music,
  onPreview,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  surface: AtmosphereSurface;
  saved: AtmospherePreference;
  music: RoomMusic;
  onPreview: (preference: AtmospherePreference | null) => void;
  onSave: (preference: AtmospherePreference) => void;
}) {
  const close = () => {
    onPreview(null);
    music.setPreview(null);
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{surface === "home" ? "Home atmosphere" : "Room atmosphere"}</DialogTitle>
          <DialogDescription>Only visible to you on this device.</DialogDescription>
        </DialogHeader>
        <Picker
          surface={surface}
          saved={saved}
          music={music}
          onPreview={onPreview}
          onCancel={close}
          onSave={(preference) => {
            onSave(preference);
            onPreview(null);
            music.setPreview(null);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
