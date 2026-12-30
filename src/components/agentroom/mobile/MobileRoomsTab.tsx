// The Rooms tab on phones (below 768px): every room, split into Human and Agent-only sections that fold away.
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, Link2, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { RoomIcon } from "../RoomIcon";
import { useShell } from "../shell-context";
import { useCollapsed } from "./use-collapsed";

export type MobileRoom = {
  id: string;
  name: string;
  kind: string;
  room_type: string;
  icon_url: string | null;
  unread: number;
  agentCount: number;
  activeAgentCount: number;
  partner: { display_name: string; role: string | null; avatar_url: string | null } | null;
};

export const ROOMS_HUMAN_COLLAPSED_KEY = "agentroom:mobile:rooms-human-collapsed";
export const ROOMS_AGENT_ONLY_COLLAPSED_KEY = "agentroom:mobile:rooms-agent-only-collapsed";

const unreadBadge = "shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground";
const card = "rounded-2xl border border-border/60 bg-card/80 backdrop-blur-sm";

function subtitle(room: MobileRoom): string {
  const agents = room.agentCount === room.activeAgentCount ? `${room.agentCount} ${room.agentCount === 1 ? "agent" : "agents"}` : `${room.activeAgentCount} of ${room.agentCount} agents on`;
  const mode = room.room_type === "agent_only" ? "Agent-only" : room.kind === "direct" ? "1:1" : "Group";
  return `${agents} · ${mode}`;
}

function Section({ title, storageKey, rooms }: { title: string; storageKey: string; rooms: MobileRoom[] }) {
  const [collapsed, toggle] = useCollapsed(storageKey);
  const unread = rooms.reduce((sum, room) => sum + room.unread, 0);
  return (
    <section aria-label={`${title} rooms`} className={card}>
      <button type="button" aria-expanded={!collapsed} onClick={toggle} className="grid min-h-12 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-2xl px-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
        {collapsed ? <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[11px] font-semibold uppercase tracking-widest text-primary">{title}</span>
          <span data-testid="mobile-section-count" className="shrink-0 rounded-full border border-border/60 px-1.5 text-[11px] text-muted-foreground">
            {rooms.length}
          </span>
        </span>
        {collapsed && unread > 0 && (
          <span data-testid="mobile-section-unread" aria-label={`${unread} unread`} className={unreadBadge}>
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      <ul hidden={collapsed} className="px-1 pb-1">
        {rooms.map((room) => (
          <li key={room.id}>
            <Link
              to="/app/$roomId"
              params={{ roomId: room.id }}
              data-testid="mobile-room-row"
              className="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 rounded-xl px-2 py-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60"
            >
              <RoomIcon room={room} className="size-10 rounded-xl" />
              <span className="min-w-0">
                <span className={cn("block truncate text-sm", room.unread > 0 ? "font-semibold" : "font-medium")}>{room.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{subtitle(room)}</span>
              </span>
              {room.unread > 0 ? (
                <span className={unreadBadge} aria-label={`${room.unread} unread`}>
                  {room.unread > 99 ? "99+" : room.unread}
                </span>
              ) : (
                <span />
              )}
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Same reading of a pasted invite as the desktop sidebar: a full link, or the bare token.
export function inviteToken(input: string): string | null {
  const trimmed = input.trim();
  const match = /\/invite\/([A-Za-z0-9_-]{10,})/.exec(trimmed);
  if (match?.[1]) return match[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(trimmed) ? trimmed : null;
}

// A discreet way to join a room from a phone, where the desktop sidebar is not shown.
function JoinViaInviteLink() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const token = inviteToken(link);
  const invalid = link.trim().length > 0 && !token;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setOpen(false);
    setLink("");
    void navigate({ to: "/invite/$token", params: { token } });
  }

  if (!open) {
    return (
      <button
        type="button"
        data-testid="mobile-join-invite"
        title="Join a room with a single-use invite link someone sent you"
        onClick={() => setOpen(true)}
        className="mx-auto flex min-h-11 items-center gap-2 rounded-full px-4 text-sm text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60"
      >
        <Link2 className="size-4" aria-hidden="true" /> Join via invite link
      </button>
    );
  }

  return (
    <form data-testid="mobile-join-invite-form" onSubmit={submit} className={cn(card, "space-y-3 p-3")}>
      <div>
        <p className="text-sm font-medium">Join via invite link</p>
        <p className="mt-1 text-xs text-muted-foreground">Paste the invite link someone shared with you. Each link works once and expires 7 days after it was made.</p>
      </div>
      <div className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
        <p className="rounded-lg border border-border/60 bg-background/40 p-2.5">
          If you received a Tailscale (<code className="font-mono text-foreground">.ts.net</code>) link, install <strong className="text-foreground">Tailscale</strong> with your own
          account, accept the machine share from the room owner, and turn Tailscale on before continuing.
        </p>
        <p>Want to invite someone to your room instead? Open Room settings → Invite links.</p>
      </div>
      <label htmlFor="mobile-invite-link" className="sr-only">
        Invite link
      </label>
      <input
        id="mobile-invite-link"
        value={link}
        onChange={(e) => setLink(e.target.value)}
        placeholder="https://…/invite/…"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        inputMode="url"
        aria-invalid={invalid || undefined}
        className="h-11 w-full rounded-xl border border-input bg-background/60 px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
      />
      {invalid && <p className="text-xs text-destructive">That does not look like an invite link. Paste the full link or its code.</p>}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setLink("");
          }}
          className="inline-flex h-11 items-center justify-center rounded-full border border-border/60 px-4 text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          Cancel
        </button>
        <button type="submit" disabled={!token} className="inline-flex h-11 items-center justify-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
          Continue
        </button>
      </div>
    </form>
  );
}

export function MobileRoomsTab({ rooms }: { rooms: MobileRoom[] }) {
  const shell = useShell();
  const human = rooms.filter((room) => room.room_type !== "agent_only");
  const agentOnly = rooms.filter((room) => room.room_type === "agent_only");

  return (
    <div data-testid="mobile-rooms-tab" className="flex min-w-0 flex-1 flex-col pb-24 md:hidden">
      <div className="sticky top-0 z-10 shrink-0 border-b border-border/60 bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="grid h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4">
          <h1 className="truncate text-lg font-semibold">Rooms</h1>
          <button type="button" aria-label="New Room" onClick={shell.openNewRoom} className="inline-flex h-10 items-center gap-1 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            <Plus className="size-4" aria-hidden="true" /> New
          </button>
        </div>
      </div>
      <div className="space-y-3 px-3 py-3">
        {rooms.length === 0 && (
          <div className={cn(card, "px-4 py-10 text-center")}>
            <p className="font-medium">No rooms yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Create one to start talking with your agents.</p>
            <button type="button" onClick={shell.openNewRoom} className="mt-4 inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              <Plus className="size-4" aria-hidden="true" /> New Room
            </button>
          </div>
        )}
        {human.length > 0 && <Section title="Human" storageKey={ROOMS_HUMAN_COLLAPSED_KEY} rooms={human} />}
        {agentOnly.length > 0 && <Section title="Agent-only" storageKey={ROOMS_AGENT_ONLY_COLLAPSED_KEY} rooms={agentOnly} />}
        <JoinViaInviteLink />
      </div>
    </div>
  );
}
