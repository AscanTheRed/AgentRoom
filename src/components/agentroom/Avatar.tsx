import { useRef, useState } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Lock, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  AVATAR_ACCEPT,
  AVATAR_SETS,
  avatarUploadPath,
  initials,
  normalizeAvatar,
  resolveAvatar,
  type AvatarSet,
} from "@/lib/avatars";
import { OWNER_ONLY_HINT } from "@/lib/permissions";
import { profileQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

const FALLBACK_STYLES: Record<string, string> = {
  companion: "bg-companion/20 text-companion",
  advisor: "bg-advisor/20 text-advisor",
  specialist: "bg-specialist/20 text-specialist",
};

/** Uploaded avatars are readable by signed-in people only, so they are fetched with the session. */
export function useAvatarSrc(value: string | null | undefined): string | null {
  const source = resolveAvatar(value);
  const path = source?.kind === "upload" ? source.path : null;
  const { data } = useQuery({
    queryKey: ["avatar-file", path],
    enabled: path !== null,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { data: blob, error } = await supabase.storage.from("avatars").download(path ?? "");
      if (error) throw new Error("Avatar not available.");
      return URL.createObjectURL(blob);
    },
  });
  return source?.kind === "url" ? source.src : (data ?? null);
}

/** A participant's picture, falling back to their initials on a colour that matches their role. */
export function ParticipantAvatar({
  value,
  name,
  role = null,
  className,
}: {
  value: string | null | undefined;
  name: string;
  role?: string | null;
  className?: string;
}) {
  const src = useAvatarSrc(value);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = src !== null && failedSrc !== src;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-8 shrink-0 select-none items-center justify-center overflow-hidden rounded-full text-[11px] font-semibold",
        (role && FALLBACK_STYLES[role]) || "bg-secondary text-secondary-foreground",
        className,
      )}
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          width={64}
          height={64}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}

/** Choose a built-in avatar from three sets, upload an image, or paste an https image link. */
export function AvatarPicker({
  value,
  onChange,
  name,
  role = null,
  suggested,
  idPrefix,
}: {
  value: string | null;
  onChange: (next: string | null) => void;
  name: string;
  role?: string | null;
  suggested: AvatarSet;
  idPrefix: string;
}) {
  const { data: profile } = useSuspenseQuery(profileQuery());
  const fileRef = useRef<HTMLInputElement>(null);
  const [set, setSet] = useState<AvatarSet | null>(null);
  const [link, setLink] = useState("");
  const [uploading, setUploading] = useState(false);
  const shown = AVATAR_SETS.find((s) => s.id === (set ?? suggested)) ?? AVATAR_SETS[0];

  async function upload(file: File) {
    const target = avatarUploadPath(profile.id, crypto.randomUUID(), file.type, file.size);
    if ("error" in target) {
      toast.error(target.error);
      return;
    }
    setUploading(true);
    const { error } = await supabase.storage.from("avatars").upload(target.path, file, { contentType: file.type });
    setUploading(false);
    if (error) toast.error("The image could not be uploaded.");
    else onChange(`upload:${target.path}`);
  }

  function useLink() {
    try {
      onChange(normalizeAvatar(link, profile.id));
      setLink("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That link can't be used.");
    }
  }

  return (
    <div className="space-y-2">
      <Label>Avatar</Label>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-lg border p-3">
        <div className="flex flex-col items-center gap-1">
          <ParticipantAvatar value={value} name={name || "?"} role={role} className="size-14 text-base" />
          {value && (
            <button type="button" onClick={() => onChange(null)} className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground">
              <X className="size-3" /> Remove
            </button>
          )}
        </div>
        <div className="min-w-0 space-y-2">
          <div role="tablist" aria-label="Avatar sets" className="flex flex-wrap gap-1">
            {AVATAR_SETS.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={s.id === shown?.id}
                onClick={() => setSet(s.id)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs",
                  s.id === shown?.id ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {shown?.presets.map((p) => {
              const presetValue = `preset:${p.id}`;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-label={`${p.label} avatar`}
                  aria-pressed={value === presetValue}
                  onClick={() => onChange(presetValue)}
                  className={cn("rounded-full ring-offset-2 ring-offset-background", value === presetValue ? "ring-2 ring-primary" : "hover:ring-2 hover:ring-border")}
                >
                  <img src={`/avatars/${p.id}.svg`} alt="" width={40} height={40} className="size-10 rounded-full" />
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept={AVATAR_ACCEPT}
              className="hidden"
              aria-label="Upload avatar image"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }}
            />
            <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={uploading} onClick={() => fileRef.current?.click()}>
              <Upload className="size-3.5" /> {uploading ? "Uploading…" : "Upload"}
            </Button>
            <Input
              id={`${idPrefix}-avatar-link`}
              aria-label="Image link"
              type="url"
              inputMode="url"
              maxLength={1000}
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="or paste an https image link"
              className="h-8 text-xs"
            />
            <Button type="button" size="sm" variant="ghost" disabled={!link.trim()} onClick={useLink}>
              Use link
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">PNG, JPG, WebP or GIF, up to 2 MB.</p>
        </div>
      </div>
    </div>
  );
}

/** Shown in place of, or next to, a control only the room owner may use. */
export function OwnerOnlyHint({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
      <Lock className="size-3 shrink-0" /> {OWNER_ONLY_HINT}
    </p>
  );
}
