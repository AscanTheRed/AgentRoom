// The conversation on phones (below 768px): grouped bubbles, own messages on the right, and an
// Agent details sheet behind every agent's avatar and name.
import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { ArrowDown, Plug } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useChatTextSize } from "@/hooks/use-chat-text-size";
import type { Tables } from "@/integrations/supabase/types";
import { accentColorValue } from "@/lib/accent-colors";
import { cn } from "@/lib/utils";
import { ParticipantAvatar } from "../Avatar";
import { connectorLabel, Markdown, RoleBadge } from "../bits";
import { MessageImage } from "../MessageImage";
import { recognizedLabel } from "@/lib/image-recognition";
import { imageAudienceHint } from "@/lib/image-audience";

type Message = Tables<"messages">;
type Member = Tables<"room_members">;
type Agent = Pick<Tables<"agents">, "id" | "connector" | "local_runner">;

/** Messages by one sender this close together read as one group. */
export const GROUP_WINDOW_MS = 5 * 60_000;
/** Further than this from the newest message, the Jump to latest button shows. */
export const JUMP_THRESHOLD_PX = 120;

type GroupInput = Pick<Message, "sender_kind" | "sender_member_id" | "sender_name" | "created_at">;

/** True when `message` continues the group `previous` belongs to: same sender and kind, within five minutes. */
export function continuesGroup(previous: GroupInput | undefined, message: GroupInput): boolean {
  if (!previous || message.sender_kind === "system" || previous.sender_kind !== message.sender_kind) return false;
  const sameSender = message.sender_member_id ? previous.sender_member_id === message.sender_member_id : !previous.sender_member_id && previous.sender_name === message.sender_name;
  if (!sameSender) return false;
  const gap = new Date(message.created_at).getTime() - new Date(previous.created_at).getTime();
  return gap >= 0 && gap <= GROUP_WINDOW_MS;
}

/** How an agent is connected, in the wizard's words; only the viewer's own agents are known by connector. */
export function connectionLabel(member: Pick<Member, "agent_id" | "kind"> | null, agents: Agent[], senderKind: string): string {
  const agent = member?.agent_id ? agents.find((a) => a.id === member.agent_id) : undefined;
  if (agent) {
    const label = connectorLabel(agent.connector, agent.local_runner);
    return label === "API" ? "API agent" : label;
  }
  return (member ? member.kind === "external" : senderKind === "external") ? "Incoming agent" : "AI agent";
}

const ROLE_EDGE: Record<string, string> = {
  companion: "border-l-companion",
  advisor: "border-l-advisor",
  specialist: "border-l-specialist",
};
const ROLE_TEXT: Record<string, string> = {
  companion: "text-companion",
  advisor: "text-advisor",
  specialist: "text-specialist",
};

type Details = { name: string; role: string | null; avatar: string | null; connection: string; enabled: boolean | null };

export function MobileMessageList({
  messages,
  members,
  myMemberId,
  agents = [],
  emptyText,
  illustrated = false,
}: {
  messages: Message[];
  members: Member[];
  myMemberId: string | null;
  /** The viewer's saved agents, for the connection type in Agent details. */
  agents?: Agent[];
  emptyText?: string;
  /** True when an illustrated atmosphere is behind the list. */
  illustrated?: boolean;
}) {
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const { textSize, textSizeClass } = useChatTextSize();
  const [details, setDetails] = useState<Details | null>(null);
  const [away, setAway] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const awayRef = useRef(false);
  const count = messages.length;
  const lastOwn = myMemberId !== null && messages[count - 1]?.sender_member_id === myMemberId;

  function toBottom(smooth: boolean) {
    const el = scroller.current;
    if (!el) return;
    if (smooth && typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    else el.scrollTop = el.scrollHeight;
  }
  // New messages keep the list at the bottom, unless the reader scrolled up to read older ones.
  useEffect(() => {
    if (!awayRef.current || lastOwn) toBottom(false);
  }, [count, lastOwn]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const next = el.scrollHeight - el.scrollTop - el.clientHeight > JUMP_THRESHOLD_PX;
    awayRef.current = next;
    setAway(next);
  }

  function openDetails(message: Message) {
    const member = (message.sender_member_id && byId.get(message.sender_member_id)) || null;
    setDetails({
      name: member?.display_name ?? message.sender_name,
      role: member?.role ?? message.sender_role,
      avatar: member?.avatar_url ?? null,
      connection: connectionLabel(member, agents, message.sender_kind),
      enabled: member ? member.enabled : null,
    });
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-testid="mobile-message-list" data-text-size={textSize}>
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-live="polite">
        <div className="flex w-full flex-col px-3 py-3">
          {count === 0 && (
            <div className="py-16 text-center text-sm text-muted-foreground">
              <div className={cn(illustrated && "mx-auto w-fit rounded-xl bg-background/80 px-4 py-2 backdrop-blur-xs")}>{emptyText ?? "No messages yet. Say hello to start the conversation."}</div>
            </div>
          )}
          {messages.map((m, i) => {
            const grouped = continuesGroup(messages[i - 1], m);
            const gap = i === 0 ? "" : grouped ? "mt-1" : "mt-3";
            if (m.sender_kind === "system") {
              return (
                <div key={m.id} role="status" className={cn("mx-auto max-w-[90%] rounded-full border border-border/60 bg-background/70 px-3 py-1 text-center text-[11px] text-muted-foreground backdrop-blur-sm", gap)}>
                  {m.body}
                </div>
              );
            }
            const member = (m.sender_member_id && byId.get(m.sender_member_id)) || null;
            const own = myMemberId !== null && m.sender_member_id === myMemberId;
            const isAgent = m.sender_kind === "agent" || m.sender_kind === "external";
            const accent = accentColorValue(member?.accent_color);
            const name = m.sender_name;
            const time = <time dateTime={m.created_at} className="shrink-0 text-[10px] text-muted-foreground">{format(new Date(m.created_at), "HH:mm")}</time>;
            return (
              <div key={m.id} data-testid="mobile-message" data-own={own ? "true" : "false"} data-grouped={grouped ? "true" : "false"} className={cn("flex items-end gap-2", gap, own && "justify-end")}>
                {!own &&
                  (grouped ? (
                    <span className="size-8 shrink-0" aria-hidden="true" />
                  ) : isAgent ? (
                    <button type="button" aria-label={`About ${name}`} onClick={() => openDetails(m)} className="shrink-0 self-start rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                      <ParticipantAvatar value={member?.avatar_url ?? null} name={name} role={m.sender_role} className="size-8" />
                    </button>
                  ) : (
                    <ParticipantAvatar value={member?.avatar_url ?? null} name={name} className="size-8 self-start" />
                  ))}
                <div
                  className={cn(
                    "min-w-0 max-w-[82%] rounded-2xl px-3 py-2 shadow-sm",
                    own && "border border-primary/45",
                    own && (illustrated ? "bg-[oklch(0.21_0.045_128/0.88)] backdrop-blur-sm" : "bg-bubble-own"),
                    own && !grouped && "rounded-br-md",
                    !own && !grouped && "rounded-tl-md",
                    !own && !isAgent && (illustrated ? "bg-secondary/85 backdrop-blur-sm" : "bg-secondary"),
                    isAgent && "border border-l-2 border-border/60",
                    isAgent && (illustrated ? "bg-card/85 backdrop-blur-sm" : "bg-card"),
                    // An agent without a chosen color keeps its role color; a person without one keeps no border.
                    isAgent && !accent && ((m.sender_role && ROLE_EDGE[m.sender_role]) || "border-l-muted-foreground"),
                    !isAgent && !own && accent && "border-l-2",
                  )}
                  style={accent && !own ? { borderLeftColor: accent } : undefined}
                >
                  {!own && !grouped && (
                    <div className="mb-0.5 flex min-w-0 items-center gap-1.5">
                      {isAgent ? (
                        <button
                          type="button"
                          data-testid="mobile-sender-name"
                          onClick={() => openDetails(m)}
                          className={cn("min-w-0 truncate rounded-sm text-xs font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", !accent && ((m.sender_role && ROLE_TEXT[m.sender_role]) || "text-foreground"))}
                          style={accent ? { color: accent } : undefined}
                        >
                          {name}
                        </button>
                      ) : (
                        <span data-testid="mobile-sender-name" className="min-w-0 truncate text-xs font-semibold text-foreground" style={accent ? { color: accent } : undefined}>
                          {name}
                        </span>
                      )}
                      {m.sender_kind === "external" && <Plug className="size-3 shrink-0 text-muted-foreground" aria-label="Incoming agent" />}
                    </div>
                  )}
                  {m.image_path && <MessageImage imagePath={m.image_path} description={m.image_description} compact audienceHint={imageAudienceHint(m, { members })} recognizedLabel={recognizedLabel(m, members)} />}
                  {m.body.trim().length > 0 && <Markdown className={textSizeClass}>{m.body}</Markdown>}
                  <div className="mt-0.5 flex items-center justify-end gap-1.5">
                    {m.human_only && <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[9px] uppercase tracking-wide text-muted-foreground">Human only</span>}
                    {time}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {away && (
        <button
          type="button"
          aria-label="Jump to latest"
          onClick={() => toBottom(true)}
          className="absolute bottom-3 right-3 inline-flex size-10 items-center justify-center rounded-full border border-border/60 bg-background/90 text-foreground shadow-lg backdrop-blur-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowDown className="size-5" />
        </button>
      )}

      <Sheet open={details !== null} onOpenChange={(o) => !o && setDetails(null)}>
        <SheetContent side="bottom" className="rounded-t-2xl border-border/60 bg-background/95 px-4 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] backdrop-blur-xl md:hidden">
          <SheetDescription className="sr-only">Role, connection and status of this agent in the room.</SheetDescription>
          {details && (
            <div className="flex flex-col items-center gap-2 text-center" data-testid="mobile-agent-details">
              <ParticipantAvatar value={details.avatar} name={details.name} role={details.role} className="size-20 text-xl" />
              <SheetTitle className="max-w-full truncate text-lg">{details.name}</SheetTitle>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <RoleBadge role={details.role} />
                <span className="inline-flex items-center rounded-full border border-border/60 px-2 py-0.5 text-[11px] text-muted-foreground">{details.connection}</span>
                {details.enabled !== null && (
                  <span className={cn("inline-flex items-center gap-1.5 text-[11px] font-medium", details.enabled ? "text-success" : "text-muted-foreground")}>
                    <span className={cn("size-1.5 rounded-full", details.enabled ? "bg-success" : "bg-muted-foreground")} />
                    {details.enabled ? "Enabled" : "Paused"}
                  </span>
                )}
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
