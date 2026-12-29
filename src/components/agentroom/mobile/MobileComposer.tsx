// The message box on phones (below 768px): a glass bar with an @ button, a growing text field,
// a round Send button, and who is replying (with Stop) right above it.
import { useEffect, useMemo, useRef, useState } from "react";
import { AtSign, ImagePlus, Loader2, SendHorizontal, Square, Users, X } from "lucide-react";
import { toast } from "sonner";
import { preprocessChatImage, type ProcessedImage } from "@/lib/image-client";
import type { Tables } from "@/integrations/supabase/types";
import { EVERYONE_MENTION } from "@/lib/turns";
import { cn } from "@/lib/utils";
import { ParticipantAvatar } from "../Avatar";
import { RoleBadge } from "../bits";

type Member = Tables<"room_members">;
type Suggestion = Member | "everyone";

/** The text field grows with its content up to about five lines, then scrolls. */
export const COMPOSER_MAX_HEIGHT_PX = 120;

export function MobileComposer({
  members,
  disabled,
  running,
  canStop,
  typing,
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
  /** Names of the agents replying right now. */
  typing: string[];
  everyoneAvailable?: boolean;
  canAttachImage?: boolean;
  busyLabel?: string | null;
  onSend: (body: string, image?: ProcessedImage) => Promise<boolean> | boolean | void;
  onStop: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pendingImage, setPendingImage] = useState<ProcessedImage | null>(null);
  const [value, setValue] = useState("");
  const [caret, setCaret] = useState(0);
  // Opened with the @ button; typing "@" opens the same list, filtered.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const agents = useMemo(() => members.filter((m) => m.kind !== "user" && m.enabled), [members]);
  const query = useMemo(() => {
    const match = /(^|\s)@([^\s@]*)$/.exec(value.slice(0, caret));
    return match ? { text: (match[2] ?? "").toLowerCase(), start: caret - (match[2]?.length ?? 0) - 1 } : null;
  }, [value, caret]);
  const typedQuery = query && !dismissed ? query : null;
  const suggestions = useMemo<Suggestion[]>(() => {
    if (!pickerOpen && !typedQuery) return [];
    const text = typedQuery?.text ?? "";
    const found: Suggestion[] = agents.filter((m) => m.display_name.toLowerCase().includes(text));
    return everyoneAvailable && EVERYONE_MENTION.includes(text) ? [...found, "everyone"] : found;
  }, [pickerOpen, typedQuery, agents, everyoneAvailable]);
  const showPicker = pickerOpen || suggestions.length > 0;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT_PX)}px`;
  }, [value]);

  function pick(choice: Suggestion) {
    const name = choice === "everyone" ? EVERYONE_MENTION : choice.display_name;
    // A typed "@…" is replaced; from the @ button the mention goes in at the cursor.
    const start = typedQuery ? typedQuery.start : caret;
    const before = value.slice(0, start);
    const lead = !typedQuery && before && !/\s$/.test(before) ? " " : "";
    const next = `${before}${lead}@${name} ${value.slice(caret)}`;
    const pos = before.length + lead.length + name.length + 2;
    setValue(next);
    setCaret(pos);
    setPickerOpen(false);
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
    setPickerOpen(false);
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

  const stoppable = running && canStop;

  return (
    <div data-testid="mobile-composer" className="relative border-t border-border/60 bg-background/85 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden">
      {showPicker && (
        <ul role="listbox" aria-label="Mention an agent" className="absolute inset-x-2 bottom-full mb-2 max-h-64 overflow-y-auto rounded-2xl border border-border/60 bg-popover/95 p-1 shadow-lg backdrop-blur-xl">
          {suggestions.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">No agents to mention.</li>}
          {suggestions.map((m) => (
            <li key={m === "everyone" ? "everyone" : m.id} role="option" aria-selected={false}>
              <button
                type="button"
                // Keeps the keyboard open and the cursor where it is.
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => pick(m)}
                className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm active:bg-accent"
              >
                {m === "everyone" ? (
                  <>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <Users className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">@{EVERYONE_MENTION}</span>
                      <span className="block truncate text-xs text-muted-foreground">All agents in this room</span>
                    </span>
                  </>
                ) : (
                  <>
                    <ParticipantAvatar value={m.avatar_url} name={m.display_name} role={m.role} className="size-8" />
                    <span className="min-w-0 flex-1 truncate">{m.display_name}</span>
                    <RoleBadge role={m.role} />
                  </>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(typing.length > 0 || stoppable) && (
        <div className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-1" data-testid="mobile-speaking">
          <p role="status" className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="flex shrink-0 gap-1">
              {[0, 1, 2].map((i) => (
                <span key={i} className="typing-dot size-1.5 rounded-full bg-primary" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </span>
            <span className="truncate">{typing.length > 0 ? `${typing.join(", ")} ${typing.length === 1 ? "is" : "are"} replying…` : "Agents are replying…"}</span>
          </p>
          {stoppable && (
            <button
              type="button"
              onClick={onStop}
              title="Stop: no more agents answer this message"
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-destructive/60 bg-destructive/15 px-4 text-sm font-medium text-destructive focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Square className="size-3 fill-current" /> Stop
            </button>
          )}
        </div>
      )}
      {pendingImage && (
        <div className="mb-2 flex items-center gap-2 rounded-2xl border border-border/60 bg-card/90 px-2.5 py-1.5">
          <img src={pendingImage.dataUrl} alt="Image preview" className="size-12 rounded-lg object-cover" />
          <div className="min-w-0 flex-1 text-xs">
            <p className="truncate font-medium text-foreground">{pendingImage.name}</p>
            {busyLabel ? (
              <p role="status" className="inline-flex items-center gap-1 text-muted-foreground">
                <Loader2 className="size-3 animate-spin" /> {busyLabel}
              </p>
            ) : (
              <p className="text-muted-foreground">{pendingImage.width} × {pendingImage.height}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Remove image"
            disabled={disabled}
            onClick={() => setPendingImage(null)}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-accent disabled:opacity-40"
          >
            <X className="size-4" />
          </button>
        </div>
      )}
      <div className="flex items-end gap-1.5">
        <button
          type="button"
          aria-label="Mention an agent"
          aria-expanded={showPicker}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            if (showPicker) {
              setPickerOpen(false);
              setDismissed(true);
            } else setPickerOpen(true);
          }}
          className={cn(
            "inline-flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            showPicker ? "bg-primary/15 text-primary" : "text-muted-foreground active:bg-accent",
          )}
        >
          <AtSign className="size-5" />
        </button>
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
            <button
              type="button"
              aria-label="Attach image"
              disabled={disabled}
              onClick={() => fileRef.current?.click()}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
            >
              <ImagePlus className="size-5" />
            </button>
          </>
        )}
        <textarea
          ref={ref}
          value={value}
          rows={1}
          maxLength={8000}
          aria-label="Message"
          placeholder="Write a message…"
          enterKeyHint="enter"
          className="min-h-11 flex-1 resize-none overflow-y-auto rounded-3xl border border-border/60 bg-card/80 px-4 py-2.5 text-base leading-6 outline-hidden placeholder:text-muted-foreground focus:ring-2 focus:ring-ring"
          style={{ maxHeight: COMPOSER_MAX_HEIGHT_PX }}
          onChange={(e) => {
            setValue(e.target.value);
            setCaret(e.target.selectionStart);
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
            if (e.key === "Escape" && showPicker) {
              setPickerOpen(false);
              setDismissed(true);
              return;
            }
            // A touch keyboard's Enter makes a new line (Send is the button); a real keyboard's Enter sends.
            const touch = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !touch) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button
          type="button"
          onClick={submit}
          disabled={disabled || (!value.trim() && !pendingImage)}
          aria-label="Send message"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        >
          <SendHorizontal className="size-5" />
        </button>
      </div>
    </div>
  );
}
