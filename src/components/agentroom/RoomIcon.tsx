import { useRef, useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Bot, Hash, Repeat, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { ROOM_ICON_ACCEPT, roomIconUploadPath } from "@/lib/avatars";
import { profileQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { ParticipantAvatar, useAvatarSrc } from "./Avatar";

type IconRoom = {
  icon_url: string | null;
  kind?: string;
  room_type?: string;
  partner?: { avatar_url: string | null; display_name: string; role: string | null } | null;
};

/** A room's picture. Without an uploaded icon it shows the 1:1 agent, the agent-only loop, or the # symbol. */
export function RoomIcon({ room, className }: { room: IconRoom; className?: string }) {
  const src = useAvatarSrc(room.icon_url);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = src !== null && failedSrc !== src;
  return (
    <span
      aria-hidden="true"
      data-testid="room-icon"
      data-custom={showImage ? "true" : "false"}
      className={cn("inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary text-muted-foreground", className)}
    >
      {showImage ? (
        <img src={src} alt="" width={72} height={72} decoding="async" className="size-full object-cover" onError={() => setFailedSrc(src)} />
      ) : room.partner ? (
        <ParticipantAvatar value={room.partner.avatar_url} name={room.partner.display_name} role={room.partner.role} className="size-full rounded-none" />
      ) : room.room_type === "agent_only" ? (
        <Repeat className="size-1/2" />
      ) : room.kind === "direct" ? (
        <Bot className="size-1/2" />
      ) : (
        <Hash className="size-1/2" />
      )}
    </span>
  );
}

/** Upload icon / Remove icon. The file is stored at once; `onChange` receives the value to save with the room. */
export function RoomIconField({
  value,
  onChange,
  disabled = false,
  busy = false,
}: {
  value: string | null;
  onChange: (next: string | null) => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const { data: profile } = useSuspenseQuery(profileQuery());
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function upload(file: File) {
    const target = roomIconUploadPath(profile.id, crypto.randomUUID(), file.type, file.size);
    if ("error" in target) {
      toast.error(target.error);
      return;
    }
    setUploading(true);
    const { error } = await supabase.storage.from("avatars").upload(target.path, file, { contentType: file.type });
    setUploading(false);
    if (error) toast.error("The icon could not be uploaded.");
    else onChange(`upload:${target.path}`);
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        Room icon <span className="font-normal text-muted-foreground">(optional)</span>
      </p>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
        <RoomIcon room={{ icon_url: value }} className="size-14 rounded-xl" />
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              type="file"
              accept={ROOM_ICON_ACCEPT}
              className="hidden"
              aria-label="Room icon image"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }}
            />
            <Button type="button" size="sm" className="gap-1.5" disabled={disabled || uploading || busy} onClick={() => fileRef.current?.click()}>
              <Upload className="size-3.5" /> {uploading ? "Uploading…" : "Upload icon"}
            </Button>
            <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={disabled || uploading || busy || !value} onClick={() => onChange(null)}>
              <X className="size-3.5" /> Remove icon
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">PNG or JPG, up to 2 MB; square works best. Without an icon the room keeps the # symbol.</p>
        </div>
      </div>
    </div>
  );
}
