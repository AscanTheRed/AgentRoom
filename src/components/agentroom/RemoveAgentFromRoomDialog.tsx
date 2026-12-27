import { useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Minus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Tables } from "@/integrations/supabase/types";
import { canRemoveMember, isRoomOwner } from "@/lib/permissions";
import { membersQuery, profileQuery, roomQuery } from "@/lib/queries";
import { removeMember } from "@/lib/rooms.functions";
import { byRoomOrder } from "@/lib/turns";
import { Hint } from "./HelpTip";

type Member = Tables<"room_members">;

/** The single room-scoped removal action in the sidebar section header. */
export function RemoveAgentFromRoomAction({ roomId }: { roomId: string }) {
  const [open, setOpen] = useState(false);
  const { data: members } = useSuspenseQuery(membersQuery(roomId));
  const { data: profile } = useSuspenseQuery(profileQuery());
  const { data: room } = useSuspenseQuery(roomQuery(roomId));
  const removable = byRoomOrder(members.filter((m) => m.kind !== "user" && canRemoveMember(m, profile.id, isRoomOwner(room, profile.id))));

  if (removable.length === 0) return null;
  return (
    <>
      <Hint text="Remove agent from room" side="right">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Remove agent from room"
          className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        >
          <Minus className="size-4" />
        </button>
      </Hint>
      <RemoveAgentFromRoomDialog roomId={roomId} members={removable} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** Remove a participant from this room only; the saved agent is never deleted. */
export function RemoveAgentFromRoomDialog({ roomId, members, open, onOpenChange }: { roomId: string; members: Member[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const [pick, setPick] = useState("");
  const selected = members.find((member) => member.id === pick);
  const remove = useServerFn(removeMember);
  const removal = useMutation({
    mutationFn: (memberId: string) => remove({ data: { memberId } }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["members", roomId] }),
        queryClient.invalidateQueries({ queryKey: ["rooms"] }),
        queryClient.invalidateQueries({ queryKey: ["room", roomId] }),
      ]);
      changeOpen(false);
    },
    onError: (e) => toast.error(e.message),
  });

  function changeOpen(next: boolean) {
    if (!next) setPick("");
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove agent from this room</DialogTitle>
          <DialogDescription>Choose an agent to take out of this room. The agent stays saved in My Agents.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="sidebar-remove-agent">Agent</Label>
          <Select value={pick} onValueChange={setPick}>
            <SelectTrigger id="sidebar-remove-agent">
              <SelectValue placeholder="Choose an agent" />
            </SelectTrigger>
            <SelectContent>
              {members.map((member) => (
                <SelectItem key={member.id} value={member.id}>
                  {member.display_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => changeOpen(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={!selected || removal.isPending} onClick={() => selected && removal.mutate(selected.id)}>
            {removal.isPending ? "Removing…" : "Remove"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
