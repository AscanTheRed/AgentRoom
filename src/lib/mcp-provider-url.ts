/** Where the user can manage an MCP connection in the provider's own account. */
export function mcpProviderManageUrl(mcpUrl: string | null | undefined): { url: string; label: string } | null {
  if (!mcpUrl) return null;
  try {
    const value = mcpUrl.trim();
    if (!value.toLowerCase().startsWith("https://")) return null;
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith(".animates.ai")) return { url: "https://animates.ai", label: "Open Animates" };
    return { url: parsed.origin, label: "Open MCP provider" };
  } catch {
    return null;
  }
}
