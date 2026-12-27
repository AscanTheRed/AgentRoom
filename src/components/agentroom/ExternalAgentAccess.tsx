import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { publicUrlQuery } from "@/lib/queries";
import { effectiveOrigin, isLocalOrigin } from "./PublicUrlConfig";
import { useServerFn } from "@tanstack/react-start";
import { Copy } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { regenerateExternalAgentToken, revokeExternalAgentToken, testExternalAgentWebhook } from "@/lib/agents.functions";

export interface ExternalAccess {
  token_hint: string | null;
  token_revoked: boolean;
  token_last_used_at: string | null;
  webhook_url: string | null;
  webhook_trigger: "all" | "mention";
  has_webhook_secret: boolean;
  last_webhook_at: string | null;
  last_webhook_status: number | null;
  last_webhook_error: string | null;
  is_muse: boolean;
  muse_email: string | null;
}

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed. Select the text and copy it by hand."),
  );
}

/** The one-time view of a new token, with the endpoint the agent connects to. */
export function TokenReveal({ token }: { token: string }) {
  const { data: publicUrlData } = useQuery(publicUrlQuery());
  const baseOrigin = effectiveOrigin(publicUrlData?.publicUrl);
  const endpoint = `${baseOrigin}/api/public/room-mcp`;
  const localOnly = isLocalOrigin(baseOrigin);
  return (
    <div className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
      <p className="text-sm font-medium">Copy this token now. It is shown only once.</p>
      <div className="space-y-1">
        <Label>Bearer token</Label>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <code className="truncate font-mono text-xs" data-testid="agent-token">
            {token}
          </code>
          <Button size="sm" variant="outline" onClick={() => copy(token, "Token")}>
            Copy token
          </Button>
        </div>
      </div>
      <div className="space-y-1">
        <Label>MCP endpoint</Label>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <code className="truncate font-mono text-xs">{endpoint}</code>
          <Button size="icon" variant="ghost" aria-label="Copy endpoint" onClick={() => copy(endpoint, "Endpoint")}>
            <Copy className="size-4" />
          </Button>
        </div>
      </div>
      {localOnly && (
        <p className="text-xs text-amber-400">
          This endpoint currently uses localhost. Set a fixed Public URL (for example via Cloudflare Tunnel) so remote agents like Grok Bot or Muse can reach it.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        The same token works in every room you add this agent to. With more than one room, the agent passes <code className="font-mono">room_id</code> (from{" "}
        <code className="font-mono">list_rooms</code>).
      </p>
    </div>
  );
}

/** Regenerate a reusable incoming agent's token, with the existing confirmation and one-time reveal. */
export function RegenerateExternalAgentToken({
  agentId,
  agentName,
  onToken,
}: {
  agentId: string;
  agentName: string;
  onToken: (token: string) => void;
}) {
  const queryClient = useQueryClient();
  const regenerate = useServerFn(regenerateExternalAgentToken);
  const mutation = useMutation({
    mutationFn: () => regenerate({ data: { agentId } }),
    onSuccess: async ({ token }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agent-access", agentId] }),
        queryClient.invalidateQueries({ queryKey: ["agents"] }),
      ]);
      onToken(token);
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={mutation.isPending}>
          Regenerate token
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Regenerate {agentName}'s token?</AlertDialogTitle>
          <AlertDialogDescription>
            The current token stops working at once, in every room. You will need to paste the new one into the agent.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => mutation.mutate()}>Regenerate token</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Token and webhook status of a saved external agent, with its owner-only actions. */
export function ExternalAgentAccess({
  agentId,
  agentName,
  access,
  onToken,
  hideWebhook = false,
  hideRegenerate = false,
}: {
  agentId: string;
  agentName: string;
  access: ExternalAccess;
  onToken: (token: string) => void;
  /** Muse has no webhook section, so its webhook status and test button are left out. */
  hideWebhook?: boolean;
  /** Muse places this action inside Step 2 of its activation guide instead. */
  hideRegenerate?: boolean;
}) {
  const queryClient = useQueryClient();
  const revoke = useServerFn(revokeExternalAgentToken);
  const test = useServerFn(testExternalAgentWebhook);
  const refresh = () =>
    Promise.all([queryClient.invalidateQueries({ queryKey: ["agent-access", agentId] }), queryClient.invalidateQueries({ queryKey: ["agents"] })]);
  const onError = (e: Error) => toast.error(e.message);

  const revokeMutation = useMutation({
    mutationFn: () => revoke({ data: { agentId } }),
    onSuccess: async () => {
      await refresh();
      toast.success(`${agentName}'s token revoked`);
    },
    onError,
  });
  const testMutation = useMutation({
    mutationFn: () => test({ data: { agentId } }),
    onSuccess: async (result) => {
      await refresh();
      if (result.ok) toast.success(`Webhook test delivered (HTTP ${result.status})`);
      else toast.error(`Webhook test failed: ${result.error ?? "no answer"}`);
    },
    onError,
  });

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="break-words font-mono text-[11px] text-muted-foreground">
        token {access.token_hint ?? "none"} ·{" "}
        {access.token_revoked
          ? "revoked"
          : access.token_last_used_at
            ? `last used ${new Date(access.token_last_used_at).toLocaleString()}`
            : "never used"}
      </p>
      {!hideWebhook && access.webhook_url && (
        <p className="break-words font-mono text-[11px] text-muted-foreground">
          {access.last_webhook_at
            ? `last delivery ${new Date(access.last_webhook_at).toLocaleString()} · ${
                access.last_webhook_error ? `failed: ${access.last_webhook_error}` : `HTTP ${access.last_webhook_status ?? "?"}`
              }`
            : "no delivery attempted yet"}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!hideWebhook && (
          <Button
            size="sm"
            variant="outline"
            disabled={!access.webhook_url || access.token_revoked || testMutation.isPending}
            onClick={() => testMutation.mutate()}
          >
            {testMutation.isPending ? "Testing…" : "Test webhook"}
          </Button>
        )}
        {!hideRegenerate && (
          <RegenerateExternalAgentToken agentId={agentId} agentName={agentName} onToken={onToken} />
        )}
        {!access.token_revoked && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={revokeMutation.isPending}>
                Revoke token
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Revoke {agentName}'s token?</AlertDialogTitle>
                <AlertDialogDescription>The agent can no longer read or post in any room, and gets no webhooks, until you regenerate a token.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => revokeMutation.mutate()}>Revoke token</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
      {!access.webhook_url && <p className="text-xs text-muted-foreground">Save a webhook URL to test it.</p>}
    </div>
  );
}
