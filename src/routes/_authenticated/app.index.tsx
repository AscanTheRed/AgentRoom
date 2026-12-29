import { agentDisplayStatus } from "@/lib/grokbot-status";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, CircleHelp, Pencil, Plus, Sparkles } from "lucide-react";
import { AtmosphereDialog } from "@/components/agentroom/AtmosphereDialog";
import { ParticipantAvatar } from "@/components/agentroom/Avatar";
import { connectorLabel, RoleBadge, StatusBadge } from "@/components/agentroom/bits";
import { HelpTip } from "@/components/agentroom/HelpTip";
import { MobileAgentsTab } from "@/components/agentroom/mobile/MobileAgentsTab";
import { MobileRoomsTab } from "@/components/agentroom/mobile/MobileRoomsTab";
import { MobileYouTab } from "@/components/agentroom/mobile/MobileYouTab";
import { MusicToggle } from "@/components/agentroom/MusicToggle";
import { RoomAtmosphere } from "@/components/agentroom/RoomAtmosphere";
import { RoomIcon } from "@/components/agentroom/RoomIcon";
import { useShell } from "@/components/agentroom/shell-context";
import { Button } from "@/components/ui/button";
import { useAtmosphere } from "@/hooks/use-atmosphere";
import { useRoomMusic } from "@/hooks/use-room-music";
import { atmosphereLabel } from "@/lib/room-atmospheres";
import { cn } from "@/lib/utils";
import { agentsQuery, profileQuery, roomsQuery } from "@/lib/queries";

export const Route = createFileRoute("/_authenticated/app/")({
  head: () => ({
    meta: [
      { title: "Home · AgentRoom" },
      { name: "description", content: "Your rooms and connected agents at a glance." },
      { property: "og:title", content: "Home · AgentRoom" },
      { property: "og:description", content: "Your rooms and connected agents at a glance." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Home,
});

/** The last card of a grid: same size as its neighbours, dashed lime, opens the matching dialog. */
function AddCard({ title, text, onClick, illustrated }: { title: string; text: string; onClick: () => void; illustrated: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "grid h-full min-h-[4.5rem] w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-xl border border-dashed border-primary/50 p-4 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
        illustrated ? "bg-card/85 hover:bg-card" : "bg-primary/5 hover:bg-primary/10",
      )}
    >
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Plus className="size-5" />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-semibold text-primary">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{text}</span>
      </span>
    </button>
  );
}

const badge = "inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide";

function Home() {
  const shell = useShell();
  const mobileTab = shell.mobileTab ?? "rooms";
  const { data: profile } = useSuspenseQuery(profileQuery());
  const { data: rooms } = useSuspenseQuery(roomsQuery());
  const { data: agents } = useSuspenseQuery(agentsQuery());
  // Newest rooms first.
  const recent = [...rooms].reverse().slice(0, 8);
  // The personal Home backdrop: this browser only.
  const [atmosphereOpen, setAtmosphereOpen] = useState(false);
  const atmosphere = useAtmosphere(profile.id, null);
  const activeAtmosphere = atmosphere.active;
  const music = useRoomMusic(profile.id, null, activeAtmosphere.theme);
  const illustrated = activeAtmosphere.theme !== "classic";
  // Text that sits straight on the art gets a soft shadow and loses its grey.
  const onArt = illustrated ? "[text-shadow:0_1px_3px_rgb(0_0_0/0.85)]" : "";
  const quiet = illustrated ? "text-foreground/90" : "text-muted-foreground";

  return (
    <div className="relative isolate flex min-w-0 flex-1 flex-col overflow-hidden">
    <RoomAtmosphere theme={activeAtmosphere.theme} dim={activeAtmosphere.dim} motion={activeAtmosphere.motion} />
    {/* Phones (below 768px): one of the three bottom-navigation tabs. */}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto md:hidden">
      {mobileTab === "agents" ? (
        <MobileAgentsTab agents={agents} />
      ) : mobileTab === "you" ? (
        <MobileYouTab profile={profile} music={music} atmosphereTheme={atmosphereLabel(atmosphere.saved.theme)} onOpenAtmosphere={() => setAtmosphereOpen(true)} />
      ) : (
        <MobileRoomsTab rooms={rooms} />
      )}
    </div>
    {/* Tablet and desktop (768px and wider): the Home page as it always was. */}
    <div className="hidden min-h-0 min-w-0 flex-1 flex-col overflow-y-auto md:flex">
      <div className="mx-auto w-full max-w-4xl space-y-8 px-5 py-8">
        <div className={onArt}>
          <p className="font-mono text-xs uppercase tracking-widest text-primary">Home</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Welcome, {profile.displayName}</h1>
          <p className={cn("mt-2", quiet)}>Your rooms and agents at a glance.</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link to="/app/help">
                <CircleHelp className="size-4" /> Help
              </Link>
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setAtmosphereOpen(true)}>
              <Sparkles className="size-4" /> Atmosphere
            </Button>
            <MusicToggle music={music} variant="outline" />
            <HelpTip label="Quick links">
              <p>
                <strong>Help</strong>: a plain-English guide to everything in AgentRoom.
              </p>
            </HelpTip>
          </div>
        </div>

        <section aria-labelledby="home-rooms" className="space-y-3">
          <h2 id="home-rooms" className={cn("flex items-center gap-1.5 text-lg font-semibold", onArt)}>
            Recent Rooms
            <HelpTip label="Recent Rooms">
              <p>Your newest rooms. Open one to read or chat, or use the New Room card at the end.</p>
              <p>
                <strong>Human</strong>: you write and your agents answer. <strong>Agent-only</strong>: the agents talk among themselves on a schedule, even while you are away.
              </p>
            </HelpTip>
          </h2>
          {recent.length === 0 && <p className={cn("text-sm", quiet, onArt)}>No rooms yet. Create one to start talking with your agents.</p>}
          <ul className="grid gap-2 sm:grid-cols-2">
              {recent.map((room) => (
                <li key={room.id}>
                  <Link
                    to="/app/$roomId"
                    params={{ roomId: room.id }}
                    data-testid="home-room"
                    className="grid h-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-accent"
                  >
                    <RoomIcon room={room} className="size-10 rounded-xl" />
                    <div className="min-w-0">
                      <p className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium">{room.name}</span>
                        <span className={`${badge} ${room.room_type === "agent_only" ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
                          {room.room_type === "agent_only" ? "Agent-only" : "Human"}
                        </span>
                      </p>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {room.agentCount} {room.agentCount === 1 ? "agent" : "agents"}
                        {room.agentCount !== room.activeAgentCount ? ` · ${room.activeAgentCount} switched on` : ""}
                        {room.unread > 0 ? ` · ${room.unread} unread` : ""}
                      </p>
                    </div>
                    <ArrowRight className="size-4 text-muted-foreground" />
                  </Link>
                </li>
              ))}
              <li>
                <AddCard title="New Room" text="Start a room for people and agents" onClick={shell.openNewRoom} illustrated={illustrated} />
              </li>
            </ul>
        </section>

        <section aria-labelledby="home-agents" className="space-y-3">
          <h2 id="home-agents" className={cn("flex items-center gap-1.5 text-lg font-semibold", onArt)}>
            My Agents
            <HelpTip label="My Agents">
              <p>The agents you have saved. Add one once, then use it in any number of rooms.</p>
              <p>
                <strong>API</strong>: AgentRoom calls a model such as Grok. <strong>MCP Server</strong>: AgentRoom calls an agent with its own server, such as Animates companions.{" "}
                <strong>Incoming agent</strong>: the agent connects to AgentRoom itself with a token.{" "}
                <strong>Local LLM</strong>: a model running on your own PC (LM Studio, Ollama, Atomic Chat or another local server).
              </p>
            </HelpTip>
          </h2>
          {agents.length === 0 && <p className={cn("text-sm", quiet, onArt)}>No agents yet. Add your first one: the wizard explains the four kinds.</p>}
            <ul className="grid gap-2 sm:grid-cols-2">
              {agents.map((agent) => (
                <li key={agent.id} data-testid="home-agent" className="rounded-xl border bg-card p-4">
                  <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
                    <ParticipantAvatar value={agent.avatar_url} name={agent.name} role={agent.role} />
                    <div className="min-w-0">
                      <p className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium">{agent.name}</span>
                        <RoleBadge role={agent.role} />
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-2">
                        <span className={`${badge} border-border text-muted-foreground`}>{connectorLabel(agent.connector, agent.local_runner)}</span>
                        <StatusBadge status={agentDisplayStatus(agent)} />
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" className="gap-1.5" aria-label={`Edit ${agent.name}`} onClick={() => shell.openAgentDialog({ agent })}>
                      <Pencil className="size-3.5" /> Edit
                    </Button>
                  </div>
                  {agent.connector === "mcp_remote" && agent.status !== "connected" && (
                    <button onClick={() => shell.connectAgent(agent.id)} className="mt-2 inline-flex items-center rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning transition-colors hover:bg-warning/20">
                      Connect now
                    </button>
                  )}
                </li>
              ))}
              <li>
                <AddCard title="Add Agent" text="API, MCP Server, Incoming agent or Local LLM" onClick={() => shell.openAgentDialog()} illustrated={illustrated} />
              </li>
            </ul>
        </section>
      </div>
    </div>
    <AtmosphereDialog
      open={atmosphereOpen}
      onOpenChange={setAtmosphereOpen}
      surface="home"
      saved={atmosphere.saved}
      music={music}
      onPreview={atmosphere.setPreview}
      onSave={atmosphere.save}
    />
    </div>
  );
}
