import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Tables } from "@/integrations/supabase/types";
import { DeleteAgentDialog } from "./DeleteAgentDialog";

type Agent = Tables<"agents">;

/** Choose a saved agent, then use the shared permanent-deletion confirmation. */
export function DeleteAgentPickerDialog({ agents, open, onOpenChange }: { agents: Agent[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [pick, setPick] = useState("");
  const selected = agents.find((agent) => agent.id === pick);

  function changeOpen(next: boolean) {
    if (!next) setPick("");
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete agent</DialogTitle>
          <DialogDescription>Permanently delete one of your saved agents. This deletes the agent itself, not just its place in a room.</DialogDescription>
        </DialogHeader>
        {agents.length === 0 ? (
          <p className="text-sm text-muted-foreground">You have no agents yet.</p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="sidebar-delete-agent">Agent</Label>
            <Select value={pick} onValueChange={setPick}>
              <SelectTrigger id="sidebar-delete-agent">
                <SelectValue placeholder="Choose an agent" />
              </SelectTrigger>
              <SelectContent>
                {agents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => changeOpen(false)}>
            Cancel
          </Button>
          <DeleteAgentDialog
            agentId={pick}
            agent={selected}
            onDeleted={() => changeOpen(false)}
            trigger={
              <Button type="button" variant="destructive" disabled={!selected}>
                Delete
              </Button>
            }
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
