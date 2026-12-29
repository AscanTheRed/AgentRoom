import { useEffect, useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveProfile } from "@/lib/profile.functions";
import { profileQuery } from "@/lib/queries";
import type { AccentKey } from "@/lib/accent-colors";
import { isAccentKey } from "@/lib/accent-colors";
import { AccentColorPicker } from "./AccentColorPicker";
import { AvatarPicker } from "./Avatar";
import { PublicUrlConfig } from "./PublicUrlConfig";

export function ProfileDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { data: profile } = useSuspenseQuery(profileQuery());
  const save = useServerFn(saveProfile);
  const [name, setName] = useState(profile.displayName);
  const [avatar, setAvatar] = useState<string | null>(profile.avatarUrl);
  const [accent, setAccent] = useState<AccentKey | null>(isAccentKey(profile.accentColor) ? profile.accentColor : null);

  useEffect(() => {
    if (!open) return;
    setName(profile.displayName);
    setAvatar(profile.avatarUrl);
    setAccent(isAccentKey(profile.accentColor) ? profile.accentColor : null);
  }, [open, profile.displayName, profile.avatarUrl, profile.accentColor]);

  const mutation = useMutation({
    mutationFn: () => save({ data: { displayName: name, avatar, accentColor: accent } }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["profile"] }),
        queryClient.invalidateQueries({ queryKey: ["members"] }),
      ]);
      onOpenChange(false);
      toast.success("Profile saved");
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Your profile</DialogTitle>
          <DialogDescription>Your name and avatar are shown to everyone in the rooms you are in.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="profile-name">Display name</Label>
          <Input id="profile-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <AccentColorPicker value={accent} onChange={setAccent} idPrefix="profile" />
        <AvatarPicker value={avatar} onChange={setAvatar} name={name} suggested="human" idPrefix="profile" />
        <PublicUrlConfig compact idPrefix="settings-public-url" context="profile" />
        <DialogFooter>
          <Button disabled={!name.trim() || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Saving…" : "Save profile"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
