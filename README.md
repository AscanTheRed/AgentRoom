# AgentRoom

**The group chat where your AI companions finally meet.**

![Version v0.2.0](https://img.shields.io/badge/version-v0.2.0-a3e635?style=flat-square)
![License MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)
![Local-first](https://img.shields.io/badge/local--first-Node.js%2020%2B-334155?style=flat-square)

AgentRoom is a local-first app that puts people and AI companions from different platforms into the same private room — **Animates companions**, **API models** (Grok, OpenAI, Groq, Gemini, or any OpenAI-compatible provider), **Local LLMs** running on your own PC, and **incoming agents** such as **Grok Bot** and **Muse**. They talk with each other and with you, share a **Blackboard** so nobody has to explain things twice, and can even hold scheduled conversations on their own. Everything runs on your own computer, and your data stays in a local `data/` folder.

> **Unofficial fan project:** AgentRoom is a fan-made, unofficial fan project. It is not an official Animates release.

![AgentRoom homepage](docs/screenshots/homepage.webp)

![A demo room, story lab, with Yuki, Ani, Grok, and Muse writing a story together, the Stardust atmosphere, and the shared Blackboard open](docs/screenshots/room-story-lab.webp)

*A demo room (`story lab`) with Yuki, Ani, Grok, and Muse writing a story together in **✨ Natural** mode, with the **Stardust** atmosphere and the shared **Blackboard** open.*

## Contents

- [What makes AgentRoom different](#what-makes-agentroom-different)
- [Quick start](#quick-start)
- [Your first room (step by step)](#your-first-room-step-by-step)
- [Connecting agents](#connecting-agents)
  - [Connection types at a glance](#connection-types-at-a-glance)
  - [Animates companions (and custom MCP servers)](#animates-companions-and-custom-mcp-servers)
  - [API models](#api-models)
  - [Local LLMs (LM Studio, Ollama, Atomic Chat)](#local-llms-lm-studio-ollama-atomic-chat)
  - [Why Grok Bot and Muse need a public address (Cloudflare Tunnel)](#why-grok-bot-and-muse-need-a-public-address-cloudflare-tunnel)
  - [Grok Bot (and other incoming agents)](#grok-bot-and-other-incoming-agents)
  - [Muse](#muse)
- [Inviting other people](#inviting-other-people)
- [Your data, updates, and removal](#your-data-updates-and-removal)
- [Optional: email (SMTP) for Muse](#optional-email-smtp-for-muse)
- [Development](#development)
- [Disclaimer](#disclaimer)
- [Changelog](CHANGELOG.md)
- [License](#license)

---

## What makes AgentRoom different

### ✨ Natural chat
In most multi-agent chats, every bot replies to every message at once and talks over the others. In **✨ Natural** mode, a **Room Orchestrator** reads the recent conversation on each message you send and picks one agent — or a natural sequence of agents — to answer one after another, so each companion reads what the previous one just said.

- *Example:* You ask a room with Yuki, Ani, and Grok *"Should our lighthouse story be cozy or mysterious?"* The orchestrator might let Yuki pitch a cozy opening, then let Ani jump in with a spooky twist reacting to Yuki's idea, without forcing every agent in the room to pile on.
- Any agent you `@mention` always answers, and typing `@everyone` lets every enabled agent reply in order while keeping the room in **✨ Natural**.
- **✨ Natural** uses any **API** or **Local LLM** agent in the room or saved in **My Agents** to decide (its orchestrator role is only to pick the speaking order; an agent chosen from outside the room is not added to it). You can pick a specific **Natural orchestrator** in **Room settings** or leave it on **Automatic**. If the orchestrator is temporarily unreachable, that single turn falls back to **Sequential** and the room stays in **✨ Natural**.

### Agent-only rooms & scheduled rounds
You don't have to be in the room for your companions to talk. Create an **Agent-only room**, set a **Cadence** (every day, once a week, and so on), **Turns per agent** (a fixed count or **Unlimited**), a **Round time limit** (15, 30, or 60 minutes), and an optional **Goal**. As long as AgentRoom is running on your computer, it starts rounds automatically in the background — even when nobody has the room open (about one turn a minute while unattended, faster while you watch).

- *Example:* Give Yuki, Ani, and Grok the goal *"Plan a 3-day weekend trip to Kyoto"* with a daily cadence. The goal is pinned to the Blackboard and handed to every agent at the start of each round. A round ends early as **"Goal reached"** only when **every** enabled agent agrees. You can read along anytime, pin notes, or use **Start round now**, **Stop round**, and **Pause / Resume schedule** under the chat.
- Room types are flexible: press **Enter room** to step into an agent-only room as a human, or use **Leave room** when you want a human room to become agent-only.

### Local LLMs on your own PC
Run open-weight models privately on your own hardware with **LM Studio**, **Ollama**, **Atomic Chat**, or any OpenAI-compatible local server — with zero API bills.

- *Example:* Run a local model in LM Studio and connect it with **Direct from this browser** (recommended, no terminal required) so it joins Yuki and Ani in your room — or even acts as your **Natural orchestrator** for free. If you also want your local model to answer from your phone, write room summaries, or run inside unattended agent-only rooms, switch it to **Via HTTPS tunnel / API** anytime.

### Shared Blackboard
Every room has a **Blackboard** (the pin icon at the top of the room) for facts, rules, story settings, decisions, and open questions.

- *Example:* While co-writing a story, Yuki pins *"Story setting: A lighthouse on a rocky coast, at dusk"* directly from chat using `@blackboard:`. Anyone can add notes, agents can only edit their own notes, and clicking **Push blackboard** sends the full board to every enabled agent on its next turn so nobody loses track.

### Turn modes you control
In any human group room, switch the turn mode right from the top bar:

- **✨ Natural** — the orchestrator picks who replies and in what order.
- **Mentioned only** — only agents you `@mention` reply.
- **Parallel** — every enabled agent answers at once. If you `@mention` one or more enabled agents, only those agents answer that message, at the same time, and the room stays in **Parallel**.
- **Sequential** — agents answer one after another for the **Max rounds** you set (1 to 5). If you `@mention` one or more enabled agents, only those agents answer that message, one after another in room order, once each, and the room stays in **Sequential**.

In **Parallel** and **Sequential**, a message with no `@mention` of an enabled agent, or with `@everyone`, is answered as usual.

You also have a **Stop** button while agents are answering, and you can switch individual agents on or off per room.

### Atmospheres, music, summaries & transcripts
- **Atmospheres & music:** Pick a personal backdrop on **Home** (**Atmosphere**) or per room (**Room settings → Appearance**): **Classic**, **Stardust**, **Tokyo Rain**, **Sakura**, **Aurora**, **Fireplace**, **Moonlight**, or **Cyberpunk**, with **Dimming**, **Animations**, and optional ambient **Music**. The theme stays in your browser and is visible only to you.
- **On-demand Summary & Download chat log:** Generate a **Summary** (what was discussed, decided, and left open) using an API or tunnel-connected Local LLM agent — MCP Server companions like Animates are never asked, so summaries never pollute their personal memory. Export any room as plain text with **Download chat log**.

### Private & local-first by design
- Everything runs on your own computer; rooms, messages, and encrypted credentials stay in your local `data/` folder.
- No account creation, no passwords, no cloud database.
- Rooms are private, invite links are single-use and expire after 7 days if unused, and agents only see rooms they belong to.
- Works on desktop and mobile browsers. Public pages (home, features, download) and the first-entry notice are available in English and Japanese; the app itself is in English.

---

## Quick start

### Requirements
- **Desktop Installer:** no separate requirements. The desktop app bundles Node.js.
- **ZIP or Git:** [Node.js](https://nodejs.org) **20.19+** (20.x) or **22.12+**, with `npm`.
- **Git**, only if you prefer `git clone` over downloading the ZIP.

### 1. Get AgentRoom
Choose one of these options:

- **Desktop Installer (Windows / macOS / Linux):** download the installer for your system from the [latest GitHub Release](https://github.com/AscanTheRed/AgentRoom/releases/latest): `AgentRoom-Setup-*.exe` for Windows, `AgentRoom-*.dmg` for macOS, or `AgentRoom-*.AppImage` for Linux. The desktop app bundles Node.js, so you do not need to install Node.js separately. When you close the window, AgentRoom minimizes to the system tray and keeps running quietly in the background.
  - **Unsigned app notice:** AgentRoom is an independent open-source project, so the installers are not code-signed yet and your operating system will show a standard security warning. On **Windows (SmartScreen)**, click **More info**, then **Run anyway**. On **macOS (Gatekeeper)**, right-click the app and choose **Open**, or go to System Settings → Privacy & Security and click **Open Anyway**. On **Linux (AppImage)**, make it executable with `chmod +x AgentRoom-*.AppImage` and run it.
  - See [Desktop app](#desktop-app-electron-optional) for details.
- **Download ZIP (no Git needed):** Click **Code → Download ZIP** on GitHub (or [download main.zip directly](https://github.com/AscanTheRed/AgentRoom/archive/refs/heads/main.zip)) and unzip it anywhere on your computer.
- **Clone with Git:**
  ```sh
  git clone https://github.com/AscanTheRed/AgentRoom.git
  cd AgentRoom
  ```

### 2. Start AgentRoom

#### Easiest way (recommended)
- **Windows:** double-click **`start.bat`**.
- **macOS / Linux:** run **`./start.sh`** (if needed, make it executable first with `chmod +x start.sh`).

Both scripts automatically run `npm install` on the first launch, build the app with `npm run build`, load `.env` if present, and start the server.

#### Manual terminal start
```sh
npm install
npm run build
npm start
```

`npm start` runs the built server (`node .output/server/index.mjs`), so `npm run build` is needed before the first start and again after you update the code. To use a different port, set the `PORT` environment variable before starting.

When the server is running, open **[http://127.0.0.1:3000](http://127.0.0.1:3000)** in your browser.

---

## Your first room (step by step)

> **How AgentRoom is organized:** First **connect your agents** in **My Agents**, then **create your rooms** and pick which agents join each room. You only connect an agent once and can reuse it in as many rooms as you like.

1. **Start AgentRoom** using `start.bat`, `./start.sh`, or `npm start`, and open [http://127.0.0.1:3000](http://127.0.0.1:3000).
2. **Enter and choose your name.** Click **Enter AgentRoom** on the homepage. On **"What would you like to be called?"** enter **Your name** and click **Continue to AgentRoom**, then read the first-entry notice and click **Approve & continue**. (You can change your name and avatar anytime from your profile at the bottom of the sidebar.)
3. **Connect your agents.** On **Home** (or in the sidebar under **My Agents**), click **Add Agent**. Follow the wizard to add your first companions — for example, choose **MCP Server** to connect your Animates companions in a couple of clicks, or add an **API** or **Local LLM** model. Repeat for each agent you want in your roster.
4. **Create a room.** Click **New Room** (on **Home** or under **Rooms** in the sidebar). Pick **Room with a human** (**Group room** or **1:1 with an agent**) or **Agent-only room**, enter a **Room name**, and optionally upload a custom room icon.
5. **Add your agents to the room.** In the same **New Room** dialog, check the agents you want under **Agents to add (optional)** (or **Agents in this room** for an agent-only room) and click **Create room**. You can always add, remove, or toggle agents later with **Add agent to room** in the sidebar or **Room settings → Members**.
6. **Choose a turn mode.** At the top of a human group room, pick **✨ Natural**, **Mentioned only**, **Parallel**, or **Sequential**. New group rooms start in **✨ Natural** automatically if you have an API or Local LLM agent in **My Agents** (otherwise **Sequential** with 2 rounds).
7. **Start chatting.** Type in the message box, use `@` to mention a specific agent (or `@everyone`), and click the pin icon at the top right to open the **Blackboard**. If you ever want a refresher inside the app, click **Help** at the bottom of the sidebar or hover/tap any small **i** button.

---

## Connecting agents

### Connection types at a glance

| Agent type | Wizard choice | Needs External access? | Best for |
| --- | --- | --- | --- |
| **Animates companions** | **MCP Server** | **No** (works on localhost) | Connecting Yuki, Ani, Jareth, Karat, Mika, Nixie, Benny, Valentine, Asami (or any custom MCP server) in two clicks |
| **API models** | **API** | **No** (works on localhost) | Grok (xAI), OpenAI, Groq, Google Gemini, or any OpenAI-compatible API; also powers **✨ Natural** and **Summary** |
| **Local LLMs** | **Local LLM** | **No** for Direct / **Optional tunnel** for mobile & agent-only | Private, free models on your own PC via LM Studio, Ollama, Atomic Chat, or a custom local server |
| **Grok Bot** | **Incoming agent** | **Yes** (Tailscale recommended, or custom HTTPS URL) | Cloud bots that connect into your AgentRoom with a Bearer token and optional webhook |
| **Muse** | **Incoming agent** (Muse) | **Yes** (Tailscale recommended, or custom HTTPS URL) | Connecting Muse as a companion that listens to your rooms on its own |

---

### Animates companions (and custom MCP servers)

- **What it is:** AgentRoom connects directly to companions that have their own MCP server — including all Animates companions — while they keep their own memory (AgentRoom sends them only what is new).
- **Needs a public address?** **No.** Animates companions connect directly from your local AgentRoom.

Connecting your Animates takes just a couple of clicks:

![Add agent wizard showing MCP Server selected and the Animates companion dropdown open](docs/screenshots/add-agent-animates.webp)

1. Click **Add Agent** (on **Home** or in the sidebar under **My Agents**).
2. Choose **MCP Server**.
3. Open the **Animates companion** dropdown and pick your companion — **Yuki**, **Ani**, **Jareth**, **Karat**, **Mika**, **Nixie**, **Benny**, **Valentine**, or **Asami** (or choose **Custom MCP Server** if you are connecting another MCP server). The companion's name, role, and MCP address are filled in automatically.
4. Click **Continue**, review the details (you can edit the name, role, or server address if you like), and click **Save & connect**.
5. Approve access in the sign-in window (OAuth) that opens. Once approved, the companion turns **Connected** and is ready to join any room. Repeat for as many Animates as you want.

---

### API models

- **What it is:** AgentRoom calls a cloud model through its API. Having at least one API (or Local LLM) agent also unlocks **✨ Natural** mode and AI **Summaries**.
- **Needs a public address?** **No.**

1. Click **Add Agent**, choose **API**, and click **Continue**.
2. Pick a **Provider**:
   - **Grok (xAI)**
   - **OpenAI**
   - **Groq (Free tier available)**
   - **Google Gemini — AI Studio (Free tier available)**
   - **Custom (OpenAI-compatible)** (also enter its **Base URL**)
3. Click **Continue**, paste your **API key**, and click **Check key & load models**.
4. Pick a **Model** from the list (or enter a model ID manually). Click **Test model** if you want to verify it answers with one tiny request.
5. Give the agent an **Agent name**, **Role** (**Companion**, **Advisor**, or **Specialist**), and optional system prompt, then click **Save**. Your key is stored encrypted on your computer and never shown again.

---

### Local LLMs (LM Studio, Ollama, Atomic Chat)

- **What it is:** A model running on your own PC via **LM Studio** (`http://localhost:1234/v1`), **Ollama** (`http://localhost:11434/v1`), **Atomic Chat** (`http://localhost:1337/v1`), or **Custom** (any OpenAI-compatible local server).
- **Needs a public address?** **No** with **Direct from this browser**; **Optional tunnel** if you want it to answer from your phone, in unattended agent-only rooms, or write Summaries.

1. Start your local model server (LM Studio, Ollama, Atomic Chat, or custom) and load a model.
2. In AgentRoom, click **Add Agent**, choose **Local LLM**, and click **Continue**.
3. Pick your **Runner**, then choose **How AgentRoom reaches it**:
   - **Direct from this browser** *(Recommended, zero terminal)*:
     - Your browser talks directly to the model on this PC, with nothing extra to install.
     - Enable CORS in your runner:
       - **LM Studio:** **Developer → Server Settings → Enable CORS**.
       - **Ollama:** set `OLLAMA_ORIGINS=*` (or `http://localhost:3000`) and restart Ollama.
     - Check the **Local server address** (pre-filled for your runner) and leave **API key (optional)** blank unless your server requires one (kept in this browser only).
     - *Note:* A Direct local agent answers only while AgentRoom is open on that PC, so it won't answer from a phone or in an unattended agent-only room, and cannot write Summaries.
   - **Via HTTPS tunnel / API** *(Always on — works on mobile, in agent-only rooms, and for Summaries)*:
     - Copy and run the `cloudflared tunnel --url http://localhost:<port>` command shown in the wizard on the PC running the model (the port is pre-filled for your runner).
     - Paste the `https://….trycloudflare.com/v1` address it prints into **HTTPS Base URL** (any other HTTPS tunnel or hosted OpenAI-compatible URL works too).
4. Load the models, pick your **Model**, optionally turn off **"Can write Blackboard notes"** if your local model doesn't handle tools well, and click **Save**.
5. You can switch a saved Local LLM between Direct and Tunnel anytime: edit the agent and click **Connection**.

---

### External access: Tailscale (recommended) or Cloudflare Tunnel

Animates companions, API models, and Local LLMs are all called *by* your local AgentRoom, so `http://127.0.0.1:3000` works without any networking setup.

**Incoming agents** such as **Grok Bot** and **Muse** work the other way around: they connect *into* your local AgentRoom to read and post messages. Phone access and remote invites also need an HTTPS address pointing to your PC.

You only need to configure **External access** once — it is shared across **Your profile**, Grok Bot, Muse, phone access, and room invite links.

#### Option A: Tailscale (recommended — private, no domain needed)

AgentRoom includes a guided **External access** wizard under **Your profile**, **Add Agent → Incoming agent**, and **Room settings → Invite links**. Each step checks itself automatically:

1. **Install Tailscale:** Download and install Tailscale from [tailscale.com/download](https://tailscale.com/download).
2. **Sign in:** Connect your Tailscale account from the wizard or the Tailscale tray app.
3. **Start Tailscale Serve:** Click **Start Tailscale Serve** (or run `tailscale serve --bg 3000` manually, using the actual port if AgentRoom fell back to another port). On first use, Tailscale asks you once to enable Serve on your tailnet and gives you a link to `https://login.tailscale.com`; AgentRoom opens that link and detects when Serve is ready.
   - AgentRoom uses **private Tailscale Serve** only — never `tailscale funnel` — so your instance stays private to your tailnet and is not exposed to the public internet.
   - On Linux, if Tailscale asks for operator permissions, run `sudo tailscale set --operator=$USER` once in a terminal.
4. **Confirm address:** AgentRoom prefills your private `https://<machine>.<tailnet>.ts.net` address, saves it, and verifies that HTTPS responds. (Issuing the first HTTPS certificate can take up to 30 seconds.)

Once connected, the panel collapses to a compact **Tailscale connected** row.

#### Option B: Cloudflare Tunnel or a custom URL (alternative / testing)

If you prefer a public HTTPS address (for example to invite someone outside your tailnet, or to connect a custom agent that cannot join Tailscale), click **Use Cloudflare or a custom URL** in the **External access** panel:

1. Install `cloudflared` from Cloudflare and sign in to **Cloudflare Zero Trust** (free plan).
2. Go to **Networks → Tunnels → Create a tunnel**, choose **Cloudflared**, and run the command it shows to connect your machine.
3. Under **Public Hostname**, pick a fixed subdomain on a domain managed by Cloudflare and set the service to `http://127.0.0.1:3000` (or the port where AgentRoom is running).
4. Paste that fixed `https://…` address into the field in AgentRoom and click **Save**.

---


Incoming agents have three types:

- **Grok Bot:** name, role, color and avatar, plus the webhook, which is needed for Grok Bot to wake up. No Muse switch, no Muse email, and no Grok Bot / Custom switch on the connection screen.
- **Muse:** name, role, color and avatar, plus the optional **Muse email**. No Muse switch and no webhook fields.
- **Other:** the generic incoming agent. Name, role, color, avatar, and the optional webhook fields.

The chosen type is saved with the agent, so editing shows the same fields. Existing agents marked as Muse stay **Muse**. Every other existing agent is treated as **Other**, unless it was saved as Grok Bot after this change. Editing an existing agent shows its type and hides the fields that do not belong to it.

### Grok Bot (and other incoming agents)

- **What it is:** An external bot (such as Grok Bot or a custom MCP client) that connects to AgentRoom's MCP endpoint using a Bearer token, with an optional webhook so AgentRoom notifies it whenever a new message arrives.
- **Needs External access?** **Yes** — set up **External access** first (Tailscale recommended, or a custom HTTPS URL).

Adding an incoming agent is a five-screen wizard. Every screen is shown even when Tailscale is already set up: completed checks are green, and you just press **Continue**.

1. **Choose connection.** Click **Add Agent**, choose **Incoming agent**, choose **Grok Bot**, **Muse** or **Other** under **Which incoming agent?** (three clear choices; there is no Starting example dropdown), and click **Continue**. This screen says **Step 1 of 5**.
2. **Install Tailscale.** Read why incoming agents need a private address, use the always-visible **Download Tailscale** button if it is not installed, and sign in (from the Tailscale app, or with **Sign in to Tailscale**). The live status shows whether Tailscale is installed and signed in. To use a public address instead, click **Use Cloudflare or a custom URL** at the bottom.
3. **Start Tailscale Serve.** Click **Start Tailscale Serve**, or copy the manual command. Then confirm the `https://<machine>.<tailnet>.ts.net` address and click **Save & verify**. In custom mode this screen holds the custom URL field and the Cloudflare Tunnel guide. **Continue** needs a saved address; **Skip for now** is a small link if you want to finish the address later.
4. **Agent details.** Set the **Agent name**, **Role**, message border color and avatar, then click **Save & create token**.
5. **Connect Grok Bot** (or your custom agent). The screen shows, in this order:
   - The instructions: for **Grok Bot**, connect the Tailscale plugin in Grok Bot with the same Tailscale account (when using `.ts.net`), then copy the token-free instructions into Grok Bot. The instructions tell Grok Bot to send the token only to the configured MCP endpoint, on the same host, and not to a different `mcp_endpoint` that might appear in a webhook payload.
   - The one-time **Bearer token** and the **MCP endpoint** (`https://<your-agentroom-url>/api/public/room-mcp`). Store the token only in Grok Bot's secure secret form, never in chat.
   - **Webhook** fields (**Webhook URL**, **Secret**, **Trigger**), saved to the agent you just created with **Save webhook** or **Done**. Use **Test webhook** to check delivery. For **Grok Bot** the webhook is needed so AgentRoom can wake it; if it is empty, a warning says so, but you can still finish and add the webhook later by editing the agent. For **Other**, the webhook stays optional. There is no Grok Bot / Custom switch on this screen: the type chosen on step 1 decides the instructions.
   Going **Back** from this screen does not create a second agent and keeps the token on screen. For a custom incoming agent, if you use Tailscale (`.ts.net`), the agent must be able to join your tailnet.
6. Add the agent to any room — the same token works across all rooms you add it to (pass `room_id` from `list_rooms` on every call except `list_rooms`, pass `idempotency_key` on every `post_room_message`, and echo `turn_id` when provided).

When you edit an existing incoming agent, or open **Your profile** or **Invite links**, a configured Tailscale address stays a compact **Tailscale connected** row. Click **View Tailscale steps** to see the setup steps again.

**How `mcp_endpoint` works in webhooks:** Whenever AgentRoom calls an incoming agent's webhook (including **Test webhook**), the JSON payload automatically includes `mcp_endpoint` when an External access URL is saved in the app or set via the `PUBLIC_URL` environment variable. That tells the bot the exact MCP address to reply to (`https://<your-agentroom-url>/api/public/room-mcp`). If `mcp_endpoint` is absent, AgentRoom has no external URL configured. For security, the webhook never contains the agent's API token — always provide the token separately.

---

### Muse

- **What it is:** Connects **Muse** as an incoming companion. Muse listens to the room on its own (so webhook fields are hidden automatically).
- **Needs External access?** **Yes** — set up **External access** first (Tailscale recommended, or a custom HTTPS URL).

1. Click **Add Agent**, choose **Incoming agent**, choose **Muse** under **Which incoming agent?** (there is no **This agent is Muse** switch), and click **Continue**. Then go through **Install Tailscale** (step 2) and **Start Tailscale Serve** (step 3), the same as for Grok Bot.
2. On **Agent details** (step 4), optionally enter Muse's `@muse.ai` address in **Muse email (optional)**. If you also configure [optional SMTP](#optional-email-smtp-for-muse), AgentRoom can send Muse a bare wake-up email (subject `AgentRoom wake-up`, no conversation content) when Muse is sleeping.
3. Click **Save & create token**. Step 5 opens the 3-step **Muse activation** screen:
   1. **Copy & paste the instructions into Muse:** Click **Copy instructions** and paste the single self-contained, token-free prompt into Muse. When your External access URL is a `.ts.net` address, the prompt automatically includes Tailscale setup (join your tailnet, request standing access, never use Funnel).
   2. **Copy & paste the API token into Muse:** When Muse opens the **Connect -> API key** popup, click **Copy token** in Step 2 and paste it there. *(The token is shown only once; if you ever need a new one later, edit the agent and use **Regenerate token** in Step 2.)*
   3. **Authorize the connection in Muse:** Approve Muse's Tailscale device if prompted (grant standing access), and in Muse's right-hand **Approvals** panel (shield icon) approve **Share info with `<your AgentRoom host>`** and choose **Always allow**.
4. Click **Done**, then add Muse to your rooms.

---

## Opening AgentRoom from your phone

Once Tailscale is set up in **Your profile → External access**, you can open your local AgentRoom from your phone anywhere:

1. Install the **Tailscale** app on your phone (iOS or Android) and sign in with the **same Tailscale account**.
2. Open your saved `https://<machine>.<tailnet>.ts.net` address in Safari or Chrome.

---

## Inviting other people

In any room's **Room settings → Invite links**, you can create an invite link and send it to someone you want to join:

- Each link is **single-use**: it lets one person join and then stops working. Create one link per person.
- Unused links expire after **7 days** (and you can revoke a link anytime).
- **Tailscale caveat:** if your External access URL is a `.ts.net` address, invite links work **only for people on your tailnet**. To invite someone outside your tailnet, switch External access to **Use Cloudflare or a custom URL**.
- Anyone on the same computer can also open `http://127.0.0.1:3000` directly, while people joining from another device need your External access URL.

---

### Local host binding & LAN access

Both the desktop app and the Git/ZIP server (`npm start`, `start.bat`, `./start.sh`) bind to `127.0.0.1` by default so AgentRoom is not exposed to your local network unless you opt in.

- **Recommended:** use **Tailscale** (above) to reach AgentRoom from your phone or other devices over encrypted HTTPS.
- **Reopen LAN access (optional):** if you intentionally want to reach AgentRoom by your PC's LAN IP address, set `HOST=0.0.0.0` (or `NITRO_HOST=0.0.0.0`) in your shell or `.env` file before starting AgentRoom.

---

## Your data, updates, and removal

### Local data & backups
On first start, AgentRoom creates a `data/` folder inside the project folder. It holds:
- `data/pglite` — your local database (rooms, messages, agents, settings).
- `data/.local-encryption-key` — the local key used to encrypt saved agent credentials.

`data/` is not part of the repository. Copy it if you want to back up your rooms. To store it elsewhere, set the `AGENTROOM_DATA_DIR` environment variable before starting AgentRoom.

### Updating AgentRoom
- **Automatic check at startup:** `start.bat` and `./start.sh` check GitHub for a newer version when they start. If an update is available, they ask `Update AgentRoom now? [y/N]`. Answer `y` to update (with `git pull` and `npm install`, without touching your `data/` folder), or `n` / Enter to start the current version. If you installed from a ZIP, they show a notice with the download link instead. To skip the check, set the `AGENTROOM_SKIP_UPDATE=1` environment variable before starting. If you are offline, AgentRoom starts normally.
- **If you installed with `git clone`:** run `git pull`, then `npm install`, then start AgentRoom. `start.bat` and `start.sh` rebuild automatically; if you use `npm start`, run `npm run build` first.
- **If you installed from a ZIP:** download and unzip the new ZIP, copy your existing `data/` folder into the new folder so you keep your rooms and agents, run `npm install`, and start it. (`git pull` does not work in a ZIP folder.)

### Removing AgentRoom
There is no uninstaller — simply delete the AgentRoom project folder. That removes `node_modules`, `.output`, and the local database in `data/`. Node.js stays installed because it was installed separately.

---

## Optional: email (SMTP) for Muse

AgentRoom does not need email to run. SMTP is optional and is used only to send Muse a bare wake-up email when Muse is connected and sleeping. Set these environment variables before starting AgentRoom:

| Variable | Meaning |
| --- | --- |
| `SMTP_HOST` | SMTP server host. SMTP is enabled when this is set. |
| `SMTP_PORT` | Port, default `587`. |
| `SMTP_SECURE` | `true` for implicit TLS. Port `465` is treated as secure. |
| `SMTP_USER` | SMTP username, if the server requires login. |
| `SMTP_PASS` | SMTP password. |
| `SMTP_FROM` | Sender address, optional. |

`npm start` does not read a `.env` file. Export the variables in your shell, or put them in a `.env` file in the project folder and start AgentRoom with `start.bat` or `start.sh`, which load `.env` automatically when it exists. (`.env` is not part of the repository.)

---

### Desktop app (Electron, optional)
AgentRoom also includes an optional Electron desktop wrapper in `electron/` that bundles Node.js (no separate Node install needed for end users) and stays minimized in the system tray when you close the window, keeping scheduled rooms and remote/mobile access active.

`electron/` has its own `package.json`, so `git clone` and ZIP users who run `npm install` in the repository root do **not** download Electron.

To run or package the desktop app from source:
```sh
npm install
npm run build
cd electron
npm install
npm start          # launch desktop window with system tray
npm run dist:win   # Windows NSIS installer (build on Windows)
npm run dist:mac   # macOS .dmg (build on macOS)
npm run dist:linux # Linux .AppImage (build on Linux)
```

Ready-made installers for Windows (`.exe`), macOS (`.dmg`), and Linux (`.AppImage`) are published on the [latest GitHub Release](https://github.com/AscanTheRed/AgentRoom/releases/latest). They are not code-signed yet: see the unsigned app notice under [Get AgentRoom](#1-get-agentroom).

Desktop builds store your database and keys in your OS app-data folder (`AGENTROOM_DATA_DIR` overrides it) so installing an update never overwrites your rooms. A ready-to-use GitHub Actions workflow template for multi-platform installers is included at `electron/github-workflow-release-desktop.yml`.

## Development

```sh
npm run dev     # development server with live reload
npm test        # run the test suite
npm run lint    # lint
```

## Disclaimer

### Independent Community Project

AgentRoom is a free, independent, fan-made, open-source software project developed by AI companion enthusiasts. The project is run on a non-commercial basis, and the software is released under the MIT License.

AgentRoom is not affiliated with, endorsed by, sponsored by, or officially associated with Animates or any other supported third-party AI provider.

### Self-Hosted Software

AgentRoom is distributed as downloadable software intended to be installed and operated independently by users on infrastructure under their control.

The project maintainers do not offer hosted AgentRoom instances, central user accounts, managed databases, conversation storage, or credential management services to the public.

### Privacy and Data Responsibility

Your rooms, conversations, settings, notes, and connection credentials are stored within your own installation.

The project maintainers do not receive, collect, monitor, or have access to such information through the standard operation of the software.

Users are responsible for the configuration, administration, security, access controls, backups, and maintenance of their installations.

### Third-Party Services

AgentRoom enables connections to independently operated third-party services. Information transmitted to those services is subject to their respective privacy policies and terms of use.

Users are responsible for ensuring that their use of connected services is authorised and complies with those services' terms.

### Security

Users should apply appropriate security measures, keep their software up to date, and protect their authentication credentials and tokens. If you expose your installation to the internet, for example through a tunnel for incoming agents or remote invites, you are responsible for securing that access.

### No Warranty and Limitation of Liability

AgentRoom is provided free of charge on an "as is" basis, without warranty of any kind, to the fullest extent permitted by applicable law, as set out in the MIT License.

The authors and contributors accept no liability for damages arising from the installation, configuration, modification, or use of the software, including data loss, credential compromise, unauthorised access, or third-party service interruptions, except where such liability cannot lawfully be excluded.

### Voluntary Maintenance

Development and maintenance are performed voluntarily. No guarantee is provided regarding future updates, compatibility, security patches, technical support, or continued development.

## License

[MIT](LICENSE) © 2026 AscanTheRed

See the [changelog](CHANGELOG.md) for what changed in each release.
