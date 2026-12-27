import { Check, Copy, Globe, Laptop } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LOCAL_DIRECT_NOTE, LOCAL_RUNNERS, LOCAL_TUNNEL_NOTE, localPort, localRunner, tunnelCommand, withV1, type LocalRoad, type LocalRunnerId } from "@/lib/local-llm";
import { cn } from "@/lib/utils";

const ROADS: { road: LocalRoad; title: string; badge: string; text: string; icon: typeof Laptop }[] = [
  { road: "direct", title: "Direct from this browser", badge: "Recommended, zero terminal", text: "This browser talks to the model on this PC. Nothing to install.", icon: Laptop },
  { road: "tunnel", title: "Via HTTPS tunnel / API", badge: LOCAL_TUNNEL_NOTE, text: "AgentRoom reaches the model through a public https address.", icon: Globe },
];

// Password managers must never fill these in.
const NO_AUTOFILL = { autoComplete: "new-password", "data-1p-ignore": true, "data-lpignore": "true", "data-bwignore": "true", "data-form-type": "other" } as const;

/**
 * The connection step of a Local LLM agent: which runner, and which of the two roads. The address
 * and optional key are owned by the agent editor; the direct road's address is the tunnel command's port.
 */
export function LocalLlmConnection({
  runner,
  onRunnerChange,
  road,
  onRoadChange,
  baseUrl,
  onBaseUrlChange,
  /** The local address of the runner, for the tunnel command's port. */
  localAddress,
  apiKey,
  onApiKeyChange,
  hasSavedKey,
}: {
  runner: LocalRunnerId;
  onRunnerChange: (runner: LocalRunnerId) => void;
  road: LocalRoad;
  onRoadChange: (road: LocalRoad) => void;
  baseUrl: string;
  onBaseUrlChange: (value: string) => void;
  localAddress: string;
  apiKey: string;
  onApiKeyChange: (value: string) => void;
  hasSavedKey: boolean;
}) {
  const preset = localRunner(runner);
  const command = tunnelCommand(localPort(localAddress, preset.port));
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="agent-local-runner">Runner</Label>
        <Select value={runner} onValueChange={(v) => onRunnerChange(localRunner(v).id)}>
          <SelectTrigger id="agent-local-runner">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOCAL_RUNNERS.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground" data-testid="local-runner-tip">
          {preset.tip}
        </p>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">How AgentRoom reaches it</legend>
        <ul className="grid gap-2 sm:grid-cols-2">
          {ROADS.map((r) => {
            const selected = road === r.road;
            const Icon = r.icon;
            return (
              <li key={r.road} className={cn("rounded-lg border bg-card transition-colors", selected ? "border-primary bg-primary/5" : "hover:bg-accent/40")} data-testid={`local-road-${r.road}`}>
                <label className="block h-full cursor-pointer p-3">
                  <input type="radio" name="agent-local-road" value={r.road} checked={selected} onChange={() => onRoadChange(r.road)} className="peer sr-only" />
                  <div className="space-y-1 rounded-md peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background">
                    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
                      <Icon className="size-4 text-primary" />
                      <h3 className="text-sm font-medium">{r.title}</h3>
                      <span aria-hidden="true" className={cn("flex size-4 items-center justify-center rounded-full", selected ? "bg-primary text-primary-foreground" : "border")}>
                        {selected && <Check className="size-2.5" />}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-primary">{r.badge}</p>
                    <p className="text-xs leading-5 text-muted-foreground">{r.text}</p>
                  </div>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      {road === "direct" ? (
        <>
          <div className="space-y-2">
            <Label htmlFor="agent-base">Local server address</Label>
            <Input
              id="agent-base"
              name="agent-base-url"
              autoComplete="off"
              inputMode="url"
              value={baseUrl}
              onChange={(e) => onBaseUrlChange(e.target.value)}
              onBlur={(e) => onBaseUrlChange(withV1(e.target.value))}
              className="font-mono text-xs"
              placeholder={preset.placeholder}
            />
            <p className="text-xs text-muted-foreground">An address on this PC (localhost). Most servers end in /v1; it is added if you leave it out.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="agent-key">API key (optional)</Label>
            <Input id="agent-key" name="agent-api-key" type="password" {...NO_AUTOFILL} value={apiKey} onChange={(e) => onApiKeyChange(e.target.value)} placeholder="Most local servers need none" className="font-mono text-xs" />
            <p className="text-xs text-muted-foreground">Kept in this browser only. It is never sent to AgentRoom.</p>
          </div>
          <p className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs" data-testid="local-direct-note">
            {LOCAL_DIRECT_NOTE}
          </p>
        </>
      ) : (
        <>
          <div className="space-y-2">
            <p className="text-sm font-medium">1. Open a tunnel on the PC running the model</p>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border bg-muted/40 px-3 py-2">
              <code className="truncate font-mono text-xs" data-testid="local-tunnel-command">
                {command}
              </code>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => navigator.clipboard.writeText(command).then(() => toast.success("Command copied"), () => toast.error("Could not copy. Select the command and copy it yourself."))}
              >
                <Copy className="size-3.5" /> Copy
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">It prints an address ending in trycloudflare.com. Any other https tunnel or hosted OpenAI-compatible address works too.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="agent-base">2. HTTPS Base URL</Label>
            <Input
              id="agent-base"
              name="agent-base-url"
              autoComplete="off"
              inputMode="url"
              value={baseUrl}
              onChange={(e) => onBaseUrlChange(e.target.value)}
              onBlur={(e) => onBaseUrlChange(withV1(e.target.value))}
              className="font-mono text-xs"
              placeholder="https://….trycloudflare.com/v1"
            />
            <p className="text-xs text-muted-foreground">Paste the tunnel address. Most servers end in /v1; it is added if you leave it out.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="agent-key">API key (optional)</Label>
            <Input
              id="agent-key"
              name="agent-api-key"
              type="password"
              {...NO_AUTOFILL}
              value={apiKey}
              onChange={(e) => onApiKeyChange(e.target.value)}
              placeholder={hasSavedKey ? "Leave blank to keep the saved key" : "Leave blank if your server needs none"}
              className="font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">Stored encrypted and never sent back to a browser. A saved key is only ever sent to the address it was saved with.</p>
          </div>
        </>
      )}
    </div>
  );
}
