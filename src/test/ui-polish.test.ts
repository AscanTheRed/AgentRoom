import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sidebar = readFileSync("src/components/agentroom/Sidebar.tsx", "utf8");
const agentDialog = readFileSync("src/components/agentroom/AgentDialog.tsx", "utf8");
const deleteAgentDialog = readFileSync("src/components/agentroom/DeleteAgentDialog.tsx", "utf8");

describe("Sidebar Home and sign-out polish", () => {
  it("gives the Home house icon the same lime accent as the Rooms heading", () => {
    expect(sidebar).toContain('<Home className="size-4 shrink-0 text-primary" />');
    expect(sidebar).toMatch(/<span className="[^"]*text-primary">Rooms<\/span>/);
    expect(sidebar).not.toContain("text-yellow-400");
  });

  it("links the sidebar logo and wordmark to Home with drawer closing and keyboard focus", () => {
    const header = sidebar.slice(sidebar.indexOf('<div className="flex h-14'), sidebar.indexOf('<div className="min-h-0'));
    expect(header).toContain('<Link');
    expect(header).toContain('to="/app"');
    expect(header).toContain('title="Home: your rooms and agents at a glance"');
    expect(header).toContain('aria-label="Home: your rooms and agents at a glance"');
    expect(header).toContain('{...(onNavigate ? { onClick: onNavigate } : {})}');
    expect(header).toContain("cursor-pointer");
    expect(header).toContain("hover:bg-sidebar-accent");
    expect(header).toContain("focus-visible:ring-2");
    expect(header).toContain("<Logo />");
  });

  it("keeps Sign out beside the profile name and omits the fake email", () => {
    expect(sidebar).toContain('aria-label="Sign out"');
    expect(sidebar).toContain("<LogOut");
    expect(sidebar).toContain('navigate({ to: "/", replace: true })');
    expect(sidebar).not.toContain("profile.email");
    expect(sidebar).not.toContain('navigate({ to: "/auth"');
  });
});

describe("Agent deletion confirmation", () => {
  it("opens the same shared confirmation from the editor instead of deleting from the first Delete click", () => {
    expect(agentDialog).toContain("<DeleteAgentDialog");
    expect(agentDialog).toContain('onDeleted={() => onOpenChange(false)}');
    expect(deleteAgentDialog).toMatch(/<AlertDialogTrigger asChild>\{trigger\}<\/AlertDialogTrigger>/);
    expect(deleteAgentDialog).not.toContain("onClick={() => removal.mutate()}");
    expect(deleteAgentDialog).toContain(
      "Are you sure you want to delete this agent? If you delete it, you will have to reconfigure it from scratch.",
    );
    expect(deleteAgentDialog).toContain("<AlertDialogCancel");
  });

  it("deletes only from the destructive confirmation action", () => {
    expect(deleteAgentDialog).toMatch(
      /<AlertDialogAction\s+className="bg-destructive text-destructive-foreground hover:bg-destructive\/90"[\s\S]*?event\.preventDefault\(\);\s*removal\.mutate\(\);/,
    );
    expect(deleteAgentDialog).toContain('queryClient.invalidateQueries({ queryKey: ["agents"] })');
    expect(deleteAgentDialog).toContain('toast.success("Agent removed")');
  });
});

describe("Room header, Room settings and Max rounds", () => {
  const roomPage = readFileSync("src/routes/_authenticated/app.$roomId.tsx", "utf8");
  const roomSettings = readFileSync("src/components/agentroom/RoomSettingsDialog.tsx", "utf8");
  const help = readFileSync("src/routes/_authenticated/app.help.tsx", "utf8");

  it("documents all four agent types and both Local LLM connection roads", () => {
    expect(help).toContain('<Topic id="agents" title="The four agent types">');
    expect(help).toContain('["agents", "Agent types"]');
    for (const text of [
      "<strong>Local LLM</strong>: run a model on your own PC",
      "<code>http://localhost:1234/v1</code>",
      "<code>http://localhost:11434/v1</code>",
      "<code>http://localhost:1337/v1</code>",
      "<strong>Direct from this browser</strong>",
      "<strong>Via HTTPS tunnel / API</strong>",
      "<code>cloudflared tunnel --url http://localhost:&lt;port&gt;</code>",
      "An optional API key is kept in this browser only and is never sent to AgentRoom.",
      "a Direct Local LLM cannot write summaries.",
      "<strong>A Local LLM agent shows “Local PC offline or unreachable”</strong>",
    ]) expect(help).toContain(text);
    expect(help).not.toContain("The three agent types");
  });

  it("explains Natural orchestrator selection and the Sequential fallback", () => {
    expect(help).toContain("It asks an <strong>API or Local LLM agent</strong>");
    expect(help).toContain("AgentRoom uses only that agent and never switches silently to another API service");
    expect(help).toContain("that single turn falls back to <strong>Sequential</strong>");
    expect(help).toContain("a short notice that only people see appears in the chat. The room stays in ✨ Natural for the next message.");
    for (const gone of ["A chosen orchestrator is tried first", "exactly one agent", "never falls back to Sequential", "\u2014"]) expect(help).not.toContain(gone);
    const select = readFileSync("src/components/agentroom/AutoOrchestratorSelect.tsx", "utf8");
    expect(select).toContain("A chosen agent is the only one used, never another API service.");
    const settings = readFileSync("src/components/agentroom/RoomSettingsDialog.tsx", "utf8");
    expect(settings).toContain("that single turn falls back to Sequential with a short notice, and the room stays in ✨ Natural.");
    expect(help).toContain("New group rooms start in ✨ Natural when you have an API or Local LLM agent in My Agents");
  });

  it("places Atmospheres & music between Summary and Changing room type and explains saved music", () => {
    const nav = help.slice(help.indexOf("const TOPICS"), help.indexOf("function Topic"));
    expect(nav).toContain('["atmospheres", "Atmospheres & music"]');
    expect(nav.indexOf('["summary",')).toBeLessThan(nav.indexOf('["atmospheres",'));
    expect(nav.indexOf('["atmospheres",')).toBeLessThan(nav.indexOf('["room-type",'));
    const topic = '<Topic id="atmospheres" title="Atmospheres & music">';
    expect(help).toContain(topic);
    expect(help.indexOf('<Topic id="summary"')).toBeLessThan(help.indexOf(topic));
    expect(help.indexOf(topic)).toBeLessThan(help.indexOf('<Topic id="room-type"'));
    expect(help).toContain("The choice is saved in this browser only and is visible only to you.");
    expect(help).toContain("at your first click, tap or key press anywhere in the app if the browser blocks autoplay.");
    expect(help).toContain("If it was off, it stays off.");
  });

  it("keeps the Auto orchestrator out of the room header and puts it in Room settings, for Auto rooms only", () => {
    expect(roomPage).not.toContain("AutoOrchestratorSelect");
    expect(roomPage).not.toContain("orchestratorSelect(");
    expect(roomPage).not.toContain("autoOrchestratorAgentId");
    expect(roomSettings).toContain('{room.room_type !== "agent_only" && room.turn_mode === "auto" && <AutoModeSettings room={room} owner={owner} />}');
    expect(roomSettings).toContain("The API or Local LLM agent that silently picks who answers in ✨ Natural mode.");
    // Above the Members / Invite links / Incoming agent tabs, and the owner's agents load only for the owner.
    expect(roomSettings.indexOf("<AutoModeSettings room")).toBeLessThan(roomSettings.indexOf('<Tabs defaultValue="members">'));
    expect(roomSettings).toContain("useQuery({ ...agentsQuery(), enabled: owner })");
    expect(roomSettings).toContain("save({ data: { roomId: room.id, autoOrchestratorAgentId: agentId } })");
    expect(roomSettings).toContain("disabledHint={OWNER_ONLY_HINT}");
  });

  it("calls the Sequential limit Max rounds everywhere people read it", () => {
    expect(roomPage).toContain('Max {n} {n === 1 ? "round" : "rounds"}');
    expect(roomPage).toContain('aria-label="Max rounds"');
    expect(roomPage).toContain("MAX_ROUNDS_HINT");
    expect(readFileSync("src/lib/turns.ts", "utf8")).toContain('MAX_ROUNDS_HINT = "Complete rounds across all enabled agents in this room"');
    for (const text of [roomPage, help]) {
      expect(text).not.toMatch(/max auto-turns/i);
      expect(text).not.toMatch(/Max \{n\} \{n === 1 \? "turn"/);
    }
    expect(help).toContain("<strong>Max rounds</strong>");
  });

  it("keeps the desktop Max rounds selector hidden on phones", () => {
    expect(roomPage).toContain('aria-label="Max rounds" title={owner ? `Max rounds: ${MAX_ROUNDS_HINT}` : `Max rounds: ${MAX_ROUNDS_HINT}. ${OWNER_ONLY_HINT}`} className="hidden h-8 w-auto shrink-0 gap-1 text-xs sm:flex"');
  });

  it("keeps Sequential Max rounds on phones inside the Room tools sheet, not in a second header bar", () => {
    const tools = readFileSync("src/components/agentroom/mobile/MobileRoomToolsSheet.tsx", "utf8");
    expect(roomPage).not.toContain('data-testid="mobile-max-rounds"');
    expect(roomPage).not.toContain('aria-label="Max rounds (mobile)"');
    expect(tools).toContain('data-testid="mobile-max-rounds"');
    expect(tools).toContain('const sequential = !agentOnly && room.turn_mode === "sequential";');
    expect(roomPage).toContain("onMaxRounds={(maxAutoTurns) => settings.mutate({ maxAutoTurns })}");
  });

  it("shows Sequential Max rounds in Room settings only for Sequential group rooms and saves maxAutoTurns", () => {
    expect(roomSettings).toContain('{room.room_type !== "agent_only" && room.turn_mode === "sequential" && <SequentialRoundsSettings room={room} owner={owner} />}');
    expect(roomSettings.indexOf("<SequentialRoundsSettings room")).toBeLessThan(roomSettings.indexOf('<Tabs defaultValue="members">'));
    expect(roomSettings).toContain('data-testid="sequential-rounds-settings"');
    expect(roomSettings).toContain("Conversation · Sequential");
    expect(roomSettings).toContain("mutationFn: (maxAutoTurns: number) => save({ data: { roomId: room.id, maxAutoTurns } })");
    expect(roomSettings).toContain("disabled={!owner || change.isPending}");
    expect(roomSettings).toContain("onValueChange={(v) => change.mutate(Number(v))}");
    expect(roomSettings).toContain('queryClient.invalidateQueries({ queryKey: ["room", room.id] })');
    expect(roomSettings).toContain('queryClient.invalidateQueries({ queryKey: ["rooms"] })');
    expect(roomSettings).toContain('<p className="text-xs text-muted-foreground">{MAX_ROUNDS_HINT}</p>');
    expect(roomSettings).toContain("{!owner && <OwnerOnlyHint />}");
  });

  it("explains under the System prompt box that an orchestrator-only agent can leave it blank", () => {
    expect(agentDialog).toContain("Defines this agent's character, persona and instructions when it speaks in a room. You can leave it blank if you only use this agent as a room's Natural orchestrator: AgentRoom then");
    expect(agentDialog).toContain("uses its own built-in routing prompt.");
    expect(agentDialog).toContain("Standing instructions for this agent: who it is and how it should answer. Sent with every reply it writes.");
  });
});

describe("Room page polish", () => {
  const room = readFileSync("src/routes/_authenticated/app.$roomId.tsx", "utf8");
  const dialog = readFileSync("src/components/agentroom/NaturalUnavailableDialog.tsx", "utf8");

  it("starts the Blackboard side panel closed and closes it again when the room changes", () => {
    expect(room).toContain("const [boardOpen, setBoardOpen] = useState(false);");
    expect(room).not.toContain("useState(true)");
    expect(room).toContain("useEffect(() => setBoardOpen(false), [roomId]);");
    expect(room).toContain("const [boardSheet, setBoardSheet] = useState(false);");
  });

  it("explains a refused ✨ Natural switch in a centered dialog and keeps the toast for other errors", () => {
    expect(room).toContain("onError: (e) => (e.message === AUTO_NEEDS_API_AGENT ? setNaturalBlocked(true) : toast.error(e.message)),");
    expect(room).toContain('onSwitchToSequential={() => settings.mutate({ turnMode: "sequential" }, { onSuccess: () => setNaturalBlocked(false) })}');
    for (const text of [
      "✨ Natural needs an API or Local LLM agent",
      "✨ Natural lets your agents hold a natural group conversation, even when they are very different kinds of agents. It's one of AgentRoom's key features.",
      "To turn it on, you need at least one API or Local LLM agent, either in My Agents or in this room, to orchestrate the conversation.",
      "If you'd like a simple chat setup right away, we recommend starting with Sequential.",
      "Got it",
      "Switch to Sequential",
      "Open My Agents",
    ])
      expect(dialog).toContain(text);
  });

  it("✨ Natural v2: the room help explains the sequence, and Room settings keep only the Natural orchestrator", () => {
    const roomControls = readFileSync("src/components/agentroom/RoomPresence.tsx", "utf8");
    expect(roomControls).toContain("on each message you send, the Room Orchestrator reads the");
    expect(roomControls).toContain("picks one agent, or a natural sequence of agents, to reply one after another, keeping everyone involved over time");
    expect(roomControls).toContain("<strong>@everyone</strong> asks all enabled agents");
    expect(room).not.toMatch(/Spontaneous reactions|one voice at a time|stays silent/);
    const settings = readFileSync("src/components/agentroom/RoomSettingsDialog.tsx", "utf8");
    const block = settings.slice(settings.indexOf("function AutoModeSettings"), settings.indexOf("function SequentialRoundsSettings"));
    expect(block).toContain("Natural orchestrator");
    expect(block).toContain("<AutoOrchestratorSelect");
    expect(block).not.toMatch(/Spontaneous|reactions|<Select\b/);
    expect(settings).not.toContain("@/lib/auto-mode");
    // The Sequential Max rounds controls are untouched.
    expect(settings).toContain('room.turn_mode === "sequential" && <SequentialRoundsSettings room={room} owner={owner} />');
    expect(room).not.toContain('data-testid="mobile-max-rounds"');
    expect(readFileSync("src/components/agentroom/mobile/MobileRoomToolsSheet.tsx", "utf8")).toContain('data-testid="mobile-max-rounds"');
  });
});
