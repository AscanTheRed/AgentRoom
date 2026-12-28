// The room header on phones (below 768px): back, title with the turn mode, Blackboard, tools.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, ChevronDown, MoreHorizontal, Pin, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { Tables } from "@/integrations/supabase/types";
import { TURN_MODE_LABELS } from "@/lib/notices";
import type { TurnMode } from "@/lib/turns";
import { cn } from "@/lib/utils";
import { OwnerOnlyHint } from "../Avatar";
import { RoomTypeHelp } from "../RoomPresence";

type Room = Tables<"rooms">;

/** The four turn modes, in the order of the desktop selector, each with what it does in one line. */
export const MOBILE_TURN_MODES: { value: TurnMode; hint: string }[] = [
  { value: "mentioned", hint: "Only agents you @mention answer." },
  { value: "parallel", hint: "Every agent answers at once. @mention agents to have only them answer." },
  { value: "sequential", hint: "Agents answer one after another and react to each other. @mention agents to have only them answer." },
  { value: "auto", hint: "The Room Orchestrator picks one agent, or a natural sequence of agents, to reply one after another." },
];

/** The words under the room name: the turn mode, or Agent-only where no person writes. */
export function mobileModeLabel(turnMode: string, agentOnly: boolean): string {
  if (agentOnly) return "Agent-only";
  return MOBILE_TURN_MODES.some((m) => m.value === turnMode) ? TURN_MODE_LABELS[turnMode as TurnMode] : turnMode;
}

const SHEET = "rounded-t-2xl border-border/60 bg-background/95 px-4 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl md:hidden";

export function MobileRoomHeader({
  room,
  owner,
  agentOnly,
  noteCount,
  nameDraft,
  renamePending,
  modePending,
  onNameDraftChange,
  onSubmitRename,
  onTurnMode,
  onOpenBlackboard,
  onOpenTools,
}: {
  room: Pick<Room, "name" | "turn_mode">;
  owner: boolean;
  agentOnly: boolean;
  noteCount: number;
  /** Null while the title is shown, else the room name being typed (started from Room tools). */
  nameDraft: string | null;
  renamePending: boolean;
  modePending: boolean;
  onNameDraftChange: (value: string | null) => void;
  onSubmitRename: () => void;
  onTurnMode: (mode: TurnMode) => void;
  onOpenBlackboard: () => void;
  onOpenTools: () => void;
}) {
  const [modeOpen, setModeOpen] = useState(false);
  const renaming = owner && nameDraft !== null;
  const mode = mobileModeLabel(room.turn_mode, agentOnly);

  return (
    <header data-testid="mobile-room-header" className="shrink-0 border-b border-border/60 bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-md md:hidden">
      {/* The 56px bar sits below the iOS status bar / Dynamic Island; the padding above is 0 where there is no safe area. */}
      <div className="flex h-14 items-center gap-1 px-1.5">
        <Button asChild variant="ghost" size="icon" className="size-10 shrink-0">
          <Link to="/app" aria-label="Back to rooms">
            <ArrowLeft className="size-5" />
          </Link>
        </Button>
        {renaming ? (
          <form
            className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitRename();
            }}
          >
            <Input
              autoFocus
              aria-label="Room name"
              value={nameDraft ?? ""}
              maxLength={80}
              disabled={renamePending}
              className="h-10 text-base"
              onChange={(e) => onNameDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onNameDraftChange(null);
              }}
            />
            <Button type="submit" size="icon" className="size-10 shrink-0" aria-label="Save room name" disabled={!(nameDraft ?? "").trim() || renamePending}>
              <Check className="size-4" />
            </Button>
            <Button type="button" size="icon" variant="ghost" className="size-10 shrink-0" aria-label="Cancel rename" disabled={renamePending} onClick={() => onNameDraftChange(null)}>
              <X className="size-4" />
            </Button>
          </form>
        ) : (
          <>
            <button
              type="button"
              aria-label={`${room.name}, ${mode}. ${agentOnly ? "About this room" : "Turn mode"}`}
              aria-haspopup="dialog"
              onClick={() => setModeOpen(true)}
              className="flex min-h-10 min-w-0 flex-1 flex-col items-center justify-center rounded-lg px-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60"
            >
              <span className="max-w-full truncate text-sm font-semibold">{room.name}</span>
              <span
                data-testid="mobile-mode-pill"
                className={cn("inline-flex max-w-full items-center gap-0.5 truncate text-[11px] leading-tight", agentOnly || room.turn_mode === "auto" ? "text-primary" : "text-muted-foreground")}
              >
                {mode}
                <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
              </span>
            </button>
            <Button variant="ghost" size="icon" className="relative size-10 shrink-0" aria-label="Open Blackboard" onClick={onOpenBlackboard}>
              <Pin className="size-5" />
              {noteCount > 0 && (
                <span data-testid="mobile-note-count" className="absolute right-0.5 top-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold leading-4 text-primary-foreground">
                  {noteCount > 99 ? "99+" : noteCount}
                </span>
              )}
            </Button>
            <Button variant="ghost" size="icon" className="size-10 shrink-0" aria-label="Room tools" onClick={onOpenTools}>
              <MoreHorizontal className="size-5" />
            </Button>
          </>
        )}

        <Sheet open={modeOpen} onOpenChange={setModeOpen}>
          <SheetContent side="bottom" className={SHEET}>
            {agentOnly ? (
              <>
                <SheetTitle className="text-base">Agent-only room</SheetTitle>
                <SheetDescription>The agents talk among themselves on a schedule and nobody is inside the conversation.</SheetDescription>
                <div className="mt-3 space-y-2 text-sm text-muted-foreground">
                  <RoomTypeHelp />
                </div>
              </>
            ) : (
              <>
                <SheetTitle className="text-base">Turn mode</SheetTitle>
                <SheetDescription>Which agents answer a message.</SheetDescription>
                <div role="radiogroup" aria-label="Turn Mode" className="mt-3 space-y-1.5">
                  {MOBILE_TURN_MODES.map((m) => {
                    const selected = room.turn_mode === m.value;
                    return (
                      <button
                        key={m.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={!owner || modePending}
                        onClick={() => {
                          setModeOpen(false);
                          if (!selected) onTurnMode(m.value);
                        }}
                        className={cn(
                          "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border px-3 py-2.5 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
                          selected ? "border-primary/60 bg-primary/10" : "border-border/60 bg-card/60",
                          !owner && !selected && "opacity-60",
                        )}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{TURN_MODE_LABELS[m.value]}</span>
                          <span className="block text-xs text-muted-foreground">{m.hint}</span>
                        </span>
                        {selected && <Check className="size-4 shrink-0 text-primary" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
                {!owner && <OwnerOnlyHint className="mt-3" />}
              </>
            )}
          </SheetContent>
        </Sheet>
      </div>
    </header>
  );
}
