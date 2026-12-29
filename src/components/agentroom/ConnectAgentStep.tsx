import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { saveAgent, testExternalAgentWebhook } from "@/lib/agents.functions";
import { publicUrlQuery } from "@/lib/queries";
import { grokBotActivationPrompt, isTailscaleUrl } from "@/lib/tailscale";
import type { AgentAccentColor } from "@/lib/accent-colors";
import { effectiveOrigin, isLocalOrigin } from "./PublicUrlConfig";
import { MuseActivation } from "./MuseFields";
import { WebhookFields, type WebhookForm } from "./RoomSettingsDialog";

export interface ConnectDetails {
  name: string;
  role: "companion" | "advisor" | "specialist";
  avatar: string | null;
  accentColor: AgentAccentColor | null;
  isMuse: boolean;
  museEmail: string | null;
  incomingKind: "grokbot" | "muse" | "other";
}

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed. Select the text and copy it by hand."),
  );
}

function hookDirty(a: WebhookForm, b: WebhookForm, clearSecret: boolean) {
  return a.url.trim() !== b.url.trim() || a.trigger !== b.trigger || a.secret !== "" || clearSecret;
}

/**
 * Step 5 of Add agent > Incoming agent: connect the agent that was just created.
 * Order: instructions, token, then (not for Muse) the webhook fields, saved to the created agent.
 */
export function ConnectAgentStep({
  agentId,
  agentName,
  isMuse,
  kind,
  token,
  hook,
  onHookChange,
  savedHook,
  onHookSaved,
  clearSecret,
  onClearSecretChange,
  details,
  saveBeforeDoneRef,
}: {
  agentId: string;
  agentName: string;
  isMuse: boolean;
  kind: "grokbot" | "custom";
  token: string | null;
  hook: WebhookForm;
  onHookChange: (next: WebhookForm) => void;
  savedHook: WebhookForm;
  onHookSaved: (next: WebhookForm) => void;
  clearSecret: boolean;
  onClearSecretChange: (clear: boolean) => void;
  details: ConnectDetails;
  /** Lets the dialog's Done button save webhook changes that were not saved yet. */
  saveBeforeDoneRef: MutableRefObject<(() => Promise<boolean>) | null>;
}) {
  const queryClient = useQueryClient();
  const { data: publicUrlData } = useQuery(publicUrlQuery());
  const save = useServerFn(saveAgent);
  const test = useServerFn(testExternalAgentWebhook);
  const [secretSet, setSecretSet] = useState(false);
  const baseOrigin = effectiveOrigin(publicUrlData?.publicUrl);
  const endpoint = `${baseOrigin}/api/public/room-mcp`;
  const localOnly = isLocalOrigin(baseOrigin);
  const usingTailscale = isTailscaleUrl(baseOrigin);
  const grokPrompt = grokBotActivationPrompt({
    agentName,
    ...(localOnly ? {} : { publicUrl: baseOrigin }),
  });
  const dirty = hookDirty(hook, savedHook, clearSecret);
  const urlOk = hook.url.trim() === "" || hook.url.trim().startsWith("https://");

  const persist = async () => {
    await save({
      data: {
        id: agentId,
        name: details.name,
        role: details.role,
        connector: "external",
        avatar: details.avatar,
        accentColor: details.accentColor,
        isMuse: details.isMuse,
        museEmail: details.museEmail,
        incomingKind: details.incomingKind,
        webhookUrl: hook.url.trim() || null,
        webhookTrigger: hook.trigger,
        ...(clearSecret
          ? { webhookSecret: null }
          : hook.secret
            ? { webhookSecret: hook.secret }
            : {}),
      },
    });
    if (hook.secret) setSecretSet(true);
    if (clearSecret) setSecretSet(false);
    onClearSecretChange(false);
    onHookChange({ ...hook, secret: "" });
    onHookSaved({ url: hook.url.trim(), secret: "", trigger: hook.trigger });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["agent-access", agentId] }),
      queryClient.invalidateQueries({ queryKey: ["agents"] }),
    ]);
  };

  const saveMutation = useMutation({
    mutationFn: persist,
    onSuccess: () => toast.success("Webhook saved"),
    onError: (e) => toast.error(e.message),
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      if (dirty) await persist();
      return test({ data: { agentId } });
    },
    onSuccess: (result) => {
      if (result.ok) toast.success(`Webhook test delivered (HTTP ${result.status})`);
      else toast.error(`Webhook test failed: ${result.error ?? "no answer"}`);
    },
    onError: (e) => toast.error(e.message),
  });

  const latest = useRef({ dirty, urlOk, persist });
  latest.current = { dirty, urlOk, persist };
  useEffect(() => {
    saveBeforeDoneRef.current = async () => {
      const current = latest.current;
      if (isMuse || !current.dirty) return true;
      if (!current.urlOk) {
        toast.error("The webhook URL must start with https://");
        return false;
      }
      try {
        await current.persist();
        return true;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not save the webhook.");
        return false;
      }
    };
    return () => {
      saveBeforeDoneRef.current = null;
    };
  }, [isMuse, saveBeforeDoneRef]);

  const tokenBlock = (
    <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
      <p className="text-sm font-medium">Token</p>
      {token ? (
        <>
          <div className="space-y-1">
            <Label>Bearer token</Label>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <code className="truncate font-mono text-xs" data-testid="agent-token">
                {token}
              </code>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => copy(token, "Token")}
              >
                Copy token
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Shown only once. Going Back and returning here keeps it, but it is hidden after you
            close this window.
          </p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          The token was already created. Regenerate it from the agent's settings if you need a new
          one.
        </p>
      )}
      <div className="space-y-1">
        <Label>MCP endpoint</Label>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <code className="truncate font-mono text-xs" data-testid="connect-endpoint">
            {endpoint}
          </code>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Copy endpoint"
            onClick={() => copy(endpoint, "Endpoint")}
          >
            <Copy className="size-4" />
          </Button>
        </div>
      </div>
      {localOnly && (
        <p className="text-xs text-amber-400">
          This endpoint uses localhost because no external address is saved. Go Back to step 3 to
          set up Tailscale or a custom URL.
        </p>
      )}
    </div>
  );

  if (isMuse) {
    return (
      <div className="space-y-3" data-testid="connect-step-muse">
        <MuseActivation agentName={agentName} scope={{ kind: "agent" }} token={token} />
        <div className="space-y-1 rounded-lg border p-3">
          <Label>MCP endpoint</Label>
          <code className="block truncate font-mono text-xs" data-testid="connect-endpoint">
            {endpoint}
          </code>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="connect-step">
      <section
        className="space-y-2.5 rounded-lg border bg-card/50 p-3"
        data-testid="connect-instructions"
      >
        <p className="text-sm font-medium">
          {kind === "custom" ? "1. Connect your agent" : "1. Instructions for Grok Bot"}
        </p>
        {kind === "custom" ? (
          <div className="space-y-1.5 text-xs leading-5 text-muted-foreground">
            {usingTailscale ? (
              <p>
                External access uses Tailscale (
                <code className="font-mono text-foreground">.ts.net</code>), so this agent must be
                able to join your tailnet. If it cannot, go Back to step 3 and choose{" "}
                <strong className="text-foreground">Use Cloudflare or a custom URL</strong>.
              </p>
            ) : null}
            <p>
              Point the agent at the MCP endpoint below with{" "}
              <code className="font-mono text-foreground">Authorization: Bearer &lt;token&gt;</code>
              . The same token works in every room you add it to; with more than one room it passes{" "}
              <code className="font-mono text-foreground">room_id</code>.
            </p>
          </div>
        ) : (
          <>
            <ol className="list-decimal space-y-1 pl-4 text-xs leading-5 text-muted-foreground">
              {usingTailscale && (
                <li>
                  In Grok Bot, connect the <strong className="text-foreground">Tailscale</strong>{" "}
                  plugin and sign in with the same Tailscale account you used on this PC, so it can
                  reach your private address.
                </li>
              )}
              <li>
                Copy the instructions below and paste them into Grok Bot. Never paste the token in
                chat: store it only through Grok Bot's secure secret form.
              </li>
              <li>
                Ask Grok Bot to create a webhook routine, then paste that routine's Webhook URL and
                Webhook key into the webhook fields below.
              </li>
              <li>Add this agent to a room.</li>
            </ol>
            <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-2.5 font-mono text-[11px] leading-relaxed">
              {grokPrompt}
            </pre>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => copy(grokPrompt, "Grok Bot instructions")}
            >
              <Copy className="size-3.5" /> Copy Grok Bot instructions
            </Button>
          </>
        )}
      </section>

      <section className="space-y-2">
        <p className="text-sm font-medium">2. Give it the token</p>
        {tokenBlock}
      </section>

      <section
        className="space-y-2.5 rounded-lg border bg-card/50 p-3"
        data-testid="connect-webhook"
      >
        <p className="text-sm font-medium">{kind === "custom" ? "3. Webhook (optional)" : "3. Webhook (needed for Grok Bot to wake up)"}</p>
        <p className="text-xs leading-5 text-muted-foreground">
          With a webhook, AgentRoom tells the agent when a new message arrives. Paste the Webhook
          URL and Webhook key from the agent's webhook routine. Changes are saved to this agent when
          you click <strong className="text-foreground">Save webhook</strong> or{" "}
          <strong className="text-foreground">Done</strong>.
        </p>
        <WebhookFields
          grokBot={kind !== "custom"}
          idPrefix="connect-hook"
          value={hook}
          onChange={onHookChange}
          secretSet={secretSet}
          clearSecret={clearSecret}
          onClearSecretChange={onClearSecretChange}
        />
        {kind !== "custom" && !hook.url.trim() && (
          <p
            className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200"
            data-testid="grokbot-webhook-warning"
          >
            Without a webhook, AgentRoom cannot wake Grok Bot when a message arrives, so it will not reply on its own.
            You can still finish now and add the webhook later by editing the agent.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!dirty || !urlOk || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? "Saving…" : "Save webhook"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hook.url.trim() || !urlOk || testMutation.isPending}
            onClick={() => testMutation.mutate()}
          >
            {testMutation.isPending ? "Testing…" : "Test webhook"}
          </Button>
          {!dirty && savedHook.url && (
            <span className="text-xs text-emerald-400">Webhook saved</span>
          )}
        </div>
      </section>
    </div>
  );
}
