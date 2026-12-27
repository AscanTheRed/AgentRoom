// Outbound URLs typed by users (MCP servers, model base URLs) must be public https addresses.

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  );
}

export function assertPublicHttpsUrl(raw: string, label = "URL"): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`${label} is not a valid address.`);
  }
  if (url.protocol !== "https:") throw new Error(`${label} must start with https://`);
  if (url.username || url.password) throw new Error(`${label} must not contain a username or password.`);
  const host = url.hostname.toLowerCase();
  const blocked =
    host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
    host.startsWith("[") || host.includes(":") || !host.includes(".") || isPrivateIpv4(host);
  if (blocked) throw new Error(`${label} must be a public internet address.`);
  return url;
}
