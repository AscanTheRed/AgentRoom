import { agentDisplayStatus } from "@/lib/grokbot-status";
// The Agents tab on phones (below 768px): saved agents grouped by how they connect, each group folding away.
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { cn } from "@/lib/utils";
import { ParticipantAvatar } from "../Avatar";
import { connectorLabel, RoleBadge, StatusBadge } from "../bits";
import { useShell } from "../shell-context";
import { useCollapsed } from "./use-collapsed";

type Agent = Tables<"agents">;

export const AGENTS_GROUP_COLLAPSED_PREFIX = "agentroom:mobile:agents-group-collapsed:";
/** The wizard's order; anything else follows in the order it first appears. */
const GROUP_ORDER = ["API", "MCP Server", "Incoming agent", "Local LLM"];
const card = "rounded-2xl border border-border/60 bg-card/80 backdrop-blur-sm";

export function agentGroupKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function groupAgents(agents: Agent[]): { label: string; key: string; agents: Agent[] }[] {
  const groups = new Map<string, Agent[]>();
  for (const agent of agents) {
    const label = connectorLabel(agent.connector, agent.local_runner);
    groups.set(label, [...(groups.get(label) ?? []), agent]);
  }
  const rank = (label: string) => {
    const index = GROUP_ORDER.indexOf(label);
    return index === -1 ? GROUP_ORDER.length : index;
  };
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b)).map(([label, list]) => ({ label, key: agentGroupKey(label), agents: list }));
}

function Group({ label, groupKey, agents }: { label: string; groupKey: string; agents: Agent[] }) {
  const shell = useShell();
  const [collapsed, toggle] = useCollapsed(`${AGENTS_GROUP_COLLAPSED_PREFIX}${groupKey}`);
  return (
    <section aria-label={label} className={card}>
      <button type="button" aria-expanded={!collapsed} onClick={toggle} className="grid min-h-12 w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-2xl px-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
        {collapsed ? <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[11px] font-semibold uppercase tracking-widest text-primary">{label}</span>
          <span data-testid="mobile-group-count" className="shrink-0 rounded-full border border-border/60 px-1.5 text-[11px] text-muted-foreground">
            {agents.length}
          </span>
        </span>
      </button>
      <ul hidden={collapsed} className="px-1 pb-1">
        {agents.map((agent) => (
          <li key={agent.id} data-testid="mobile-agent-row" className="rounded-xl">
            <button
              type="button"
              aria-label={`Edit ${agent.name}`}
              onClick={() => shell.openAgentDialog({ agent })}
              className="grid min-h-14 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-2 py-2 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60"
            >
              <ParticipantAvatar value={agent.avatar_url} name={agent.name} role={agent.role} className="size-10" />
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium">{agent.name}</span>
                  {agent.role && <RoleBadge role={agent.role} />}
                </span>
                <span className="mt-0.5 block">
                  <StatusBadge status={agentDisplayStatus(agent)} />
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
            {agent.connector === "mcp_remote" && agent.status !== "connected" && (
              <div className="px-2 pb-2 pl-[3.75rem]">
                <button
                  type="button"
                  onClick={() => shell.connectAgent(agent.id)}
                  className="inline-flex h-11 items-center rounded-lg border border-warning/40 bg-warning/10 px-4 text-sm font-medium text-warning focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Connect now
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MobileAgentsTab({ agents }: { agents: Agent[] }) {
  const shell = useShell();
  return (
    <div data-testid="mobile-agents-tab" className="flex min-w-0 flex-1 flex-col pb-24 md:hidden">
      <div className="sticky top-0 z-10 shrink-0 border-b border-border/60 bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="grid h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4">
          <h1 className="truncate text-lg font-semibold">Agents</h1>
          <button type="button" aria-label="New Agent" onClick={() => shell.openAgentDialog()} className="inline-flex h-10 items-center gap-1 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            <Plus className="size-4" aria-hidden="true" /> New
          </button>
        </div>
      </div>
      <div className="space-y-3 px-3 py-3">
        {agents.length === 0 && (
          <div className={cn(card, "px-4 py-10 text-center")}>
            <p className="font-medium">No agents yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Add your first one: the wizard explains the four kinds.</p>
            <button type="button" onClick={() => shell.openAgentDialog()} className="mt-4 inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              <Plus className="size-4" aria-hidden="true" /> New Agent
            </button>
          </div>
        )}
        {groupAgents(agents).map((group) => (
          <Group key={group.key} label={group.label} groupKey={group.key} agents={group.agents} />
        ))}
      </div>
    </div>
  );
}
