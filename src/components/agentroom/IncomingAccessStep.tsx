import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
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

export type AccessMode = "tailscale" | "custom";

function copyText(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed. Select the text and copy it by hand."),
  );
}

function StatusLine({
  done,
  children,
  testId,
}: {
  done: boolean;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <p
      className={`flex items-center gap-1.5 text-xs ${done ? "text-emerald-400" : "text-muted-foreground"}`}
      data-testid={testId}
    >
      {done ? (
        <CheckCircle2 className="size-4 shrink-0 text-emerald-500" aria-label="Done" />
      ) : (
        <span
          className="size-3.5 shrink-0 rounded-full border border-muted-foreground/50"
          aria-hidden="true"
        />
      )}
      <span>{children}</span>
    </p>
  );
}

function DownloadButton() {
  return (
    <a
      href={TAILSCALE_DOWNLOAD_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 rounded-md border border-primary/50 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
    >
      <Download className="size-3.5" /> Download Tailscale <ExternalLink className="size-3" />
    </a>
  );
}

function PermissionHint({ hint }: { hint: { message: string; operatorCommand: string } }) {
  return (
    <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
      <p>{hint.message} Run this once in a terminal, then click Check again:</p>
      <div className="flex items-center gap-2">
        <code className="flex-1 truncate rounded bg-background/60 px-2 py-1 font-mono text-[11px] text-foreground">
          {hint.operatorCommand}
        </code>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => copyText(hint.operatorCommand, "Command")}
        >
          Copy
        </Button>
      </div>
    </div>
  );
}

/**
 * Wizard screens 2 and 3 of Add agent > Incoming agent. Unlike the compact External access panel,
 * these screens always show the full instructions, even when Tailscale is already set up.
 */
export function IncomingAccessStep({
  screen,
  mode,
  onModeChange,
}: {
  screen: "install" | "serve";
  mode: AccessMode;
  onModeChange: (mode: AccessMode) => void;
}) {
  const queryClient = useQueryClient();
  const { data: urlData } = useQuery(publicUrlQuery());
  const savedUrl = urlData?.publicUrl ?? "";
  const savedIsTailscale = isTailscaleUrl(savedUrl);
  const savedIsCustom = Boolean(savedUrl) && !savedIsTailscale;

  const [customValue, setCustomValue] = useState(savedUrl);
  const [tsAddress, setTsAddress] = useState(savedIsTailscale ? savedUrl : "");
  const [showCloudflareGuide, setShowCloudflareGuide] = useState(true);
  const [loginAuthUrl, setLoginAuthUrl] = useState<string | null>(null);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);
  const [serveEnableUrl, setServeEnableUrl] = useState<string | null>(null);
  const [serveError, setServeError] = useState<string | null>(null);
  const [permissionHint, setPermissionHint] = useState<{
    message: string;
    operatorCommand: string;
  } | null>(null);
  const [verifyResult, setVerifyResult] = useState<TailscaleVerifyResult | null>(null);

  useEffect(() => {
    setCustomValue(savedUrl);
    if (savedIsTailscale) setTsAddress(savedUrl);
  }, [savedUrl, savedIsTailscale]);

  const {
    data: ts,
    isFetching: tsFetching,
    refetch: refetchTs,
  } = useQuery({
    ...tailscaleStatusQuery(),
    refetchInterval: loginAuthUrl || serveEnableUrl ? 2500 : 8000,
  });

  useEffect(() => {
    if (!ts) return;
    if (ts.httpsUrl && !tsAddress) setTsAddress(ts.httpsUrl);
    if (ts.signedIn && loginAuthUrl) {
      setLoginAuthUrl(null);
      setLoginMessage(null);
    }
    if (ts.serveActive && serveEnableUrl) {
      setServeEnableUrl(null);
      setServeError(null);
    }
    if (ts.permissionError) setPermissionHint(ts.permissionError);
  }, [ts, tsAddress, loginAuthUrl, serveEnableUrl]);

  const saveFn = useServerFn(savePublicUrlSetting);
  const startLoginFn = useServerFn(startTailscaleLoginFn);
  const startServeFn = useServerFn(startTailscaleServeFn);
  const verifyFn = useServerFn(verifyTailscaleAddressFn);

  const saveCustomMutation = useMutation({
    mutationFn: () => saveFn({ data: { publicUrl: customValue } }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ["public-url"] });
      toast.success(res.publicUrl ? "Address saved" : "Address cleared");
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
      return verifyFn({ data: { url: saved.publicUrl } });
    },
    onSuccess: (check) => {
      setVerifyResult(check);
      if (check.ok) toast.success("Tailscale address saved and verified");
      else toast.info("Address saved — waiting for the HTTPS check");
    },
    onError: (e) => toast.error(e.message),
  });

  const recheckVerifyMutation = useMutation({
    mutationFn: () => verifyFn({ data: { url: savedUrl } }),
    onSuccess: (check) => {
      setVerifyResult(check);
      if (check.ok) toast.success("Tailscale address verified");
    },
    onError: (e) => toast.error(e.message),
  });

  const installed = Boolean(ts?.installed);
  const signedIn = Boolean(ts?.signedIn);
  const serveActive = Boolean(ts?.serveActive);
  const serveCommand = ts?.serveCommand ?? "tailscale serve --bg 3000";
  const candidateAddress = (tsAddress || ts?.httpsUrl || "").trim().replace(/\/+$/, "");
  const addressSaved = savedIsTailscale && candidateAddress === savedUrl.replace(/\/+$/, "");
  const dirtyCustom = customValue.trim().replace(/\/+$/, "") !== savedUrl;

  if (screen === "install") {
    return (
      <div className="space-y-4" data-testid="incoming-step-install">
        <div className="space-y-2 text-sm leading-6 text-muted-foreground">
          <p>
            Grok Bot, Muse and other incoming agents run in the cloud. They cannot reach{" "}
            <code className="font-mono text-foreground">localhost</code> on this PC, so they need an
            HTTPS address that leads back here.
          </p>
          <p>
            <strong className="text-foreground">Tailscale</strong> is a free app that creates a
            private network (your <em>tailnet</em>) between your own devices and the agents you
            connect. Only devices signed in to your Tailscale account can reach AgentRoom, so
            nothing is opened to the public internet.
          </p>
        </div>

        <section className="space-y-2.5 rounded-lg border bg-card/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">1. Install Tailscale on this PC</p>
            <DownloadButton />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            Download it from tailscale.com, run the installer, and come back here.
          </p>
          <StatusLine done={installed} testId="install-status">
            {ts === undefined || ts === null
              ? "Checking whether Tailscale is installed…"
              : installed
                ? `Tailscale is installed${ts.version ? ` (version ${ts.version})` : ""}.`
                : "Tailscale was not found on this PC yet."}
          </StatusLine>
        </section>

        <section className="space-y-2.5 rounded-lg border bg-card/50 p-3">
          <p className="text-sm font-medium">2. Sign in to Tailscale</p>
          <p className="text-xs leading-5 text-muted-foreground">
            Open the Tailscale app (the icon in the Windows system tray or the macOS menu bar) and
            sign in with your account, or click{" "}
            <strong className="text-foreground">Sign in to Tailscale</strong> and finish signing in
            on the Tailscale page that opens. Use the same account later for Grok Bot, Muse and your
            phone.
          </p>
          <StatusLine done={signedIn} testId="signin-status">
            {signedIn
              ? `Signed in${ts?.tailnetName ? ` to ${ts.tailnetName}` : ""}.`
              : installed
                ? "Not signed in yet."
                : "Available after Tailscale is installed."}
          </StatusLine>
          {!signedIn && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!installed || loginMutation.isPending}
                onClick={() => loginMutation.mutate()}
              >
                {loginMutation.isPending ? "Starting…" : "Sign in to Tailscale"}
              </Button>
            </div>
          )}
          {!signedIn && loginAuthUrl && (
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
          {!signedIn && loginMessage && (
            <p className="text-xs text-muted-foreground">{loginMessage}</p>
          )}
          {!signedIn && ts?.error && <p className="text-xs text-muted-foreground">{ts.error}</p>}
          {permissionHint && <PermissionHint hint={permissionHint} />}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {installed && signedIn ? (
            <p className="flex items-center gap-1.5 text-xs text-emerald-400">
              <CheckCircle2 className="size-4" /> Already set up — just press Continue.
            </p>
          ) : (
            <span />
          )}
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
        </div>

        <div className="border-t pt-3">
          {mode === "custom" ? (
            <p className="text-xs text-muted-foreground">
              You chose Cloudflare or a custom URL.{" "}
              <button
                type="button"
                className="font-medium text-primary hover:underline"
                onClick={() => onModeChange("tailscale")}
              >
                Use Tailscale instead (recommended)
              </button>
            </p>
          ) : (
            <button
              type="button"
              className="text-xs font-medium text-muted-foreground hover:text-primary hover:underline"
              onClick={() => onModeChange("custom")}
            >
              Use Cloudflare or a custom URL
            </button>
          )}
        </div>
      </div>
    );
  }

  if (mode === "custom") {
    return (
      <div className="space-y-3" data-testid="incoming-step-custom">
        <p className="text-sm leading-6 text-muted-foreground">
          Enter the fixed HTTPS address that points to this AgentRoom, for example from a Cloudflare
          Tunnel. It is shared by Grok Bot, Muse, your phone and room invites.
        </p>
        <div className="space-y-2 rounded-lg border bg-card/50 p-3">
          <Label htmlFor="incoming-custom-url">Custom HTTPS address</Label>
          <div className="flex gap-2">
            <Input
              id="incoming-custom-url"
              type="url"
              value={customValue}
              onChange={(e) => setCustomValue(e.target.value)}
              placeholder="https://agentroom.yourdomain.com"
              className="font-mono text-xs"
            />
            <Button
              type="button"
              variant={dirtyCustom ? "default" : "outline"}
              disabled={!dirtyCustom || saveCustomMutation.isPending}
              onClick={() => saveCustomMutation.mutate()}
            >
              {saveCustomMutation.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
          {savedUrl && !dirtyCustom && (
            <StatusLine done>
              Saved: <code className="font-mono">{savedUrl}</code>
            </StatusLine>
          )}
          <button
            type="button"
            onClick={() => setShowCloudflareGuide((v) => !v)}
            className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            {showCloudflareGuide ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
            Set up a free Cloudflare Tunnel
          </button>
          {showCloudflareGuide && (
            <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-5 text-muted-foreground">
              <li>
                Install <code className="font-mono text-foreground">cloudflared</code> from
                Cloudflare and sign in to Cloudflare Zero Trust (free plan).
              </li>
              <li>
                Go to{" "}
                <strong className="text-foreground">Networks → Tunnels → Create a tunnel</strong>,
                choose <strong className="text-foreground">Cloudflared</strong>, and follow the
                command shown to connect your machine.
              </li>
              <li>
                In <strong className="text-foreground">Public Hostname</strong>, pick a fixed
                subdomain on your domain and set the service to{" "}
                <code className="font-mono text-foreground">http://127.0.0.1:3000</code> (or the
                port where AgentRoom is running).
              </li>
              <li>
                Paste your fixed <code className="font-mono text-foreground">https://…</code>{" "}
                address above and click <strong className="text-foreground">Save</strong>.
              </li>
            </ol>
          )}
        </div>
        <button
          type="button"
          className="text-xs font-medium text-primary hover:underline"
          onClick={() => onModeChange("tailscale")}
        >
          ← Use Tailscale instead (recommended)
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="incoming-step-serve">
      <p className="text-sm leading-6 text-muted-foreground">
        <strong className="text-foreground">Tailscale Serve</strong> passes requests that arrive at
        this PC's private <code className="font-mono text-foreground">.ts.net</code> address on to
        AgentRoom, over HTTPS. It stays private to your tailnet: AgentRoom never turns on Tailscale
        Funnel, which would make it public.
      </p>

      {ts?.funnelEnabled && (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <span>
            Tailscale Funnel is enabled on this machine, which exposes your server to the public
            internet. AgentRoom only needs private Tailscale Serve — consider turning Funnel off.
          </span>
        </div>
      )}
      {permissionHint && <PermissionHint hint={permissionHint} />}

      <section className="space-y-2.5 rounded-lg border bg-card/50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">1. Start Tailscale Serve</p>
          <Button
            type="button"
            size="sm"
            disabled={
              !signedIn || serveActive || Boolean(ts?.serveConflict) || serveMutation.isPending
            }
            onClick={() => serveMutation.mutate()}
          >
            {serveMutation.isPending
              ? "Starting…"
              : serveActive
                ? "Tailscale Serve is running"
                : "Start Tailscale Serve"}
          </Button>
        </div>
        <StatusLine done={serveActive} testId="serve-status">
          {serveActive
            ? `Tailscale Serve is running and forwards to AgentRoom on port ${ts?.port ?? 3000}.`
            : signedIn
              ? "Tailscale Serve is not forwarding to AgentRoom yet."
              : "Sign in to Tailscale first (previous step)."}
        </StatusLine>
        {ts?.serveConflict && (
          <p className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
            Port 443 is already configured to proxy{" "}
            <code className="font-mono">{ts.serveConflict.target}</code>. AgentRoom will not
            overwrite it automatically — update your Serve config manually or use a custom URL.
          </p>
        )}
        {serveEnableUrl && !serveActive && (
          <div className="space-y-1.5 rounded border border-primary/40 bg-primary/5 p-2 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Loader2 className="size-3.5 animate-spin text-primary" />
              First-time setup: enable Serve on your tailnet
            </div>
            <p className="text-muted-foreground">
              Open the link below to enable Tailscale Serve in your Tailscale admin console.
              AgentRoom detects it automatically once enabled.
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
        {serveError && !serveActive && <p className="text-xs text-destructive">{serveError}</p>}
        <p className="text-xs text-muted-foreground">Or run this command yourself in a terminal:</p>
        <div className="flex items-center gap-2">
          <code className="flex-1 truncate rounded bg-muted/50 px-2 py-1 font-mono text-[11px] text-foreground">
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
      </section>

      <section className="space-y-2.5 rounded-lg border bg-card/50 p-3">
        <p className="text-sm font-medium">2. Confirm the address</p>
        <p className="text-xs leading-5 text-muted-foreground">
          Check the address Tailscale gives this PC, then save it. The first HTTPS certificate can
          take up to a minute.
        </p>
        <div className="flex gap-2">
          <Input
            id="incoming-ts-address"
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
            disabled={!candidateAddress || confirmAddressMutation.isPending}
            onClick={() => confirmAddressMutation.mutate()}
          >
            {confirmAddressMutation.isPending
              ? "Checking…"
              : addressSaved
                ? "Verify again"
                : "Save & verify"}
          </Button>
        </div>
        <StatusLine done={addressSaved} testId="address-status">
          {addressSaved ? (
            <>
              Saved: <code className="font-mono">{savedUrl}</code>
            </>
          ) : savedIsCustom ? (
            <>
              A custom address is saved (<code className="font-mono">{savedUrl}</code>). Save the
              Tailscale address to use Tailscale.
            </>
          ) : (
            "No Tailscale address saved yet."
          )}
        </StatusLine>
        {verifyResult && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className={verifyResult.ok ? "text-emerald-400" : "text-amber-300"}>
              {verifyResult.ok ? "The address responds over HTTPS." : verifyResult.message}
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
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {serveActive && addressSaved && (
          <p className="flex items-center gap-1.5 text-xs text-emerald-400">
            <CheckCircle2 className="size-4" /> Already set up — just press Continue.
          </p>
        )}
        <button
          type="button"
          className="text-xs font-medium text-muted-foreground hover:text-primary hover:underline"
          onClick={() => onModeChange("custom")}
        >
          Use Cloudflare or a custom URL
        </button>
      </div>
    </div>
  );
}
