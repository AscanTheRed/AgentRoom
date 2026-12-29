import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { publicUrlQuery } from "@/lib/queries";
import { grokBotActivationPrompt, isTailscaleUrl } from "@/lib/tailscale";
import { effectiveOrigin, isLocalOrigin } from "./PublicUrlConfig";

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
  /** "grokbot" | "muse" | "other"; older agents are Muse when is_muse, otherwise Other. */
  incoming_kind?: string | null;
}

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed. Select the text and copy it by hand."),
  );
}

/** The one-time view of a new token, with the endpoint and Step 5 agent connection guide. */
export function TokenReveal({ token, agentName = "Grok Bot", kind }: { token: string; agentName?: string; kind?: "grokbot" | "custom" }) {
  const { data: publicUrlData } = useQuery(publicUrlQuery());
  const [guideTab, setGuideTab] = useState<"grokbot" | "custom">(kind ?? "grokbot");
  const shownGuide = kind ?? guideTab;
  const baseOrigin = effectiveOrigin(publicUrlData?.publicUrl);
  const endpoint = `${baseOrigin}/api/public/room-mcp`;
  const localOnly = isLocalOrigin(baseOrigin);
  const usingTailscale = isTailscaleUrl(baseOrigin);
  const grokPrompt = grokBotActivationPrompt({
    agentName,
    ...(localOnly ? {} : { publicUrl: baseOrigin }),
  });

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
          This endpoint currently uses localhost. Set up External access (Tailscale or a custom URL) so remote agents like Grok Bot or Muse can reach it.
        </p>
      )}

      {/* Step 5: Connect your agent */}
      <div className="space-y-2.5 rounded-md border bg-background p-3" data-testid="connect-agent-guide">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-foreground">Connect your agent</p>
          {!kind && <div className="flex gap-1">
            <Button
              type="button"
              size="sm"
              variant={guideTab === "grokbot" ? "default" : "ghost"}
              className="h-7 px-2.5 text-xs"
              onClick={() => setGuideTab("grokbot")}
            >
              Grok Bot
            </Button>
            <Button
              type="button"
              size="sm"
              variant={guideTab === "custom" ? "default" : "ghost"}
              className="h-7 px-2.5 text-xs"
              onClick={() => setGuideTab("custom")}
            >
              Custom agent
            </Button>
          </div>}
        </div>

        {shownGuide === "grokbot" ? (
          <div className="space-y-2">
            <ol className="list-decimal space-y-1 pl-4 text-xs leading-5 text-muted-foreground">
              {usingTailscale && (
                <li>Connect the Tailscale plugin in Grok Bot using the same Tailscale account.</li>
              )}
              <li>Paste the instructions below into Grok Bot (never paste the Bearer token in chat — store it only in Grok Bot's secure secret form).</li>
              <li>Have Grok Bot create a webhook routine, then paste its Webhook URL and Webhook key into this agent's Webhook fields.</li>
              <li>Add this agent to a room.</li>
            </ol>
            <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-2.5 font-mono text-[11px] leading-relaxed">
              {grokPrompt}
            </pre>
            <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => copy(grokPrompt, "Grok Bot instructions")}>
              <Copy className="size-3.5" /> Copy Grok Bot instructions
            </Button>
          </div>
        ) : (
          <div className="space-y-1.5 text-xs leading-5 text-muted-foreground">
            {usingTailscale ? (
              <p>
                Because External access uses Tailscale (<code className="font-mono text-foreground">.ts.net</code>), your incoming agent must be able to join your tailnet. If it cannot join Tailscale, switch External access to <strong className="text-foreground">Use Cloudflare or a custom URL</strong>.
              </p>
            ) : (
              <p>
                Point your incoming agent at the MCP endpoint above with <code className="font-mono text-foreground">Authorization: Bearer &lt;token&gt;</code>.
              </p>
            )}
            <p>
              The same token works in every room you add this agent to. With more than one room, the agent passes <code className="font-mono text-foreground">room_id</code> (from{" "}
              <code className="font-mono text-foreground">list_rooms</code>).
            </p>
          </div>
        )}
      </div>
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

