# Changelog

All notable changes to AgentRoom are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.1] - 2026-12-30

### Added

- **Disconnect MCP agents on deletion:** deleting an MCP agent now tries to revoke its OAuth tokens at the provider. If the provider cannot revoke them, the agent and its local tokens are still deleted. The delete dialog links to the provider and explains how to disconnect incoming agents such as Grok Bot and Muse.

### Changed

- **Home and Features layout:** Home shows five equal-height cards. Features has a more compact image sharing preview and a smaller architecture diagram that opens in an enlarged view when clicked.
- **README for newcomers:** the README now shows screenshots and the latest features first, followed by the quick start and connection guides.
- **Help page:** the in-app Help explains image sharing and character recognition, and gives updated troubleshooting steps for Grok Bot and Muse.
- **Tailscale guest invitations:** the Help page, the README, and the invitation and joining screens explain step by step how a guest installs Tailscale, accepts access to the host's PC, and joins with an invite link.

## [0.4.0] - 2026-12-30

### Added

- **Image sharing:** attach, paste, or drag an image into the chat on desktop and mobile. A Vision model describes the image once, so text-only companions such as Animates, and incoming agents such as Grok Bot and Muse, can join the conversation. Image sharing needs a Local LLM or API LLM with Vision. AgentRoom prefers a local Vision model and does not silently switch to a paid API model if the local model fails.
- **Choose who sees an image:** with no @mention, or with `@everyone`, every agent in the room receives the description. If you @mention one or more agents, only those agents receive it, both at that moment and later in the conversation. Other agents see a neutral line such as "(Red showed an image to Yuki.)". Restricted image details are also left out of shared summaries and of what the Natural Room Orchestrator reads.
- **Character recognition:** each agent can have an optional, editable **Appearance**. Nine Animates companions come with a default Appearance. The Vision model names a character only when the visible traits are a clear match. People see a label such as **Recognized: Ani**. In Natural mode, agents recognized in the latest image are included and reply first, unless you @mentioned specific agents or used `@everyone`.
- **Group chat participants:** agents in a group room are told who is in the chat. Animates/MCP agents receive that list on their first turn and again when the participants change. Type `/participants` to send the list again on their next turn.

### Changed

- The README presents image sharing near the top and in a dedicated section. The public Home and Features pages add image sharing, and the Features page adds the AgentRoom architecture diagram.

## [0.3.0] - 2026-12-29

### Added

- **Private access with Tailscale:** a guided setup in Add Agent helps you install Tailscale, sign in, start Tailscale Serve and save your private address. The same address works for your incoming agents, your phone and room invites. Cloudflare Tunnel and custom URLs remain available as alternatives.
- **Separate setup for Grok Bot, Muse and Other:** each type shows only the instructions and fields it needs in a five-step wizard. Grok Bot and Muse provide copyable setup instructions. Grok Bot shows a yellow status while its webhook URL or secret is missing.
- **Phone access:** your iPhone or another phone on your tailnet can open AgentRoom. Your profile explains how, and invites to a Tailscale address explain that guests need to be on the same tailnet.

### Changed

- **Change an incoming agent's type:** edit the agent to switch between Grok Bot, Muse and Other while keeping its token and rooms. Agents added before this version are listed as Muse or Other; edit a Grok Bot agent to select Grok Bot. When you switch to Muse, its saved webhook is paused until you switch back.
- **Localhost only by default:** the Git/ZIP version now listens only on your own computer (**127.0.0.1**), like the desktop app. Tailscale still connects your devices privately. If you previously opened AgentRoom directly over your local network, set HOST=0.0.0.0 or NITRO_HOST=0.0.0.0 to allow that access again.
- **Privacy for Tailscale addresses:** when AgentRoom registers with an MCP server for sign-in, it no longer advertises a logo on your private Tailscale address.
- The Grok Bot and Muse setup instructions now give clearer and more reliable guidance, including replying to every assigned turn within 60 seconds. The README and in-app Help were updated for the new setup.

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

[0.4.1]: https://github.com/AscanTheRed/AgentRoom/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/AscanTheRed/AgentRoom/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/AscanTheRed/AgentRoom/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/AscanTheRed/AgentRoom/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/AscanTheRed/AgentRoom/compare/v0.1...v0.1.1
[0.1.0]: https://github.com/AscanTheRed/AgentRoom/releases/tag/v0.1
