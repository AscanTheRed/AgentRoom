import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isOrchestratorConnector, orchestratorLabel, type OrchestratorOption } from "@/lib/auto-mode";
import { cn } from "@/lib/utils";

const AUTOMATIC = "automatic";

/**
 * The agents offered as Natural orchestrator: API agents and Local LLM agents (on either road)
 * that have a model. Everything else (MCP Server, Incoming agent) can never orchestrate.
 */
export function orchestratorOptions(agents: readonly { id: string; name: string; connector: string; model: string | null }[]): OrchestratorOption[] {
  return agents.filter((a) => isOrchestratorConnector(a.connector) && Boolean(a.model)).map((a) => ({ id: a.id, name: a.name, model: a.model }));
}

/**
 * Which API agent silently decides who answers in a Natural ("auto") room. "Automatic" keeps the built-in
 * order. Only the room owner can change it; everyone else sees the current choice.
 */
export function AutoOrchestratorSelect({
  value,
  options,
  fallbackName,
  owner,
  disabledHint,
  onChange,
  className,
}: {
  value: string | null;
  /** The room owner's API agents. Empty for people who are not the owner. */
  options: OrchestratorOption[];
  /** Shown for a saved choice that is not among the options. */
  fallbackName: string;
  owner: boolean;
  disabledHint: string;
  onChange: (agentId: string | null) => void;
  className?: string;
}) {
  const listed = value !== null && !options.some((o) => o.id === value) ? [...options, { id: value, name: fallbackName, model: null }] : options;
  return (
    <Select value={value ?? AUTOMATIC} disabled={!owner} onValueChange={(v) => onChange(v === AUTOMATIC ? null : v)}>
      <SelectTrigger
        aria-label="Natural orchestrator"
        title={owner ? "Natural orchestrator: the API or Local LLM agent that silently picks who speaks next in ✨ Natural mode" : disabledHint}
        className={cn("h-8 min-w-0 gap-1 text-xs [&>span]:truncate", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-w-[min(22rem,calc(100vw-1.5rem))]">
        <SelectItem value={AUTOMATIC}>Automatic</SelectItem>
        {listed.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {orchestratorLabel(o)}
          </SelectItem>
        ))}
        <p className="border-t px-2 py-1.5 text-xs leading-5 text-muted-foreground">An agent from My Agents orchestrates silently without joining the chat. A chosen agent is the only one used, never another API service.</p>
      </SelectContent>
    </Select>
  );
}
