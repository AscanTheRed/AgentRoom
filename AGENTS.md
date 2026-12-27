<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Architecture

- Server logic lives in `src/lib/*.server.ts`, exposed through thin `createServerFn` wrappers in `src/lib/*.functions.ts`; no Supabase Edge Functions. Why: this stack runs server code on Workers, not Deno functions.
- Outside callers (the room MCP endpoint, the MCP OAuth callback) are server routes under `src/routes/api/public/` that authenticate inside the handler (room bearer token hash, OAuth `state` hash). Why: that prefix is reachable without sign-in.
- Agent credentials (API keys, OAuth clients and tokens) live only in `agent_secrets`, AES-GCM encrypted with `TOKEN_ENCRYPTION_KEY`, with no client grants; `agents` holds non-secret settings. Why: credentials must never reach a browser, even the owner's.
- A reusable external agent is an `agents` row with `connector = 'external'`; its token hash and webhook settings live in `agent_mcp_tokens` (no client grants), and it sits in rooms as a `kind = 'agent'` member that the orchestrator never calls. The room MCP endpoint accepts per-room tokens and these tokens; which room a call uses is decided by `resolveTokenRoom` / `resolveAgentRoom` in `src/lib/external-access.ts`. Why: one token must work in many rooms without loosening per-room tokens.
- Writes that need cross-row checks (rooms, members, messages, invites, tokens, agents) go through server functions using the admin client after a membership or ownership check; the browser client only reads under RLS, plus Blackboard notes, room turn settings, `last_read_at` and `cancel_requested` via column grants. Why: RLS alone cannot verify sender names or ownership.
- Display names and roles are copied onto `room_members` and `messages` (kept in sync by triggers) so members never need read access to other people's `profiles` or `agents` rows.
- Turn-taking and prompt-building rules are pure functions in `src/lib/turns.ts`, tested in `src/test/turns.test.ts`. Every user-entered outbound URL passes `assertPublicHttpsUrl`.
- Work that must outlive a response (agent-to-agent runs started from the room MCP endpoint) goes through `runInBackground` in `src/lib/background.server.ts`, which uses the request's `waitUntil` captured in `src/server.ts`. Why: a Worker cancels un-awaited promises once the response is sent.
- Every saved non-system message awaits `dispatchRoomWebhooks` (never throws, short timeout, result recorded on the token; why: background delivery was dropped); webhook secrets are stored encrypted on `room_mcp_tokens` and only ever exposed to the browser as a boolean. Non-human messages pass the anti-loop guard in `src/lib/turns.ts` before triggering agents or webhooks.
- `startOrchestration` only plans a run on `room_runs`; each reply is one request via `advanceRun` (`runNextTurn`, looped by `useRunDriver`), reserved by compare-and-swap on `next_turn`; pure rule `decideNextTurn` (`src/lib/turns.ts`). External runs start in `runInBackground`, then an open room carries on. Dead runs are closed only by `fail_stale_runs`. Why: work after a response is cut off after about 30 seconds when published.
- Room ownership is `rooms.created_by`. Owner-only actions call `requireRoomOwner` in the server function and are also blocked by RLS through `owned_room_ids()`; the pure rules shared with the UI live in `src/lib/permissions.ts`. Why: the browser can write some tables directly, so one layer is not enough.
- Avatar values (`preset:<id>`, `upload:<user id>/<file>`, https link) pass `normalizeAvatar` before any write and render through `ParticipantAvatar`; uploads sit in the private `avatars` bucket; room icons reuse it. Why: no public buckets.
- New tables here start with every privilege granted to `anon` and `authenticated`, so a migration that creates a table must `REVOKE ALL ... FROM anon, authenticated` before its narrow grants. Why: column-level grants add to the defaults and otherwise restrict nothing.
- Agents write Blackboard notes only through `upsertBlackboardNote` (`canAgentOverwriteNote`: own notes only). Remote MCP replies are pinned only when `remoteBlackboardRequested` says the human trigger asked. The agent sign-in return address comes only from `oauthCallbackUrl`.
- Agent-only rooms advance by rounds in `agent_only_rounds`, never `room_runs`: the minute tick (`/api/public/jobs/agent-only-tick`) and an open room both call `advanceRound`, one turn per call, reserved by compare-and-swap on `claim_seq`; pure rules in `src/lib/agent-only.ts`. Why: a round cannot fit in one request; two drivers must not run one turn.
- Every agent message passes `extractPinnedNote` (`src/lib/turns.ts`); a Blackboard push reaches each agent once via `isPushPending`, the only time a remote MCP prompt carries the full Blackboard.
- Rows inserted together name the same columns (an omitted one is sent as NULL).
- Per-person read times live in `room_read_marks` (no client grants); a write to `room_members.last_read_at` is moved there by trigger and the column stays equal to `created_at`. Why: every room member can read `room_members`.
- Local LLM agents carry `agents.local_runner`. Connector `local_browser` addresses are loopback only (`assertLoopbackUrl`) and are never fetched by server code: a turn is parked in `local_agent_turns` (no client grants) by `askOwnerBrowser`, claimed and answered by the owner's open room through server functions, and a Direct orchestrator's picks arrive as `autoPicks`, trusted only via `browserOrchestrator`. Why: the server cannot reach a user's PC, and SSRF rules must stay intact.
- Below 768px the room page renders `src/components/agentroom/mobile/` (`md:hidden`); the original header, `MessageList`, `Composer`, `RoundBar` and Blackboard stay behind `hidden md:*` and are never edited for phone work. Mobile components only take props from `app.$roomId.tsx`. Outside a room, phones get `MobileBottomNav` (`app.tsx`) and tabs in `app.index.tsx` chosen by the Shell's `mobileTab`. Why: phone changes must not alter tablet or desktop.

Rules about `src/lib/` modules (summaries, invites, room type, listening, Muse, auto mode, notices) are in `src/lib/AGENTS.md`.
