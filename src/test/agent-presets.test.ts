import { describe, expect, it } from "vitest";
import { connectorLabel } from "@/components/agentroom/bits";
import {
  AGENT_TYPES,
  CUSTOM_MCP_SERVER,
  MCP_COMPANIONS,
  startingPreset,
} from "@/lib/agent-presets";

const COMPANION_NAMES = ["Yuki", "Ani", "Jareth", "Karat", "Mika", "Nixie", "Benny", "Valentine", "Asami"];
const COMPANION_URLS = [
  "https://mcp.animates.ai/mcp/yuki",
  "https://mcp.animates.ai/mcp/ani",
  "https://mcp.animates.ai/mcp/jareth",
  "https://mcp.animates.ai/mcp/krat",
  "https://mcp.animates.ai/mcp/mika",
  "https://mcp.animates.ai/mcp/nixie",
  "https://mcp.animates.ai/mcp/raccoon",
  "https://mcp.animates.ai/mcp/valentine",
  "https://mcp.animates.ai/mcp/asami",
];

describe("Add agent wizard presets", () => {
  it("lists the exact Animates companions and confirmed MCP URLs in the requested order", () => {
    expect(MCP_COMPANIONS.map((preset) => preset.label)).toEqual(COMPANION_NAMES);
    expect(MCP_COMPANIONS.map((preset) => preset.mcpUrl)).toEqual(COMPANION_URLS);
    expect(MCP_COMPANIONS.every((preset) => preset.tab === "mcp" && preset.role === "companion" && preset.name === preset.label)).toBe(true);
    expect(MCP_COMPANIONS.every((preset) => !("guessedUrl" in preset))).toBe(true);
  });

  it("prefills a selected companion and clears the URL for Custom MCP Server", () => {
    expect(startingPreset("mcp", "Asami")).toMatchObject({
      name: "Asami",
      role: "companion",
      mcpUrl: "https://mcp.animates.ai/mcp/asami",
    });
    expect(CUSTOM_MCP_SERVER.label).toBe("Custom MCP Server");
    expect(startingPreset("mcp", "Custom MCP Server")).toMatchObject({ role: "companion", mcpUrl: "" });
    expect(startingPreset("mcp", "Custom MCP Server").name).toBeUndefined();
  });

  it("uses the exact visible type names without changing preset connector tabs", () => {
    expect(AGENT_TYPES.map((type) => type.title)).toEqual(["API", "MCP Server", "Incoming agent", "Local LLM"]);
    expect(AGENT_TYPES.map((type) => type.tab)).toEqual(["openai", "mcp", "external", "local"]);
  });
});

describe("visible connector labels", () => {
  it.each([
    ["openai_compatible", "API"],
    ["mcp_remote", "MCP Server"],
    ["external", "Incoming agent"],
    ["local_browser", "Local LLM"],
  ])("maps %s to %s", (connector, label) => {
    expect(connectorLabel(connector)).toBe(label);
  });

  it("keeps the fallback for an unknown connector", () => {
    expect(connectorLabel("something_else")).toBe("Agent");
  });
});
