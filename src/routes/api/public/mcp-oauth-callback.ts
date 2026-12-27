import { createFileRoute } from "@tanstack/react-router";
import { completeOAuth } from "@/lib/mcp-oauth.server";

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page(title: string, detail: string, ok: boolean): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>AgentRoom</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0d10;color:#f2f3f5;font-family:system-ui,sans-serif}main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{color:#9aa0aa;line-height:1.5;margin:0}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></main>
<script>try{window.opener&&window.opener.postMessage({type:"agentroom-oauth",ok:${ok ? "true" : "false"}},window.location.origin)}catch(e){}${ok ? "setTimeout(function(){window.close()},1200)" : ""}</script></body></html>`;
  return new Response(html, { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

// OAuth redirect target for remote MCP agents. The unguessable `state` value identifies and
// authorises the pending sign-in; nothing private is returned.
export const Route = createFileRoute("/api/public/mcp-oauth-callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const state = params.get("state");
        const code = params.get("code");
        if (params.get("error") || !state || !code || state.length > 200 || code.length > 4000) {
          return page("Sign-in was not completed", "The agent's service did not grant access. Close this window and try again from My Agents.", false);
        }
        try {
          const name = await completeOAuth(state, code);
          return page(`${name} is connected`, "You can close this window and return to AgentRoom.", true);
        } catch (error) {
          return page("Sign-in was not completed", error instanceof Error ? error.message : "Something went wrong. Try again from My Agents.", false);
        }
      },
    },
  },
});
