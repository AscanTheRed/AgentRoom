import { useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { agentsQuery, membersQuery } from "@/lib/queries";
import { addAgentToRoom } from "@/lib/rooms.functions";
import { useShell } from "./shell-context";

/** Add a saved agent as a participant; creating a different agent stays a secondary action. */
export function AddAgentToRoomDialog({ roomId, open, onOpenChange }: { roomId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const shell = useShell();
  const { data: members } = useSuspenseQuery(membersQuery(roomId));
  const { data: agents } = useSuspenseQuery(agentsQuery());
  const [pick, setPick] = useState("");
  const add = useServerFn(addAgentToRoom);
  const addition = useMutation({
    mutationFn: (agentId: string) => add({ data: { roomId, agentId } }),
    onSuccess: async () => {
      setPick("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["members", roomId] }),
        queryClient.invalidateQueries({ queryKey: ["rooms"] }),
      ]);
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  const inRoom = new Set(members.map((m) => m.agent_id));
  const available = agents.filter((a) => !inRoom.has(a.id));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setPick("");
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add agent to this room</DialogTitle>
          <DialogDescription>Choose one of your saved agents that is not in this room yet.</DialogDescription>
        </DialogHeader>
        {available.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {agents.length === 0 ? "You have no agents yet." : "All of your agents are already in this room."}
          </p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="sidebar-add-agent">Agent</Label>
            <div className="flex gap-2">
              <Select value={pick} onValueChange={setPick}>
                <SelectTrigger id="sidebar-add-agent" className="flex-1">
                  <SelectValue placeholder="Choose an agent" />
                </SelectTrigger>
                <SelectContent>
                  {available.map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agent.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button disabled={!pick || addition.isPending} onClick={() => addition.mutate(pick)}>
                {addition.isPending ? "Adding…" : "Add"}
              </Button>
            </div>
          </div>
        )}
        <DialogFooter className="sm:justify-start">
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={() => {
              onOpenChange(false);
              shell.openAgentDialog();
            }}
          >
            <Plus className="size-3.5" /> Create new agent
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
