import { useMemo, useRef, useState } from "react";
import { ImagePlus, Loader2, SendHorizontal, Square, Users, X } from "lucide-react";
import { toast } from "sonner";
import { preprocessChatImage, type ProcessedImage } from "@/lib/image-client";
import { Button } from "@/components/ui/button";
import type { Tables } from "@/integrations/supabase/types";
import { EVERYONE_MENTION } from "@/lib/turns";
import { cn } from "@/lib/utils";
import { ParticipantAvatar } from "./Avatar";
import { RoleBadge } from "./bits";

type Member = Tables<"room_members">;
/** A row of the @ list: a member, or the @everyone option. */
type Suggestion = Member | "everyone";

export function Composer({
  members,
  disabled,
  running,
  canStop,
  everyoneAvailable = false,
  canAttachImage = false,
  busyLabel = null,
  onSend,
  onStop,
}: {
  members: Member[];
  disabled: boolean;
  running: boolean;
  /** Only the room owner may stop the agents. */
  canStop: boolean;
  /** Group rooms with an enabled agent: the @ list also offers @everyone. */
  everyoneAvailable?: boolean;
  /** True when a vision-capable model is available to describe shared images. */
  canAttachImage?: boolean;
  /** Inline status label shown while preparing/describing an image before sending. */
  busyLabel?: string | null;
  onSend: (body: string, image?: ProcessedImage) => Promise<boolean> | boolean | void;
  onStop: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pendingImage, setPendingImage] = useState<ProcessedImage | null>(null);
  const [dragging, setDragging] = useState(false);
  const [value, setValue] = useState("");
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  const query = useMemo(() => {
    const match = /(^|\s)@([^\s@]*)$/.exec(value.slice(0, caret));
    return match ? { text: (match[2] ?? "").toLowerCase(), start: caret - (match[2]?.length ?? 0) - 1 } : null;
  }, [value, caret]);
  // The members whose name contains the typed text, then @everyone when it is offered and matches.
  const suggestions = useMemo<Suggestion[]>(() => {
    if (!query || dismissed) return [];
    const found: Suggestion[] = members.filter((m) => m.display_name.toLowerCase().includes(query.text)).slice(0, 6);
    return everyoneAvailable && EVERYONE_MENTION.includes(query.text) ? [...found, "everyone"] : found;
  }, [query, dismissed, members, everyoneAvailable]);

  function pick(choice: Suggestion) {
    if (!query) return;
    const name = choice === "everyone" ? EVERYONE_MENTION : choice.display_name;
    const next = `${value.slice(0, query.start)}@${name} ${value.slice(caret)}`;
    const pos = query.start + name.length + 2;
    setValue(next);
    setCaret(pos);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  }

  async function attachFile(file: File) {
    try {
      const prepared = await preprocessChatImage(file);
      setPendingImage(prepared);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not attach image.");
    }
  }

  function clearDraft() {
    setValue("");
    setCaret(0);
    setPendingImage(null);
  }

  function submit() {
    const body = value.trim();
    if ((!body && !pendingImage) || disabled) return;
    const result = pendingImage ? onSend(body, pendingImage) : onSend(body);
    if (result instanceof Promise) {
      void result.then((ok) => {
        if (ok !== false) clearDraft();
      });
    } else if (result !== false) {
      clearDraft();
    }
  }

  return (
    <div className="relative border-t bg-background p-3">
      {suggestions.length > 0 && (
        <ul role="listbox" aria-label="Mention a member" className="absolute bottom-full left-3 mb-1 w-64 overflow-hidden rounded-lg border bg-popover p-1 shadow-lg">
          {suggestions.map((m, i) =>
            m === "everyone" ? (
              <li key="everyone" role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(m);
                  }}
                  className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm", i === active && "bg-accent")}
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Users className="size-3.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">@{EVERYONE_MENTION}</span>
                    <span className="block truncate text-xs text-muted-foreground">All agents in this room</span>
                  </span>
                </button>
              </li>
            ) : (
              <li key={m.id} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(m);
                  }}
                  className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm", i === active && "bg-accent")}
                >
                  <ParticipantAvatar value={m.avatar_url} name={m.display_name} role={m.kind === "user" ? null : m.role} className="size-6 text-[10px]" />
                  <span className="min-w-0 flex-1 truncate">{m.display_name}</span>
                  {m.kind !== "user" && <RoleBadge role={m.role} />}
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {pendingImage && (
        <div className="mb-2 flex items-center gap-2.5 rounded-xl border bg-card px-2.5 py-2">
          <img src={pendingImage.dataUrl} alt="Image preview" className="size-14 rounded-lg object-cover" />
          <div className="min-w-0 flex-1 text-xs">
            <p className="truncate font-medium text-foreground">{pendingImage.name}</p>
            <p className="text-muted-foreground">{pendingImage.width} × {pendingImage.height}</p>
          </div>
          {busyLabel && (
            <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> {busyLabel}
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            aria-label="Remove image"
            disabled={disabled}
            onClick={() => setPendingImage(null)}
          >
            <X className="size-4" />
          </Button>
        </div>
      )}
      <div
        className={cn(
          "flex items-end gap-2 rounded-xl border bg-card p-2 focus-within:ring-2 focus-within:ring-ring",
          dragging && "border-primary ring-2 ring-primary/40",
        )}
        onDragOver={(e) => {
          if (!canAttachImage || disabled) return;
          if (Array.from(e.dataTransfer.items).some((item) => item.kind === "file" && item.type.startsWith("image/"))) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          setDragging(false);
          if (!canAttachImage || disabled) return;
          const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith("image/"));
          if (file) {
            e.preventDefault();
            void attachFile(file);
          }
        }}
      >
        {canAttachImage && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void attachFile(file);
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              aria-label="Attach image"
              title="Attach image"
              className="shrink-0 text-muted-foreground hover:text-foreground"
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus className="size-4" />
            </Button>
          </>
        )}
        <textarea
          ref={ref}
          value={value}
          rows={1}
          maxLength={8000}
          aria-label="Message"
          placeholder="Write a message… use @ to mention someone"
          className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-hidden placeholder:text-muted-foreground"
          onChange={(e) => {
            setValue(e.target.value);
            setCaret(e.target.selectionStart);
            setActive(0);
            setDismissed(false);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            if (!canAttachImage || disabled) return;
            const item = Array.from(e.clipboardData.items).find((i) => i.kind === "file" && i.type.startsWith("image/"));
            const file = item?.getAsFile();
            if (file) {
              e.preventDefault();
              void attachFile(file);
            }
          }}
          onKeyDown={(e) => {
            if (suggestions.length > 0) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => (a + (e.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                const choice = suggestions[active];
                if (choice) {
                  e.preventDefault();
                  pick(choice);
                  return;
                }
              }
              if (e.key === "Escape") {
                setDismissed(true);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        {running && canStop && (
          <Button type="button" variant="outline" size="sm" onClick={onStop} title="Stop: no more agents answer this message" className="shrink-0 gap-1.5">
            <Square className="size-3 fill-current" /> Stop
          </Button>
        )}
        <Button type="button" size="icon" onClick={submit} disabled={disabled || (!value.trim() && !pendingImage)} aria-label="Send message" title="Send (Enter)" className="shrink-0">
          <SendHorizontal className="size-4" />
        </Button>
      </div>
    </div>
  );
}
