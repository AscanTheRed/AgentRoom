import { agentDisplayStatus } from "@/lib/grokbot-status";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, ChevronDown, ChevronRight, CircleHelp, Home, Link2, LogOut, Minus, Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { agentsQuery, profileQuery, roomsQuery } from "@/lib/queries";
import { updateRoomSettings } from "@/lib/rooms.functions";
import { AddAgentToRoomDialog } from "./AddAgentToRoomDialog";
import { ParticipantAvatar } from "./Avatar";
import { DeleteAgentPickerDialog } from "./DeleteAgentPickerDialog";
import { Logo, RoleBadge, StatusBadge } from "./bits";
import { HoverHelp, Hint } from "./HelpTip";
import { ProfileDialog } from "./ProfileDialog";
import { RemoveAgentFromRoomAction } from "./RemoveAgentFromRoomDialog";
import { RoomAgents } from "./RoomAgents";
import { RoomIcon } from "./RoomIcon";
import { supabase } from "@/integrations/supabase/client";
import { useShell } from "./shell-context";

function inviteToken(input: string): string | null {
  const trimmed = input.trim();
  const match = /\/invite\/([A-Za-z0-9_-]{10,})/.exec(trimmed);
  if (match?.[1]) return match[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(trimmed) ? trimmed : null;
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const shell = useShell();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // The room on screen, so its card can carry the lime accent.
  const activeRoomId = useParams({ strict: false }).roomId;
  const { data: profile } = useSuspenseQuery(profileQuery());
  const { data: rooms } = useSuspenseQuery(roomsQuery());
  const { data: agents } = useSuspenseQuery(agentsQuery());
  const activeRoom = activeRoomId ? rooms.find((r) => r.id === activeRoomId) : undefined;
  const [roomsCollapsed, setRoomsCollapsed] = useState(false);
  const [agentsCollapsed, setAgentsCollapsed] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setRoomsCollapsed(window.localStorage.getItem("agentroom:sidebar:rooms-collapsed") === "true");
    } catch { /* Storage may be unavailable. */ }
    try {
      setAgentsCollapsed(window.localStorage.getItem("agentroom:sidebar:agents-collapsed") === "true");
    } catch { /* Storage may be unavailable. */ }
  }, []);

  function toggleRooms() {
    const collapsed = !roomsCollapsed;
    setRoomsCollapsed(collapsed);
    try {
      window.localStorage.setItem("agentroom:sidebar:rooms-collapsed", String(collapsed));
    } catch { /* The toggle still works without storage. */ }
  }

  function toggleAgents() {
    const collapsed = !agentsCollapsed;
    setAgentsCollapsed(collapsed);
    try {
      window.localStorage.setItem("agentroom:sidebar:agents-collapsed", String(collapsed));
    } catch { /* The toggle still works without storage. */ }
  }

  const [joinOpen, setJoinOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [roomAgentPickerOpen, setRoomAgentPickerOpen] = useState(false);
  const [deleteAgentPickerOpen, setDeleteAgentPickerOpen] = useState(false);
  const [link, setLink] = useState("");
  const token = inviteToken(link);
  // Renaming a room in the list: the room being renamed and the name being typed.
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const saveRoom = useServerFn(updateRoomSettings);
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) => saveRoom({ data: { roomId: v.id, name: v.name } }),
    onSuccess: async (_, v) => {
      setRenaming(null);
      // The list reads the rooms; an open room's header and settings read the room itself.
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["rooms"] }), queryClient.invalidateQueries({ queryKey: ["room", v.id] })]);
      toast.success("Room renamed");
    },
    onError: (e) => toast.error(e.message),
  });
  function submitRename(current: string) {
    if (!renaming || rename.isPending) return;
    const next = renaming.name.trim();
    if (!next) return;
    if (next === current) setRenaming(null);
    else rename.mutate({ id: renaming.id, name: next });
  }

  function openAgentSection() {
    if (activeRoomId) setRoomAgentPickerOpen(true);
    else shell.openAgentDialog();
  }

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await fetch("/api/public/leave-session", { method: "POST" }).catch(() => undefined);
    void navigate({ to: "/", replace: true });
  }


  return (
    <div className="flex h-full w-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 shrink-0 items-center border-b border-sidebar-border px-4">
        <Link
          to="/app"
          title="Home: your rooms and agents at a glance"
          aria-label="Home: your rooms and agents at a glance"
          {...(onNavigate ? { onClick: onNavigate } : {})}
          className="-ml-2 inline-flex cursor-pointer items-center rounded-md px-2 py-1.5 transition-colors hover:bg-sidebar-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Logo />
        </Link>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        <div className="mb-4 space-y-0.5">
          <Link to="/app" activeOptions={{ exact: true }} title="Home: your rooms and agents at a glance" {...(onNavigate ? { onClick: onNavigate } : {})} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground" activeProps={{ className: "bg-sidebar-accent text-foreground" }}>
            <Home className="size-4 shrink-0 text-primary" />
            <span className="truncate">Home</span>
          </Link>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-1 px-2 pb-1">
          <HoverHelp label="Rooms" side="right" content={<>
            <p>A room is a shared chat. In a room with a human you write and your agents answer; in an agent-only room (marked with a loop) the agents talk among themselves on a schedule.</p>
            <p>A number shows unread messages. The pencil renames a room you own. The owner can give a room its own icon in Room settings.</p>
          </>}>
            <button type="button" aria-expanded={!roomsCollapsed} onClick={toggleRooms} className="flex min-w-0 flex-1 items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring">
              {roomsCollapsed ? <ChevronRight className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
              <span className="shrink-0 font-mono text-[11px] font-semibold uppercase tracking-widest text-primary">Rooms</span>
              {roomsCollapsed && activeRoom && <span className="min-w-0 truncate text-[11px] font-normal normal-case tracking-normal text-muted-foreground" title={`In ${activeRoom.name}`}>In {activeRoom.name}</span>}
            </button>
          </HoverHelp>
          <Hint text="Create a new room" side="right">
            <button onClick={shell.openNewRoom} aria-label="New Room" className="shrink-0 rounded p-1 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
              <Plus className="size-4" />
            </button>
          </Hint>
        </div>
        <nav hidden={roomsCollapsed} className="space-y-1.5">
          {rooms.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No rooms yet.</p>}
          {rooms.map((room) =>
            renaming?.id === room.id ? (
              <form
                key={room.id}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1 rounded-xl border border-sidebar-border px-1.5 py-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitRename(room.name);
                }}
              >
                <Input
                  autoFocus
                  aria-label={`New name for ${room.name}`}
                  value={renaming.name}
                  maxLength={80}
                  disabled={rename.isPending}
                  className="h-8 text-sm"
                  onChange={(e) => setRenaming({ id: room.id, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setRenaming(null);
                  }}
                />
                <button type="submit" aria-label="Save name" title="Save (Enter)" disabled={!renaming.name.trim() || rename.isPending} className="rounded p-1.5 text-primary hover:bg-sidebar-accent disabled:opacity-50">
                  <Check className="size-4" />
                </button>
                <button type="button" aria-label="Cancel rename" title="Cancel (Escape)" disabled={rename.isPending} onClick={() => setRenaming(null)} className="rounded p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
                  <X className="size-4" />
                </button>
              </form>
            ) : (
              <div
                key={room.id}
                data-testid="sidebar-room"
                data-active={room.id === activeRoomId ? "true" : "false"}
                className={cn(
                  "grid grid-cols-[minmax(0,1fr)_auto] items-center rounded-xl border transition-colors",
                  room.id === activeRoomId
                    ? "border-primary/40 bg-primary/10 shadow-[inset_3px_0_0_var(--primary)]"
                    : "border-sidebar-border bg-sidebar-accent/40 hover:bg-sidebar-accent",
                )}
              >
                <Link
                  to="/app/$roomId"
                  params={{ roomId: room.id }}
                  {...(onNavigate ? { onClick: onNavigate } : {})}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl py-2 pl-2.5 pr-1 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  <RoomIcon room={room} className={room.id === activeRoomId && !room.icon_url && !room.partner ? "bg-primary text-primary-foreground" : ""} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">{room.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {room.agentCount} {room.agentCount === 1 ? "agent" : "agents"} · {room.room_type === "agent_only" ? "agent-only" : "human"}
                    </span>
                  </span>
                  {room.unread > 0 && (
                    <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground" aria-label={`${room.unread} unread`}>
                      {room.unread > 99 ? "99+" : room.unread}
                    </span>
                  )}
                </Link>
                {room.created_by === profile.id && (
                  <Hint text="Rename this room (only its owner can)" side="right">
                    <button
                      type="button"
                      aria-label={`Rename ${room.name}`}
                      onClick={() => setRenaming({ id: room.id, name: room.name })}
                      className="mr-1.5 rounded p-1.5 text-muted-foreground/70 hover:bg-sidebar-accent hover:text-foreground"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                  </Hint>
                )}
              </div>
            ),
          )}
        </nav>
        <div hidden={roomsCollapsed} className="mt-2 space-y-0.5">
          <button onClick={shell.openNewRoom} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
            <Plus className="size-4" /> New Room
          </button>
          <button onClick={() => setJoinOpen(true)} title="Join a room with a single-use invite link someone sent you" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
            <Link2 className="size-4" /> Join via invite link
          </button>
        </div>

        <div className="mt-6 flex min-w-0 items-center justify-between gap-1 px-2 pb-1">
          <HoverHelp label={activeRoomId ? "Room Agents" : "My Agents"} side="right" content={activeRoomId ? <>
            <p>The agents in this room, in the room order. Drag an agent by its handle to change the order; in Sequential mode and agent-only rounds, agents reply in this order.</p>
            <p>Add one of your saved agents with +. The owner can remove an agent from this room without deleting it. Click one of your own agents to edit it.</p>
          </> : <>
            <p>The agents you have saved. Add each one once, then put it in as many rooms as you like. Click an agent to edit it.</p>
            <p>Connected means it can be reached; Needs Auth means it must sign in again or needs a new token.</p>
          </>}>
            <button type="button" aria-expanded={!agentsCollapsed} onClick={toggleAgents} className="flex min-w-0 flex-1 items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring">
              {agentsCollapsed ? <ChevronRight className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
              <span className="font-mono text-[11px] font-semibold uppercase tracking-widest text-primary">
                {activeRoomId ? "Room Agents" : "My Agents"}
              </span>
            </button>
          </HoverHelp>
          <div className="flex shrink-0 items-center gap-1">
            {activeRoomId ? (
              <RemoveAgentFromRoomAction roomId={activeRoomId} />
            ) : (
              <Hint text="Delete agent" side="right">
                <button
                  type="button"
                  onClick={() => setDeleteAgentPickerOpen(true)}
                  disabled={agents.length === 0}
                  aria-label="Delete agent"
                  className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Minus className="size-4" />
                </button>
              </Hint>
            )}
            <Hint text={activeRoomId ? "Add one of your agents to this room" : "Add an agent: API, MCP Server, Incoming agent or Local LLM"} side="right">
              <button onClick={openAgentSection} aria-label={activeRoomId ? "Add agent to room" : "Add Agent"} className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
                <Plus className="size-4" />
              </button>
            </Hint>
          </div>
        </div>
        <div hidden={agentsCollapsed} className="space-y-0.5">
          {activeRoomId && <RoomAgents roomId={activeRoomId} />}
          {!activeRoomId && agents.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No agents yet.</p>}
          {(activeRoomId ? [] : agents).map((agent) => (
            <div key={agent.id} className="rounded-md px-2 py-1.5 hover:bg-sidebar-accent">
              <button onClick={() => shell.openAgentDialog({ agent })} title={`Edit ${agent.name}`} className={agentDisplayStatus(agent).startsWith("missing_") ? "grid w-full grid-cols-[minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 text-left [&>span:last-child]:pl-8" : "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-left"}>
                <span className="flex min-w-0 items-center gap-2">
                  <ParticipantAvatar value={agent.avatar_url} name={agent.name} role={agent.role} className="size-6 text-[10px]" />
                  <span className="truncate text-sm">{agent.name}</span>
                  <RoleBadge role={agent.role} />
                </span>
                <StatusBadge status={agentDisplayStatus(agent)} />
              </button>
              {agent.connector === "mcp_remote" && agent.status !== "connected" && (
                <button onClick={() => shell.connectAgent(agent.id)} className="mt-1 inline-flex items-center rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning transition-colors hover:bg-warning/20">
                  Connect now
                </button>
              )}
            </div>
          ))}
          <button onClick={openAgentSection} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
            <Plus className="size-4" /> {activeRoomId ? "Add agent to room" : "Add Agent"}
          </button>
        </div>
      </div>

      <nav aria-label="Help" className="shrink-0 space-y-0.5 border-t border-sidebar-border px-2 py-2">
        <Link to="/app/help" title="Help: how AgentRoom works" {...(onNavigate ? { onClick: onNavigate } : {})} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground" activeProps={{ className: "bg-sidebar-accent text-foreground" }}>
          <CircleHelp className="size-4 shrink-0" />
          <span className="truncate">Help</span>
        </Link>
      </nav>

      <div className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-t border-sidebar-border px-3 py-3">
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          aria-label="Edit your profile"
          title="Your profile: change your name and avatar"
          className="col-span-2 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-md p-1 text-left hover:bg-sidebar-accent"
        >
          <ParticipantAvatar value={profile.avatarUrl} name={profile.displayName} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{profile.displayName}</span>
          </span>
        </button>
        <Hint text="Sign out" side="top">
          <Button variant="ghost" size="icon" onClick={() => void signOut()} aria-label="Sign out">
            <LogOut className="size-4" />
          </Button>
        </Hint>
      </div>

      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      {activeRoomId && <AddAgentToRoomDialog roomId={activeRoomId} open={roomAgentPickerOpen} onOpenChange={setRoomAgentPickerOpen} />}
      {!activeRoomId && <DeleteAgentPickerDialog agents={agents} open={deleteAgentPickerOpen} onOpenChange={setDeleteAgentPickerOpen} />}
      <Dialog open={joinOpen} onOpenChange={setJoinOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Join via invite link</DialogTitle>
            <DialogDescription>Paste the invite link someone shared with you. Each link works once and expires 7 days after it was made.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <p className="rounded-md border bg-muted/40 p-3 text-sm leading-relaxed text-muted-foreground">
              If you received a Tailscale (<code className="font-mono text-foreground">.ts.net</code>) link, install <strong className="text-foreground">Tailscale</strong> with your own
              account, accept the machine share from the room owner, and turn Tailscale on before continuing.
            </p>
            <p className="text-xs text-muted-foreground">Want to invite someone to your room instead? Open Room settings → Invite links.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-link">Invite link</Label>
            <Input id="invite-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…/invite/…" />
          </div>
          <DialogFooter>
            <Button
              disabled={!token}
              onClick={() => {
                if (!token) return;
                setJoinOpen(false);
                setLink("");
                onNavigate?.();
                void navigate({ to: "/invite/$token", params: { token } });
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
