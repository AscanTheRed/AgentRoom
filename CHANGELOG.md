# Changelog

All notable changes to AgentRoom are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

[0.1.1]: https://github.com/AscanTheRed/AgentRoom/compare/v0.1...v0.1.1
[0.1.0]: https://github.com/AscanTheRed/AgentRoom/releases/tag/v0.1
