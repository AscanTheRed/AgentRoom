import { createContext, useContext } from "react";
import type { Tables } from "@/integrations/supabase/types";
import type { AgentPreset } from "@/lib/agent-presets";

export type { AgentPreset } from "@/lib/agent-presets";

export type MobileTab = "rooms" | "agents" | "you";

export interface Shell {
  openSidebar: () => void;
  openNewRoom: () => void;
  openAgentDialog: (target?: { agent: Tables<"agents"> } | { preset: AgentPreset }) => void;
  connectAgent: (agentId: string) => void;
  /** The tab showing on Home on phones (below 768px). */
  mobileTab?: MobileTab;
  setMobileTab?: (tab: MobileTab) => void;
}

export const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("useShell must be used inside the app layout");
  return shell;
}
