import { useState, type ReactElement } from "react";
import { ExternalLink } from "lucide-react";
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
import { mcpProviderManageUrl } from "@/lib/mcp-provider-url";
import { buttonVariants } from "@/components/ui/button";
import type { Tables } from "@/integrations/supabase/types";

/** The one permanent-deletion confirmation, shared by the agent editor and sidebar. */
export function DeleteAgentDialog({ agentId, agent, trigger, onDeleted }: {
  agentId: string;
  agent?: Pick<Tables<"agents">, "connector" | "mcp_url"> | null | undefined;
  trigger: ReactElement;
  onDeleted?: () => void;
}) {
  const queryClient = useQueryClient();
  const remove = useServerFn(deleteAgent);
  const [open, setOpen] = useState(false);
  const provider = agent?.connector === "mcp_remote" ? mcpProviderManageUrl(agent.mcp_url) : null;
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
            {agent?.connector === "mcp_remote" && (
              <span className="mt-2 block">
                Deleting removes the agent and its local tokens from AgentRoom, and AgentRoom tries to revoke the MCP token. Some MCP servers, such as Animates, keep AgentRoom
                listed until you revoke the connection in your provider account.
              </span>
            )}
            {agent?.connector === "external" && (
              <span className="mt-2 block">
                Deleting immediately invalidates this agent's MCP token and removes its webhook from AgentRoom. If you won't use this connection anymore, delete the webhook
                routine in Grok Bot, or stop the background listener and remove the connection in Muse or another incoming agent.
              </span>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {provider && (
          <div>
            <a href={provider.url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>
              {provider.label}
              <ExternalLink className="size-4" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </div>
        )}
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
