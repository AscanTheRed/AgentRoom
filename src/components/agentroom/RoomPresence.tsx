// Who is inside a room's conversation: Enter room, Leave room, and the room-type badge.
// A room's type follows the people inside it; the rules are in src/lib/room-type.ts.
import { useEffect, useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LogIn, Repeat, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Tables } from "@/integrations/supabase/types";
import { membersQuery } from "@/lib/queries";
import { leaveScheduleDefaults, planLeave, scheduleSummary } from "@/lib/room-type";
import { enterRoom, removeMember } from "@/lib/rooms.functions";
import { MAX_ROUNDS_HINT } from "@/lib/turns";
import { cn } from "@/lib/utils";
import { HelpTip, HoverHelp } from "./HelpTip";
import { ScheduleFields, type ScheduleForm } from "./ScheduleFields";

type Room = Tables<"rooms">;
type Member = Tables<"room_members">;

function useRefreshRoom(roomId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["room", roomId] }),
      queryClient.invalidateQueries({ queryKey: ["members", roomId] }),
      queryClient.invalidateQueries({ queryKey: ["round", roomId] }),
      queryClient.invalidateQueries({ queryKey: ["run", roomId] }),
      queryClient.invalidateQueries({ queryKey: ["rooms"] }),
    ]);
}

/** The explanation shared by every tip about how a room changes type. */
export function RoomTypeHelp() {
  return (
    <>
      <p>A room's type follows who is inside the conversation, and switches on its own.</p>
      <p>
        <strong>Agent-only → human</strong>: when a person presses Enter room or joins with an invite link. The schedule stops and a running round ends; the saved cadence, turns, time limit
        and goal are kept. An invite link nobody has used changes nothing.
      </p>
      <p>
        <strong>Human → agent-only</strong>: when the last person inside leaves. While anyone else is still inside, it stays a human room. A room created as a human room asks for the
        cadence, turns per agent and round time limit; a room created as agent-only reuses its saved schedule without asking.
      </p>
    </>
  );
}

function RoomTypeExplanation({ agentOnly }: { agentOnly: boolean }) {
  return (
    <>
      <p>{agentOnly ? "Agent-only room: the agents talk among themselves on a schedule and nobody is inside the conversation." : "Room with a human: at least one person is inside the conversation and can write."}</p>
      <RoomTypeHelp />
    </>
  );
}

/** The room-header controls, shared by the Turn mode tooltip and the agent-only badge tooltip. */
export function RoomControlsHelp({ agentOnly }: { agentOnly: boolean }) {
  return (
    <>
      {!agentOnly && (
        <p>
          <strong>Turn mode</strong> (owner only) — Mentioned only: only agents you @mention answer. Parallel: every agent answers at once. Sequential: agents answer one after another
          and react to each other, for up to <strong>Max rounds</strong> ({MAX_ROUNDS_HINT.toLowerCase()}: in one round every agent speaks once). In Parallel and Sequential, if you @mention enabled agents, only those agents answer that message, and the room keeps its mode. ✨ Natural: on each message you send, the Room Orchestrator reads the
          conversation and picks one agent, or a natural sequence of agents, to reply one after another, keeping everyone involved over time. Agents you @mention always answer, and <strong>@everyone</strong> asks all enabled agents. ✨ Natural uses an API or Local LLM agent in the room or one of the room owner's API or Local LLM agents; under <strong>Room settings</strong> (the gear) the owner can choose which one as the <strong>Natural orchestrator</strong>. An agent from My Agents orchestrates silently without joining the chat.
        </p>
      )}
      <p>
        <strong>Summary</strong>: what was discussed, decided and still open, written on demand by an API agent. <strong>Download</strong>: the whole chat as a text file.
      </p>
      <p>
        <strong>Pin</strong>: show or hide the Blackboard. <strong>Gear</strong>: members, invite links, incoming agents and other room settings.
      </p>
      <p>
        <strong>Leave room</strong> is under Room settings → Members, with a confirmation. If you are the last person inside, the room becomes an agent-only room. The owner keeps the
        room and can enter again; an invited person loses access.
      </p>
    </>
  );
}

export function RoomTypeBadge({ room, className, hoverHelp = false }: { room: Room; className?: string; hoverHelp?: boolean }) {
  const agentOnly = room.room_type === "agent_only";
  const badge = (
    <span
      data-testid="room-type-badge"
      tabIndex={hoverHelp ? 0 : undefined}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-1 font-mono text-[10px] uppercase",
        agentOnly ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground",
        hoverHelp && "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {agentOnly ? <Repeat className="size-3" /> : <Users className="size-3" />}
      {agentOnly ? "Agent-only" : "Human"}
    </span>
  );
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      {hoverHelp ? (
        <HoverHelp
          label="Room type"
          side="bottom"
          content={
            <>
              <RoomTypeExplanation agentOnly={agentOnly} />
              {agentOnly && (
                <div className="mt-3 border-t border-border pt-2">
                  <p className="mb-1 font-medium text-foreground">Room controls</p>
                  <div className="space-y-1.5">
                    <RoomControlsHelp agentOnly />
                  </div>
                </div>
              )}
            </>
          }
        >
          {badge}
        </HoverHelp>
      ) : (
        <>
          {badge}
          <HelpTip label="Room type" side="bottom">
            <RoomTypeExplanation agentOnly={agentOnly} />
          </HelpTip>
        </>
      )}
    </span>
  );
}

/** Steps into the conversation. In an agent-only room this turns it into a human room. */
export function EnterRoomButton({ room, size = "sm", variant = "default", hoverHelp = false }: { room: Room; size?: "sm" | "default"; variant?: "default" | "outline"; hoverHelp?: boolean }) {
  const enter = useServerFn(enterRoom);
  const refresh = useRefreshRoom(room.id);
  const mutation = useMutation({
    mutationFn: () => enter({ data: { roomId: room.id } }),
    onSuccess: async ({ becameHuman }) => {
      await refresh();
      toast.success(becameHuman ? "You entered the room. It is now a human room and the agent-only schedule is stopped." : "You entered the room.");
    },
    onError: (e) => toast.error(e.message),
  });
  const button = (
    <Button size={size} variant={variant} className="gap-1.5" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
      <LogIn className="size-3.5" /> {mutation.isPending ? "Entering…" : "Enter room"}
    </Button>
  );
  const explanation = (
    <>
      <p>
        You can see and manage this room, but you are not inside its conversation. Enter room puts you inside so you can write.
        {room.room_type === "agent_only" ? " The room then becomes a human room: its schedule stops and a running round ends. The saved schedule and goal are kept for later." : ""}
      </p>
      <p>When the last person inside leaves again, the room goes back to agent-only.</p>
    </>
  );
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {hoverHelp ? (
        <HoverHelp label="Enter room" content={explanation}>
          <span tabIndex={mutation.isPending ? 0 : -1} className="inline-flex rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            {button}
          </span>
        </HoverHelp>
      ) : (
        <>
          {button}
          <HelpTip label="Enter room">{explanation}</HelpTip>
        </>
      )}
    </span>
  );
}

/** Shown where the message box would be for someone observing a human room. */
export function EnterRoomBar({ room }: { room: Room }) {
  return (
    <div className="border-t bg-background p-3" data-testid="enter-room-bar">
      <div className="grid gap-3 rounded-xl border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="min-w-0">
          <p className="text-sm font-medium">You are observing this room</p>
          <p className="text-xs text-muted-foreground">Other people are inside the conversation. Enter the room to write in it.</p>
        </div>
        <EnterRoomButton room={room} hoverHelp />
      </div>
    </div>
  );
}

/**
 * Confirms leaving the conversation (or removing a person). When this is the last person inside
 * a room that was created as a human room, it asks for the agent-only schedule first.
 */
export function LeaveRoomDialog({ room, member, selfUserId, onClose, onLeft }: { room: Room; member: Member | null; selfUserId: string; onClose: () => void; onLeft?: () => void }) {
  const { data: members } = useSuspenseQuery(membersQuery(room.id));
  const remove = useServerFn(removeMember);
  const refresh = useRefreshRoom(room.id);
  const [form, setForm] = useState<ScheduleForm>({ ...leaveScheduleDefaults(room), goal: "" });
  const memberId = member?.id ?? null;
  useEffect(() => {
    if (memberId) setForm({ ...leaveScheduleDefaults(room), goal: "" });
    // Reset only when the dialog opens for someone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  const isSelf = member?.user_id === selfUserId;
  const owner = isSelf && room.created_by === selfUserId;
  const plan = member ? planLeave({ room, members, memberId: member.id, now: new Date() }) : { outcome: "unchanged" as const };
  const needsSchedule = plan.outcome === "needs_schedule";
  const mutation = useMutation({
    mutationFn: () => {
      if (!member) throw new Error("Nobody to remove.");
      const agentOnly = { cadenceDays: form.cadenceDays, turnsPerAgent: form.turnsPerAgent, roundMinutes: form.roundMinutes };
      return remove({ data: { memberId: member.id, ...(needsSchedule ? { agentOnly } : {}) } });
    },
    onSuccess: async ({ left, becameAgentOnly }) => {
      onClose();
      if (left) onLeft?.();
      await refresh();
      const what = isSelf ? "You left the room." : `${member?.display_name ?? "Member"} was removed.`;
      toast.success(becameAgentOnly ? `${what} It is now an agent-only room.` : what);
    },
    onError: (e) => toast.error(e.message),
  });

  const who = isSelf ? "you are" : `${member?.display_name ?? "this person"} is`;
  return (
    <Dialog open={member !== null} onOpenChange={(next) => !next && !mutation.isPending && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
        onOpenAutoFocus={(e) => {
          const cadence = (e.currentTarget as HTMLElement).querySelector<HTMLElement>("#leave-cadence");
          if (cadence) {
            e.preventDefault();
            cadence.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{isSelf ? "Leave this room?" : `Remove ${member?.display_name ?? "member"}?`}</DialogTitle>
          <DialogDescription>
            {isSelf
              ? owner
                ? "You stay the owner: the room remains in your list, you can still manage it and re-enter at any time."
                : "You will no longer see this room. To come back you need a new invite link."
              : "They will no longer see this room. To come back they need a new invite link."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm" data-testid="leave-outcome" data-outcome={plan.outcome}>
          {plan.outcome === "stays_human" && <p>Other people are still inside, so this stays a human room.</p>}
          {plan.outcome === "unchanged" && <p>The room's type does not change.</p>}
          {plan.outcome === "to_agent_only" && (
            <p>
              No human will be inside, because {who} the last one. The room returns to <strong>agent-only</strong> mode with its saved schedule: {scheduleSummary(room)}.
            </p>
          )}
          {needsSchedule && (
            <>
              <p>
                No human will be inside, because {who} the last one. The room becomes an <strong>agent-only room</strong>: its agents will talk among themselves on a schedule. Choose that
                schedule:
              </p>
              <ScheduleFields idPrefix="leave" value={form} onChange={setForm} showGoal={false} />
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Working…" : isSelf ? (needsSchedule ? "Leave and start schedule" : "Leave room") : needsSchedule ? "Remove and start schedule" : "Remove"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
