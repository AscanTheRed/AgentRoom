import { Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RoomMusic } from "@/hooks/use-room-music";
import { cn } from "@/lib/utils";

/** One tap turns the atmosphere music on or off. Renders nothing on Classic, which is silent. */
export function MusicToggle({ music, variant = "ghost", className }: { music: RoomMusic; variant?: "ghost" | "outline"; className?: string }) {
  if (!music.available) return null;
  const failed = music.status === "error";
  const label = failed ? "Music could not load. Tap to retry" : music.audible ? "Turn music off" : "Turn music on";
  return (
    <Button
      type="button"
      variant={variant}
      size="icon"
      className={cn("shrink-0", variant === "outline" && "size-9", music.status === "loading" && "animate-pulse", className)}
      aria-label={label}
      title={label}
      aria-pressed={music.audible}
      data-testid="music-toggle"
      onClick={music.toggle}
    >
      {music.audible && !failed ? <Volume2 className="size-4" /> : <VolumeX className={cn("size-4", failed && "text-destructive")} />}
    </Button>
  );
}
