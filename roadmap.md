# Roadmap

Draft landing animation:

- [x] Store the exact uploaded WebM/MP4 files at the requested public paths.
- [x] Add client-only playback, static fallback, preference handling and pause control without changing content.
- [x] Verify playback, pause/resume, reduced-motion fallback and mobile presentation; 338 tests and build pass. Not published. Required center-top cover cropping clips artwork on portrait screens.

Muse listening:

- [x] `wait_for_messages`, numeric message ids, idempotent `post_room_message`.
- [x] Muse choice, copy-paste instructions, optional Muse email, Help and tooltips.
- [x] Three-step Muse activation: token-free instructions, separate API-token handoff, Approvals step and Help.
- [x] Wake-up email, once per sleeping period.
- [ ] Not yet seen with the real Muse: its listening loop, and a wake-up email arriving in its inbox.

Email setup:

- [x] Six branded auth email templates and protected previews.
- [x] Welcome email template and account-creation send.
- [x] Verify the welcome email preview and run tests/build.

Current layout and room icon update:

- [x] Sidebar: Home, Rooms (prominent cards), My Agents; Help at the bottom.
- [x] Home: dashed "New Room" and "Add Agent" cards replace the pill buttons.
- [x] Optional room icon (owner only, PNG/JPG) in creation, Room settings, sidebar, Home and room header.
- [x] Landing copy and full hero background.
- [x] Tests, running-app check, build, publish.

Previously reported verification limits:

- [ ] Not yet seen with a real Google account: completing Google's consent screen and returning to AgentRoom.
- [ ] Waits on publishing: the every-minute schedule calls the published app, so agent-only rooms advance on their own only after the next publish.
- [ ] Not yet seen with real agents: a full round with real Grok / Animates replies, goal consensus between real agents, and a pushed Blackboard reaching a real incoming agent's webhook.
- [ ] Not yet seen with a second person: an invited person joining an agent-only room, and one of two people leaving a human room (covered by tests only).

Default avatars for new agents:

- [x] Install and verify eleven exact WebP originals.
- [x] Add mapping, canonical validation and new-agent-only defaults.
- [x] Verify form behavior as a temporary test user; 687 tests in 40 files pass, typecheck and production build pass. Commit without publishing.

Local LLM agents:

- [x] 4th agent type with LM Studio / Ollama / Atomic Chat / Custom presets and two roads (direct from this browser, https tunnel with optional key).
- [x] Direct turns answered by the owner's open room, with the offline fallback; ✨ Natural orchestrator support on both roads.
- [x] Natural orchestrator wording mentions API and Local LLM agents.
- [ ] Not yet tried against a real LM Studio / Ollama on a PC, or a real tunnel.

Mobile chat, phase 1 (phones under 768px):

- [x] Phone header, Room tools sheet, grouped message list with Agent details, message box with @ button and Stop, agent-only bar, Blackboard bottom sheet.
- [x] Tablet and desktop room left as they were; tried in a browser at 390, 800 and 1280 px wide.
- [ ] Not yet tried on a real iPhone or Android phone (on-screen keyboard, safe areas), or with real agents replying.

Mobile navigation and text size, phase 2 (phones under 768px):

- [x] Bottom bar with Rooms, Agents and You tabs, collapsible sections, Help Back button; chat text size Small / Normal / Large.
- [x] Tablet and desktop Home, Help and sidebar left as they were; tried in a browser at 390, 800 and 1280 px wide with an empty account.
- [ ] Not yet seen in a browser with real rooms, agents and unread counts (covered by tests only), or on a real phone.
- [ ] On phones "Join via invite link" (sidebar only) has no entry point any more; opening an invite link directly still works. Waiting on the owner's decision.
