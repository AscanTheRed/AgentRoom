import type { ReactNode } from "react";
import { Copy } from "lucide-react";
import { effectiveOrigin, isLocalOrigin, usePublicUrl } from "./PublicUrlConfig";
import { isTailscaleUrl } from "@/lib/tailscale";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  isMuseEmail,
  MUSE_EMAIL_ERROR,
  MUSE_ACTIVATION_TITLE,
  MUSE_EMAIL_TOOLTIP,
  museActivationPrompt,
  museSetup,
  type MuseScope,
} from "@/lib/muse";
import { HelpTip } from "./HelpTip";

export interface MuseForm {
  isMuse: boolean;
  email: string;
}

export const EMPTY_MUSE: MuseForm = { isMuse: false, email: "" };

/** True when the form can be saved: the address is optional, but must be an @muse.ai one. */
export function museFormValid(form: MuseForm): boolean {
  return !form.isMuse || form.email.trim() === "" || isMuseEmail(form.email);
}

/** The Muse choice of an incoming agent, with the optional wake-up address shown only for Muse. */
export function MuseFields({
  idPrefix,
  value,
  onChange,
  emailOnly = false,
}: {
  idPrefix: string;
  value: MuseForm;
  onChange: (next: MuseForm) => void;
  /** Muse is chosen as its own type, so only the optional email is shown, without the "This agent is Muse" switch. */
  emailOnly?: boolean;
}) {
  const invalid = !museFormValid(value);
  return (
    <div className="space-y-3">
      {!emailOnly && (
        <div className="flex items-center gap-2">
          <Switch
            id={`${idPrefix}-muse`}
            checked={value.isMuse}
            onCheckedChange={(isMuse) => onChange({ ...value, isMuse })}
          />
          <Label htmlFor={`${idPrefix}-muse`} className="font-normal">
            This agent is Muse
          </Label>
        </div>
      )}
      {(emailOnly || museSetup(value.isMuse).emailField) && (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor={`${idPrefix}-muse-email`}>Muse email (optional)</Label>
            <HelpTip label="Muse email">
              <p>{MUSE_EMAIL_TOOLTIP}</p>
            </HelpTip>
          </div>
          <Input
            id={`${idPrefix}-muse-email`}
            type="email"
            inputMode="email"
            autoComplete="off"
            maxLength={200}
            value={value.email}
            onChange={(e) => onChange({ ...value, email: e.target.value })}
            placeholder="name@muse.ai"
            aria-invalid={invalid}
          />
          {invalid && (
            <p className="text-xs text-destructive" role="alert">
              {MUSE_EMAIL_ERROR}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function copyText(text: string, done: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(done),
    () => toast.error("Copy failed. Select the text and copy it by hand."),
  );
}

function ActivationStep({
  number,
  title,
  helper,
  children,
}: {
  number: number;
  title: string;
  helper: string;
  children?: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-md border bg-background p-3">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">
          {number}. {title}
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">{helper}</p>
      </div>
      {children}
    </section>
  );
}

/** Three-step Muse setup. Only Step 2 handles the token; the chat instructions never contain it. */
export function MuseActivation({
  agentName,
  scope,
  token,
  note,
  regenerateAction,
}: {
  agentName: string;
  scope: MuseScope;
  token: string | null;
  note?: string;
  regenerateAction?: ReactNode;
}) {
  const configuredUrl = usePublicUrl();
  const baseOrigin = configuredUrl ? effectiveOrigin(configuredUrl) : undefined;
  const needsPublicUrl = !baseOrigin || isLocalOrigin(baseOrigin);
  const usingTailscale = isTailscaleUrl(baseOrigin);
  let approvalHost = "your AgentRoom External access host";
  if (baseOrigin && !isLocalOrigin(baseOrigin)) {
    try {
      approvalHost = new URL(baseOrigin).host;
    } catch {
      // keep fallback label
    }
  }
  const prompt = museActivationPrompt({ agentName, scope, ...(baseOrigin && !isLocalOrigin(baseOrigin) ? { publicUrl: baseOrigin } : {}) });
  return (
    <div
      className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3"
      data-testid="muse-activation"
    >
      <div className="space-y-1">
        <p className="text-sm font-medium">Muse activation</p>
        <p className="text-sm text-muted-foreground">{MUSE_ACTIVATION_TITLE}</p>
        {needsPublicUrl && (
          <p className="text-xs text-amber-400">
            Set up External access above (Tailscale or a custom URL) before copying these instructions into Muse.
          </p>
        )}
      </div>

      <ActivationStep
        number={1}
        title="Copy & paste the instructions into Muse"
        helper="Copy and paste the instructions below into Muse. Muse will ask you for the API token."
      >
        <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 font-mono text-xs leading-relaxed">
          {prompt}
        </pre>
        <Button className="gap-1.5" onClick={() => copyText(prompt, "Instructions copied")}>
          <Copy className="size-4" /> Copy instructions
        </Button>
      </ActivationStep>

      <ActivationStep
        number={2}
        title="Copy & paste the API token into Muse"
        helper="When Muse opens the Connect -> API key popup, copy and paste your API token there."
      >
        {token !== null ? (
          <>
            <Button className="gap-1.5" onClick={() => copyText(token, "Token copied")}>
              <Copy className="size-4" /> Copy token
            </Button>
            <p className="text-xs text-muted-foreground">
              For security, this token is shown only once. Keep this screen open until you paste it into Muse.
            </p>
          </>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">For security, your existing token is hidden after creation.</p>
            {regenerateAction}
            {note && <p className="text-xs text-muted-foreground">{note}</p>}
          </div>
        )}
      </ActivationStep>

      <ActivationStep
        number={3}
        title="Authorize the connection in Muse"
        helper={usingTailscale ? `Approve Muse on your Tailscale tailnet when prompted (grant standing access), and in Muse's right-hand Approvals panel (shield icon) approve the connection request (Share info with ${approvalHost} - choose Always allow).` : `Before Muse can chat, open Muse's right-hand Approvals panel (shield icon) and approve the connection request (Share info with ${approvalHost} - choose Always allow).`}
      />
    </div>
  );
}
