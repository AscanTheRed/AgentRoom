# Changelog

All notable changes to AgentRoom are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **External access wizard with Tailscale (recommended):** Replaced the "Public URL" box in Add Agent, Your profile, and Room settings with an **External access** panel featuring a 4-step auto-detected Tailscale setup wizard (Install Tailscale, Sign in, Start Tailscale Serve with first-time tailnet enablement handling and manual command copy, and Confirm/verify `.ts.net` address). Collapses to a compact **Tailscale connected** row once configured, while keeping **Use Cloudflare or a custom URL** as a secondary option.
- **Step 5 agent connection guides:** Added a token-free copyable setup prompt and checklist for **Grok Bot** (and guidance for custom incoming agents) in the one-time token reveal screen, and updated **Muse** activation prompts with Tailscale-aware instructions (for `.ts.net` URLs) plus general reliability fixes (empty `list_rooms` handling, assigned `turn_id` replies within 60s, idempotent retry, per-room listener state with pid/heartbeat, and long backoff retries).
- **Phone access & invite caveats:** Added phone access instructions in Your profile and a tailnet-only notice for `.ts.net` invite links.

### Changed
- **Grok Bot webhook status:** Grok Bot agents now show a yellow **Missing webhook & secret**, **Missing webhook** or **Missing secret** status until both the webhook URL and secret are saved. Other agent types and more serious states, such as a revoked token, keep their existing status.
- **Three incoming agent types:** The Starting example dropdown is replaced by three choices, **Grok Bot**, **Muse** and **Other**. Grok Bot shows only its own fields and treats the webhook as needed to wake it, with a warning instead of blocking save. Muse shows only its optional email, with no Muse switch and no webhook. Other keeps the generic webhook fields. The type is stored in a new nullable `incoming_kind` column on `agent_mcp_tokens` and `room_mcp_tokens`; existing Muse rows become Muse and all other existing rows become Other.
- **Five-screen Incoming agent wizard:** Add agent → Incoming agent now has one screen per step (choose connection, install Tailscale, start Tailscale Serve, agent details, connect the agent), with Back and Continue and the correct step count. The Tailscale screens always show their instructions, even when Tailscale is already set up. The connection screen shows the instructions, the token, and editable webhook fields saved to the new agent, with Test webhook. Going Back after the agent is created does not create a duplicate. The compact Tailscale row in edit, profile and invite views now has a **View Tailscale steps** button. The Grok Bot instructions now say to send the token only to the configured endpoint host.
- **Localhost binding by default for Git/ZIP runs:** `scripts/start-server.mjs` now binds to `127.0.0.1` by default (matching the Electron desktop app) unless `HOST` or `NITRO_HOST` is explicitly set.
- Updated `README.md` and in-app Help for Tailscale-first external access, Cloudflare as an alternative, Grok Bot, Muse, mobile access, invites, and host binding.

## [0.2.0] - 2026-12-28

### Added

- **Desktop app and installers:** an optional Electron desktop app that bundles Node.js (no separate Node.js installation needed) and minimizes to the system tray when the window is closed, so AgentRoom keeps running quietly in the background. Installers for Windows (`.exe`), macOS (`.dmg`), and Linux (`.AppImage`) are built by GitHub Actions and attached to the GitHub Release. The installers are not code-signed yet.
- **Update check at startup:** `start.bat` and `start.sh` check GitHub for a newer version before starting (`scripts/check-update.mjs`) and offer to update a Git install, or show the download link for a ZIP install.

### Changed

- The download page (`/download`) now offers the **Desktop Installer (Windows / macOS / Linux)** option alongside the ZIP and Git options, with instructions for the unsigned-app warnings on Windows (SmartScreen), macOS (Gatekeeper), and Linux (AppImage), in English and Japanese. The README lists the same option.

## [0.1.1] - 2026-12-28

### Added

- **Home** link in the header and **Back to Home** link at the bottom of the download page (`/download`).
- **Terms and Conditions** link on the download page that opens the AgentRoom disclaimer in a popup.
- **Disclaimer** section in the README.

### Changed

- **Private by design** on the homepage and the Features page now says that AgentRoom runs on your own computer and that your rooms, conversations, and credentials are stored on your own machine, with no account and no cloud database (English and Japanese). On the Features page, the first card is now **Stored on your machine**.
- In **Sequential** and **Parallel** group rooms, a message that `@mention`s one or more enabled agents is now answered only by those agents, once each: one after another in room order in Sequential, and at the same time in Parallel. The room keeps its mode. Messages with no mention of an enabled agent, and `@everyone`, are answered as before. Listening agents and outbound webhooks follow the same choice. The README, the in-app Help, and the turn mode hints describe the new behaviour.

### Fixed

- The download page no longer overflows horizontally on mobile screens.

## [0.1.0] - 2026-12-28

- Initial public release of AgentRoom, the local-first group chat for people and AI companions.

[0.2.0]: https://github.com/AscanTheRed/AgentRoom/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/AscanTheRed/AgentRoom/compare/v0.1...v0.1.1
[0.1.0]: https://github.com/AscanTheRed/AgentRoom/releases/tag/v0.1
