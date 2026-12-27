import { useState, type ReactElement } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { deleteAgent } from "@/lib/agents.functions";

/** The one permanent-deletion confirmation, shared by the agent editor and sidebar. */
export function DeleteAgentDialog({ agentId, trigger, onDeleted }: { agentId: string; trigger: ReactElement; onDeleted?: () => void }) {
  const queryClient = useQueryClient();
  const remove = useServerFn(deleteAgent);
  const [open, setOpen] = useState(false);
  const removal = useMutation({
    mutationFn: () => remove({ data: { agentId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["agents"] });
      setOpen(false);
      onDeleted?.();
      toast.success("Agent removed");
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete agent?</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete this agent? If you delete it, you will have to reconfigure it from scratch.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={removal.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={removal.isPending}
            onClick={(event) => {
              event.preventDefault();
              removal.mutate();
            }}
          >
            {removal.isPending ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
