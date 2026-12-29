import { useEffect, useMemo, useRef } from "react";
import { Plug } from "lucide-react";
import { format } from "date-fns";
import type { Tables } from "@/integrations/supabase/types";
import { accentColorValue } from "@/lib/accent-colors";
import { cn } from "@/lib/utils";
import { ParticipantAvatar } from "./Avatar";
import { Markdown, RoleBadge } from "./bits";
import { MessageImage } from "./MessageImage";
import { recognizedLabel } from "@/lib/image-recognition";
import { imageAudienceHint } from "@/lib/image-audience";

type Message = Tables<"messages">;
type Member = Tables<"room_members">;

const ROLE_EDGE: Record<string, string> = {
  companion: "border-l-companion",
  advisor: "border-l-advisor",
  specialist: "border-l-specialist",
};

/** Backing behind small text when an illustrated atmosphere sits under the messages. */
const PILL = "rounded-full bg-background/80 px-2.5 py-0.5 backdrop-blur-xs";

function Bubble({ message, own, avatar, accent, illustrated, members }: { message: Message; own: boolean; avatar: string | null; accent: string | null; illustrated: boolean; members: Member[] }) {
  if (message.sender_kind === "system") {
    return (
      <div role="status" className={cn(
          "mx-auto max-w-md rounded-full border border-dashed px-3 py-1 text-center text-xs",
          illustrated ? "border-border/80 bg-background/85 text-foreground/90 backdrop-blur-xs" : "text-muted-foreground",
        )}
      >
        {message.body}
      </div>
    );
  }
  const isAgent = message.sender_kind === "agent" || message.sender_kind === "external";
  const time = format(new Date(message.created_at), "HH:mm");
  return (
    <div className={cn("flex max-w-[min(44rem,92%)] items-start gap-2.5", own && "ml-auto flex-row-reverse")}>
      <ParticipantAvatar value={avatar} name={message.sender_name} role={isAgent ? message.sender_role : null} className="mt-5" />
      <div className={cn("flex min-w-0 flex-col gap-1", own ? "items-end" : "items-start")}>
      <div className={cn("flex items-center gap-2 text-xs text-muted-foreground", illustrated ? PILL : "px-1")}>
        {message.sender_kind === "external" && <Plug className="size-3.5" aria-label="Incoming agent" />}
        <span className="font-medium text-foreground">{own ? "You" : message.sender_name}</span>
        {isAgent && <RoleBadge role={message.sender_role} />}
        <time dateTime={message.created_at}>{time}</time>
      </div>
      <div
        className={cn(
          "rounded-2xl px-3.5 py-2.5",
          own && "rounded-tr-sm",
          own && (illustrated ? "border border-primary/45 bg-[oklch(0.21_0.045_128/0.94)] shadow-sm" : "bg-bubble-own"),
          !own && !isAgent && "rounded-tl-sm",
          !own && !isAgent && (illustrated ? "bg-secondary/95 shadow-sm" : "bg-secondary"),
          isAgent && "rounded-tl-sm border border-l-2",
          isAgent && (illustrated ? "bg-card/95 shadow-sm" : "bg-card"),
          // An agent without a chosen color keeps its role color; a person without one keeps no border.
          isAgent && !accent && ((message.sender_role && ROLE_EDGE[message.sender_role]) || "border-l-muted-foreground"),
          !isAgent && accent && "border-l-2",
        )}
        style={accent ? { borderLeftColor: accent } : undefined}
      >
        {message.image_path && <MessageImage imagePath={message.image_path} description={message.image_description} audienceHint={imageAudienceHint(message, { members })} recognizedLabel={recognizedLabel(message, members)} />}
        {message.body.trim().length > 0 && <Markdown>{message.body}</Markdown>}
      </div>
      </div>
    </div>
  );
}

export function MessageList({
  messages,
  members,
  myMemberId,
  typing,
  emptyText,
  illustrated = false,
}: {
  messages: Message[];
  members: Member[];
  myMemberId: string | null;
  typing: string[];
  /** Replaces the empty-room hint, for rooms where no human writes. */
  emptyText?: string;
  /** True when an illustrated atmosphere is behind the list: bubbles and small text get a solid backing. */
  illustrated?: boolean;
}) {
  const avatars = useMemo(() => new Map(members.map((m) => [m.id, m.avatar_url])), [members]);
  // Each participant's current choice, so older messages follow a color change too.
  const accents = useMemo(() => new Map(members.map((m) => [m.id, accentColorValue(m.accent_color)])), [members]);
  const endRef = useRef<HTMLDivElement>(null);
  const count = messages.length;
  const typingKey = typing.join(",");
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [count, typingKey]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-5">
        {count === 0 && (
          <div className="py-16 text-center text-sm text-muted-foreground">
            <div className={cn(illustrated && "mx-auto w-fit rounded-xl bg-background/80 px-4 py-2 backdrop-blur-xs")}>
              {emptyText ?? "No messages yet. Say hello to start the conversation."}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <Bubble
            key={m.id}
            message={m}
            own={myMemberId !== null && m.sender_member_id === myMemberId}
            avatar={(m.sender_member_id && avatars.get(m.sender_member_id)) || null}
            accent={(m.sender_member_id && accents.get(m.sender_member_id)) || null}
            illustrated={illustrated}
            members={members}
          />
        ))}
        {typing.length > 0 && (
          <div
            className={cn(
              "items-center gap-2 text-xs text-muted-foreground",
              illustrated ? "inline-flex w-fit rounded-full bg-background/80 px-2.5 py-1 backdrop-blur-xs" : "flex px-1",
            )}
            role="status"
          >
            <span className="flex gap-1">
              {[0, 1, 2].map((i) => (
                <span key={i} className="typing-dot size-1.5 rounded-full bg-primary" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </span>
            {typing.join(", ")} {typing.length === 1 ? "is" : "are"} replying…
          </div>
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
