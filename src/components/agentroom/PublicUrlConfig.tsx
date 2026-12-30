import { useContext, useEffect, useState } from "react";
import { QueryClient, QueryClientContext, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { publicUrlQuery, tailscaleStatusQuery } from "@/lib/queries";
import { savePublicUrlSetting } from "@/lib/settings.functions";
import {
  isTailscaleUrl,
  TAILSCALE_DOWNLOAD_URL,
  type TailscaleVerifyResult,
} from "@/lib/tailscale";
import {
  startTailscaleLoginFn,
  startTailscaleServeFn,
  verifyTailscaleAddressFn,
} from "@/lib/tailscale.functions";

const FALLBACK_QC = new QueryClient();

export function usePublicUrl(): string {
  const client = useContext(QueryClientContext);
  const query = useQuery({ ...publicUrlQuery(), enabled: Boolean(client) }, client ?? FALLBACK_QC);
  return client ? (query.data?.publicUrl ?? "") : "";
}

export function effectiveOrigin(publicUrl: string | undefined): string {
  const clean = (publicUrl ?? "").trim().replace(/\/+$/, "");
  if (clean) return clean;
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

export function isLocalOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0";
  } catch {
    return true;
  }
}

function copyText(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed. Select the text and copy it by hand."),
  );
}

function StepBadge({ done, number }: { done: boolean; number: number }) {
  if (done) {
    return <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" aria-label={`Step ${number} complete`} />;
  }
  return (
    <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-muted-foreground/50 font-mono text-[10px] text-muted-foreground">
      {number}
    </span>
  );
}

export function PublicUrlConfig({
  compact = false,
  idPrefix = "external-access",
  context = "agent",
}: {
  compact?: boolean;
  idPrefix?: string;
  context?: "agent" | "profile" | "invite";
}) {
  const queryClient = useQueryClient();
  const { data: urlData } = useQuery(publicUrlQuery());
  const savedUrl = urlData?.publicUrl ?? "";
  const savedIsTailscale = isTailscaleUrl(savedUrl);
  const savedIsCustom = Boolean(savedUrl) && !savedIsTailscale;

  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<"tailscale" | "custom">(savedIsCustom ? "custom" : "tailscale");
  const [customValue, setCustomValue] = useState(savedUrl);
  const [tsAddress, setTsAddress] = useState(savedIsTailscale ? savedUrl : "");
  const [showCloudflareGuide, setShowCloudflareGuide] = useState(false);

  const [loginAuthUrl, setLoginAuthUrl] = useState<string | null>(null);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);
  const [serveEnableUrl, setServeEnableUrl] = useState<string | null>(null);
  const [serveError, setServeError] = useState<string | null>(null);
  const [permissionHint, setPermissionHint] = useState<{ message: string; operatorCommand: string } | null>(null);
  const [verifyResult, setVerifyResult] = useState<TailscaleVerifyResult | null>(null);

  // Keep local state in sync when savedUrl loads from PGlite.
  useEffect(() => {
    setCustomValue(savedUrl);
    if (savedIsCustom) {
      setMode("custom");
    } else if (savedIsTailscale) {
      setTsAddress(savedUrl);
    }
  }, [savedUrl, savedIsCustom, savedIsTailscale]);

  const showCollapsedTailscale = savedIsTailscale && !expanded;
  const shouldPoll = !showCollapsedTailscale && mode === "tailscale" && Boolean(loginAuthUrl || serveEnableUrl);

  const {
    data: ts,
    isFetching: tsFetching,
    refetch: refetchTs,
  } = useQuery({
    ...tailscaleStatusQuery(),
    enabled: !showCollapsedTailscale && mode === "tailscale",
    refetchInterval: shouldPoll ? 2500 : false,
  });

  // Auto-prefill detected .ts.net URL in Step 4 and clear pending prompts once steps complete.
  useEffect(() => {
    if (!ts) return;
    if (ts.httpsUrl && !tsAddress) {
      setTsAddress(ts.httpsUrl);
    }
    if (ts.signedIn && loginAuthUrl) {
      setLoginAuthUrl(null);
      setLoginMessage(null);
    }
    if (ts.serveActive && serveEnableUrl) {
      setServeEnableUrl(null);
      setServeError(null);
    }
    if (ts.permissionError) {
      setPermissionHint(ts.permissionError);
    }
  }, [ts, tsAddress, loginAuthUrl, serveEnableUrl]);

  const saveFn = useServerFn(savePublicUrlSetting);
  const startLoginFn = useServerFn(startTailscaleLoginFn);
  const startServeFn = useServerFn(startTailscaleServeFn);
  const verifyFn = useServerFn(verifyTailscaleAddressFn);

  const saveCustomMutation = useMutation({
    mutationFn: () => saveFn({ data: { publicUrl: customValue } }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ["public-url"] });
      toast.success(res.publicUrl ? "External access URL saved" : "External access URL cleared");
    },
    onError: (e) => toast.error(e.message),
  });

  const loginMutation = useMutation({
    mutationFn: () => startLoginFn(),
    onSuccess: (res) => {
      setPermissionHint(null);
      setLoginMessage(null);
      if (res.status === "signed_in") {
        setLoginAuthUrl(null);
        void refetchTs();
        toast.success("Tailscale is signed in");
      } else if (res.status === "auth_url") {
        setLoginAuthUrl(res.authUrl);
      } else if (res.status === "permission_denied") {
        setPermissionHint({ message: res.message, operatorCommand: res.operatorCommand });
      } else {
        setLoginMessage(res.message);
      }
    },
    onError: (e) => toast.error(e.message),
  });

  const serveMutation = useMutation({
    mutationFn: () => startServeFn(),
    onSuccess: (res) => {
      setPermissionHint(null);
      setServeError(null);
      if (res.status === "started") {
        setServeEnableUrl(null);
        if (res.httpsUrl && !tsAddress) setTsAddress(res.httpsUrl);
        void refetchTs();
        toast.success("Tailscale Serve is running");
      } else if (res.status === "needs_enable") {
        setServeEnableUrl(res.enableUrl);
      } else if (res.status === "conflict") {
        setServeError(`Port 443 is already serving ${res.target}. AgentRoom did not overwrite it.`);
        void refetchTs();
      } else if (res.status === "permission_denied") {
        setPermissionHint({ message: res.message, operatorCommand: res.operatorCommand });
      } else {
        setServeError(res.message);
      }
    },
    onError: (e) => toast.error(e.message),
  });

  const confirmAddressMutation = useMutation({
    mutationFn: async () => {
      const target = (tsAddress || ts?.httpsUrl || "").trim();
      const saved = await saveFn({ data: { publicUrl: target } });
      await queryClient.invalidateQueries({ queryKey: ["public-url"] });
      const check = await verifyFn({ data: { url: saved.publicUrl } });
      return { saved, check };
    },
    onSuccess: ({ saved, check }) => {
      setVerifyResult(check);
      if (check.ok) {
        toast.success("Tailscale address saved and verified");
        setExpanded(false);
      } else if (saved.publicUrl) {
        toast.info("Address saved — waiting for HTTPS check");
      }
    },
    onError: (e) => toast.error(e.message),
  });

  const recheckVerifyMutation = useMutation({
    mutationFn: async () => {
      const target = (tsAddress || savedUrl || ts?.httpsUrl || "").trim();
      return verifyFn({ data: { url: target } });
    },
    onSuccess: (check) => {
      setVerifyResult(check);
      if (check.ok) {
        toast.success("Tailscale address verified");
        setExpanded(false);
      }
    },
    onError: (e) => toast.error(e.message),
  });

  const contextNote =
    context === "profile" ? (
      <p className="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
        <Smartphone className="mt-0.5 size-3.5 shrink-0 text-primary" />
        <span>
          <strong className="text-foreground">Open from your phone:</strong> install the Tailscale app, sign in with the same account, and open this same{" "}
          <code className="font-mono text-foreground">.ts.net</code> address.
        </span>
      </p>
    ) : context === "invite" ? (
      <div className="space-y-1.5 rounded-md border bg-background/40 p-3 text-xs leading-5 text-muted-foreground" data-testid="tailscale-invite-steps">
        <p className="font-medium text-foreground">
          Invite a guest with Tailscale (<code className="font-mono">.ts.net</code>)
        </p>
        <ol className="list-decimal space-y-1 pl-4">
          <li>
            Have your guest install <strong className="text-foreground">Tailscale</strong> with their own account.
          </li>
          <li>
            Share only your PC with them in{" "}
            <a href="https://login.tailscale.com/admin/machines" target="_blank" rel="noopener noreferrer" className="underline">
              Tailscale
            </a>{" "}
            (<strong className="text-foreground">Machines → Share...</strong>).
          </li>
          <li>Once they accept, create and send them the invite link below.</li>
        </ol>
        <p>If your guest doesn't want to install Tailscale, use Cloudflare or a custom URL.</p>
      </div>
    ) : null;

  // Compact collapsed row once Tailscale is configured.
  if (showCollapsedTailscale) {
    return (
      <div className="space-y-2 rounded-lg border bg-card/50 p-3" data-testid="external-access-connected">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-emerald-500" />
            <span className="text-xs font-medium text-emerald-400">Tailscale connected</span>
            <code className="truncate font-mono text-xs text-foreground">{savedUrl}</code>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="Copy external access URL"
              onClick={() => copyText(savedUrl, "Address")}
            >
              <Copy className="size-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setMode("tailscale");
                setExpanded(true);
              }}
            >
              View Tailscale steps
            </Button>
          </div>
        </div>
        {contextNote}
      </div>
    );
  }

  const step1Done = Boolean(ts?.installed);
  const step2Done = Boolean(ts?.signedIn);
  const step3Done = Boolean(ts?.serveActive);
  const candidateAddress = (tsAddress || ts?.httpsUrl || "").trim();
  const step4Done = Boolean(savedIsTailscale && (verifyResult?.ok || !expanded));
  const serveCommand = ts?.serveCommand ?? "tailscale serve --bg 3000";
  const dirtyCustom = customValue.trim() !== savedUrl;
  const inputId = `${idPrefix}-input`;

  return (
    <div className="space-y-3 rounded-lg border bg-card/50 p-3" data-testid="external-access-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="size-4 text-primary" />
          <Label htmlFor={mode === "custom" ? inputId : undefined} className="text-sm font-medium">
            External access
          </Label>
          {mode === "tailscale" && (
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] uppercase text-emerald-400">
              Tailscale recommended
            </span>
          )}
        </div>
        {savedIsTailscale && expanded && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setExpanded(false)}>
            Done
          </Button>
        )}
      </div>

      <p className="text-xs leading-5 text-muted-foreground">
        Animates companions work directly on localhost. Grok Bot, Muse, phone access, and remote invites need an HTTPS address pointing to this local AgentRoom.
      </p>

      {mode === "tailscale" ? (
        <div className="space-y-2.5">
          {ts?.funnelEnabled && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
              <span>
                Tailscale Funnel is enabled on this machine, which exposes your server to the public internet. AgentRoom only needs private Tailscale Serve — consider turning Funnel off.
              </span>
            </div>
          )}

          {permissionHint && (
            <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
              <p>{permissionHint.message} Run this once in a terminal, then click Check again:</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded bg-background/60 px-2 py-1 font-mono text-[11px] text-foreground">
                  {permissionHint.operatorCommand}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => copyText(permissionHint.operatorCommand, "Command")}
                >
                  Copy
                </Button>
              </div>
            </div>
          )}

          {/* Step 1: Install Tailscale */}
          <div className="flex items-start gap-2.5 rounded-md border bg-background/60 p-2.5">
            <StepBadge done={step1Done} number={1} />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-foreground">Install Tailscale</p>
                <div className="flex items-center gap-1.5">
                  {step1Done ? (
                    <span className="font-mono text-[11px] text-emerald-400">
                      Installed{ts?.version ? ` · ${ts.version}` : ""}
                    </span>
                  ) : (
                    <>
                      <a
                        href={TAILSCALE_DOWNLOAD_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium text-primary hover:bg-accent"
                      >
                        Download Tailscale <ExternalLink className="size-3" />
                      </a>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={tsFetching}
                        onClick={() => void refetchTs()}
                      >
                        <RefreshCw className={`size-3.5 ${tsFetching ? "animate-spin" : ""}`} />
                        <span className="ml-1">Check again</span>
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {!step1Done && (
                <p className="text-xs text-muted-foreground">
                  Tailscale creates a private encrypted address for this PC with zero port forwarding.
                </p>
              )}
            </div>
          </div>

          {/* Step 2: Sign in */}
          <div className="flex items-start gap-2.5 rounded-md border bg-background/60 p-2.5">
            <StepBadge done={step2Done} number={2} />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-foreground">Sign in</p>
                {step2Done ? (
                  <span className="font-mono text-[11px] text-emerald-400">
                    Connected{ts?.tailnetName ? ` · ${ts.tailnetName}` : ""}
                  </span>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!step1Done || loginMutation.isPending}
                      onClick={() => loginMutation.mutate()}
                    >
                      {loginMutation.isPending ? "Starting…" : "Sign in to Tailscale"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!step1Done || tsFetching}
                      onClick={() => void refetchTs()}
                    >
                      Check again
                    </Button>
                  </div>
                )}
              </div>
              {!step2Done && loginAuthUrl && (
                <div className="flex flex-wrap items-center gap-2 rounded border border-primary/30 bg-primary/5 p-2 text-xs">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  <span className="text-muted-foreground">Complete sign-in in your browser:</span>
                  <a
                    href={loginAuthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    Open Tailscale login <ExternalLink className="size-3" />
                  </a>
                </div>
              )}
              {!step2Done && !loginAuthUrl && (
                <p className="text-xs text-muted-foreground">
                  {loginMessage ?? (ts?.error || "Sign in with your Tailscale account (or open the Tailscale app in your system tray).")}
                </p>
              )}
            </div>
          </div>

          {/* Step 3: Start Tailscale Serve */}
          <div className="flex items-start gap-2.5 rounded-md border bg-background/60 p-2.5">
            <StepBadge done={step3Done} number={3} />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-foreground">Start Tailscale Serve</p>
                {step3Done ? (
                  <span className="font-mono text-[11px] text-emerald-400">
                    Serving port {ts?.port ?? 3000}
                  </span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    disabled={!step2Done || Boolean(ts?.serveConflict) || serveMutation.isPending}
                    onClick={() => serveMutation.mutate()}
                  >
                    {serveMutation.isPending ? "Starting…" : "Start Tailscale Serve"}
                  </Button>
                )}
              </div>

              {ts?.serveConflict && (
                <p className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
                  Port 443 is already configured to proxy <code className="font-mono">{ts.serveConflict.target}</code>. AgentRoom will not overwrite it automatically — update your Serve config manually or use a custom URL.
                </p>
              )}

              {serveEnableUrl && !step3Done && (
                <div className="space-y-1.5 rounded border border-primary/40 bg-primary/5 p-2 text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <Loader2 className="size-3.5 animate-spin text-primary" />
                    First-time setup: enable Serve on your tailnet
                  </div>
                  <p className="text-muted-foreground">
                    Click the button below to enable Tailscale Serve in your Tailscale admin console. AgentRoom will detect it automatically once enabled.
                  </p>
                  <a
                    href={serveEnableUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90"
                  >
                    Enable Tailscale Serve <ExternalLink className="size-3" />
                  </a>
                </div>
              )}

              {serveError && !step3Done && (
                <p className="text-xs text-destructive">{serveError}</p>
              )}

              {!step3Done && (
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded bg-muted/50 px-2 py-1 font-mono text-[11px] text-muted-foreground">
                    {serveCommand}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => copyText(serveCommand, "Command")}
                  >
                    <Copy className="mr-1 size-3" /> Copy
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Step 4: Confirm address */}
          <div className="flex items-start gap-2.5 rounded-md border bg-background/60 p-2.5">
            <StepBadge done={step4Done} number={4} />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs font-medium text-foreground">Confirm address</p>
              <div className="flex gap-2">
                <Input
                  id={`${idPrefix}-ts-input`}
                  type="url"
                  value={tsAddress || ts?.httpsUrl || ""}
                  onChange={(e) => {
                    setTsAddress(e.target.value);
                    setVerifyResult(null);
                  }}
                  placeholder="https://my-pc.tail12345.ts.net"
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  size={compact ? "sm" : "default"}
                  disabled={!candidateAddress || confirmAddressMutation.isPending}
                  onClick={() => confirmAddressMutation.mutate()}
                >
                  {confirmAddressMutation.isPending ? "Checking…" : "Save & verify"}
                </Button>
              </div>
              {verifyResult && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className={verifyResult.ok ? "text-emerald-400" : "text-amber-300"}>
                    {verifyResult.ok ? "Address verified and responding over HTTPS." : verifyResult.message}
                  </span>
                  {!verifyResult.ok && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={recheckVerifyMutation.isPending}
                      onClick={() => recheckVerifyMutation.mutate()}
                    >
                      {recheckVerifyMutation.isPending ? "Checking…" : "Check again"}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>

          {contextNote}

          <div className="flex items-center justify-between pt-0.5">
            <button
              type="button"
              onClick={() => setMode("custom")}
              className="text-xs font-medium text-muted-foreground hover:text-primary hover:underline"
            >
              Use Cloudflare or a custom URL
            </button>
            <button
              type="button"
              disabled={tsFetching}
              onClick={() => void refetchTs()}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className={`size-3 ${tsFetching ? "animate-spin" : ""}`} /> Refresh status
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex gap-2">
            <Input
              id={inputId}
              type="url"
              value={customValue}
              onChange={(e) => setCustomValue(e.target.value)}
              placeholder="https://agentroom.yourdomain.com"
              className="font-mono text-xs"
            />
            <Button
              type="button"
              size={compact ? "sm" : "default"}
              variant={dirtyCustom ? "default" : "outline"}
              disabled={!dirtyCustom || saveCustomMutation.isPending}
              onClick={() => saveCustomMutation.mutate()}
            >
              {saveCustomMutation.isPending ? "Saving…" : "Save"}
            </Button>
          </div>

          <button
            type="button"
            onClick={() => setShowCloudflareGuide((v) => !v)}
            className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            {showCloudflareGuide ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            Set up a free Cloudflare Tunnel (alternative)
          </button>
          {showCloudflareGuide && (
            <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-5 text-muted-foreground">
              <li>
                Install <code className="font-mono text-foreground">cloudflared</code> from Cloudflare and sign in to Cloudflare Zero Trust (free plan).
              </li>
              <li>
                Go to <strong className="text-foreground">Networks → Tunnels → Create a tunnel</strong>, choose <strong className="text-foreground">Cloudflared</strong>, and follow the command shown to connect your machine.
              </li>
              <li>
                In <strong className="text-foreground">Public Hostname</strong>, pick a fixed subdomain on your domain and set the service to{" "}
                <code className="font-mono text-foreground">http://127.0.0.1:3000</code> (or the port where AgentRoom is running).
              </li>
              <li>
                Paste your fixed <code className="font-mono text-foreground">https://…</code> address above and click <strong className="text-foreground">Save</strong>. The same URL is shared across Settings, Grok Bot, Muse, and room invites.
              </li>
            </ol>
          )}

          {context === "profile" && contextNote}

          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setMode("tailscale")}
              className="text-xs font-medium text-primary hover:underline"
            >
              ← Use Tailscale instead (recommended)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
