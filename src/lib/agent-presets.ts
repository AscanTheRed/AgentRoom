// Presentation presets for the Add agent wizard. Stored connector values never change.
import { LOCAL_TYPE_TEXT } from "./local-llm";

export interface AgentPreset {
  tab: "openai" | "mcp" | "external" | "local";
  name?: string;
  role?: "companion" | "advisor" | "specialist";
  mcpUrl?: string;
  baseUrl?: string;
  model?: string;
  /** Incoming agents only: this starting example is Muse, which is saved with the agent. */
  muse?: boolean;
}

export type AgentConnectionTab = AgentPreset["tab"];
export type AgentStart = AgentPreset & { label: string };

export const AGENT_TYPES: { tab: AgentConnectionTab; title: "API" | "MCP Server" | "Incoming agent" | "Local LLM"; text: string }[] = [
  {
    tab: "openai",
    title: "API",
    text: "AgentRoom calls a model through its API, such as Grok. Needs a base URL, model name and API key.",
  },
  {
    tab: "mcp",
    title: "MCP Server",
    text: "AgentRoom calls an agent that already has its own MCP server, such as Animates companions.",
  },
  {
    tab: "external",
    title: "Incoming agent",
    text: "The agent connects to AgentRoom itself, such as Grok Bot or Muse. AgentRoom gives it a token, and the agent uses that token to read and write in rooms.",
  },
  {
    // Runner presets (LM Studio, Ollama, Atomic Chat, Custom) and the two connection roads live in ./local-llm.
    tab: "local",
    title: "Local LLM",
    text: LOCAL_TYPE_TEXT,
  },
];

// API agents have no starting examples here: their provider is chosen in the wizard (./provider-presets).
export const API_START: AgentStart = { label: "API", tab: "openai", role: "advisor", baseUrl: "", model: "" };

// Keep this visible order in sync with the companion dropdown and its unit test.
export const MCP_COMPANIONS: AgentStart[] = [
  { label: "Yuki", tab: "mcp", name: "Yuki", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/yuki" },
  { label: "Ani", tab: "mcp", name: "Ani", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/ani" },
  { label: "Jareth", tab: "mcp", name: "Jareth", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/jareth" },
  { label: "Karat", tab: "mcp", name: "Karat", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/krat" },
  { label: "Mika", tab: "mcp", name: "Mika", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/mika" },
  { label: "Nixie", tab: "mcp", name: "Nixie", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/nixie" },
  { label: "Benny", tab: "mcp", name: "Benny", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/raccoon" },
  { label: "Valentine", tab: "mcp", name: "Valentine", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/valentine" },
  { label: "Asami", tab: "mcp", name: "Asami", role: "companion", mcpUrl: "https://mcp.animates.ai/mcp/asami" },
];

export const CUSTOM_MCP_SERVER: AgentStart = { label: "Custom MCP Server", tab: "mcp", role: "companion", mcpUrl: "" };

export const INCOMING_STARTS: AgentStart[] = [
  { label: "Grok Bot", tab: "external", name: "Grok Bot", role: "specialist" },
  { label: "Muse", tab: "external", name: "Muse", role: "companion", muse: true },
  { label: "Custom incoming agent", tab: "external", role: "specialist" },
];

// Local LLM agents pick their runner in the wizard (./local-llm), like API agents pick a provider.
export const LOCAL_START: AgentStart = { label: "Local LLM", tab: "local", role: "advisor", baseUrl: "", model: "" };

export const STARTING_PRESETS: Record<AgentConnectionTab, AgentStart[]> = {
  openai: [API_START],
  mcp: [...MCP_COMPANIONS, CUSTOM_MCP_SERVER],
  external: INCOMING_STARTS,
  local: [LOCAL_START],
};

export const DEFAULT_START: Record<AgentConnectionTab, string> = {
  openai: "API",
  mcp: "Yuki",
  external: "Grok Bot",
  local: "Local LLM",
};

export function startingPreset(tab: AgentConnectionTab, label: string): AgentStart {
  const options = STARTING_PRESETS[tab];
  return options.find((preset) => preset.label === label) ?? options[0] ?? { label: "Custom", tab };
}
