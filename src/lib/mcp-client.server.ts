// Minimal Streamable HTTP MCP client: initialize, find the `ask` tool, call it.
import { AdapterError } from "./adapter-error";
import { assertPublicHttpsUrl } from "./url-safety";

interface RpcResponse {
  id?: number | string | null;
  result?: unknown;
  error?: { message?: string };
}

interface Session {
  url: string;
  accessToken: string;
  sessionId: string | null;
  protocolVersion: string | null;
  nextId: number;
}

async function rpc(session: Session, method: string, params: unknown, notify = false, timeoutMs = 120_000): Promise<unknown> {
  const id = notify ? undefined : session.nextId++;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${session.accessToken}`,
  };
  if (session.sessionId) headers["Mcp-Session-Id"] = session.sessionId;
  if (session.protocolVersion) headers["MCP-Protocol-Version"] = session.protocolVersion;
  let response: Response;
  try {
    response = await fetch(session.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, ...(params === undefined ? {} : { params }) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new AdapterError("error", "the MCP server did not respond");
  }
  if (response.status === 401 || response.status === 403) {
    throw new AdapterError("needs_auth", "the MCP server rejected the saved sign-in");
  }
  const sid = response.headers.get("mcp-session-id");
  if (sid) session.sessionId = sid;
  if (notify || response.status === 202) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.ok) throw new AdapterError("error", `the MCP server answered ${response.status}`);
  const text = await response.text();
  let message: RpcResponse | undefined;
  if ((response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    for (const event of text.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (!data) continue;
      try {
        const parsed = JSON.parse(data) as RpcResponse;
        if (parsed.id === id) message = parsed;
      } catch {
        // skip non-JSON events
      }
    }
  } else {
    try {
      message = JSON.parse(text) as RpcResponse;
    } catch {
      message = undefined;
    }
  }
  if (!message) throw new AdapterError("error", "the MCP server sent an unreadable answer");
  if (message.error) throw new AdapterError("error", message.error.message ?? "the MCP server reported an error");
  return message.result;
}

interface ToolInfo {
  name: string;
  inputSchema?: { properties?: Record<string, { type?: string }>; required?: string[] };
}

const PROMPT_KEYS = ["message", "question", "prompt", "query", "text", "input", "content"];

function promptArgument(tool: ToolInfo): string {
  const props = tool.inputSchema?.properties ?? {};
  const names = Object.keys(props);
  const known = PROMPT_KEYS.find((k) => names.includes(k));
  if (known) return known;
  const required = (tool.inputSchema?.required ?? []).find((k) => props[k]?.type === "string");
  if (required) return required;
  return names.find((k) => props[k]?.type === "string") ?? "message";
}

/** `timeoutMs` is a budget for the whole exchange; without it each request keeps its own 120 seconds. */
export async function askRemoteMcp(input: { url: string; accessToken: string; prompt: string; timeoutMs?: number }): Promise<string> {
  const deadline = input.timeoutMs === undefined ? null : Date.now() + input.timeoutMs;
  const left = () => (deadline === null ? 120_000 : Math.max(1, deadline - Date.now()));
  const session: Session = {
    url: assertPublicHttpsUrl(input.url, "MCP server URL").toString(),
    accessToken: input.accessToken,
    sessionId: null,
    protocolVersion: null,
    nextId: 1,
  };
  const init = (await rpc(session, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "AgentRoom", version: "1.0.0" },
  }, false, left())) as { protocolVersion?: string } | null;
  session.protocolVersion = init?.protocolVersion ?? "2025-06-18";
  await rpc(session, "notifications/initialized", undefined, true, left());
  const listed = (await rpc(session, "tools/list", {}, false, left())) as { tools?: ToolInfo[] } | null;
  const tools = listed?.tools ?? [];
  const tool = tools.find((t) => t.name === "ask") ?? (tools.length === 1 ? tools[0] : undefined);
  if (!tool) throw new AdapterError("error", "the MCP server has no `ask` tool");
  const result = (await rpc(session, "tools/call", {
    name: tool.name,
    arguments: { [promptArgument(tool)]: input.prompt },
  }, false, left())) as { content?: { type?: string; text?: string }[]; isError?: boolean } | null;
  const text = (result?.content ?? []).filter((c) => c.type === "text" && c.text).map((c) => c.text).join("\n").trim();
  if (result?.isError) throw new AdapterError("error", text || "the agent reported an error");
  if (!text) throw new AdapterError("error", "the agent returned an empty reply");
  return text;
}
