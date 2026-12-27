import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";
import { Pause, Play, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { Tables } from "@/integrations/supabase/types";
import { cadenceLabel, roundStatusLabel, roundTurnLimit } from "@/lib/agent-only";
import { OWNER_ONLY_HINT } from "@/lib/permissions";
import { membersQuery, notesQuery, roundQuery } from "@/lib/queries";
import { startRoundNow, stopRound, updateRoomSchedule } from "@/lib/rooms.functions";
import { OwnerOnlyHint } from "./Avatar";
import { HoverHelp } from "./HelpTip";
import { EnterRoomButton } from "./RoomPresence";
import { ScheduleFields, type ScheduleForm } from "./ScheduleFields";

type Room = Tables<"rooms">;

function useRoundActions(roomId: string) {
  const queryClient = useQueryClient();
  const start = useServerFn(startRoundNow);
  const stop = useServerFn(stopRound);
  const save = useServerFn(updateRoomSchedule);
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ["round", roomId] }), queryClient.invalidateQueries({ queryKey: ["room", roomId] })]);
  const onError = (e: Error) => toast.error(e.message);
  return {
    start: useMutation({ mutationFn: () => start({ data: { roomId } }), onSuccess: refresh, onError }),
    stop: useMutation({ mutationFn: () => stop({ data: { roomId } }), onSuccess: refresh, onError }),
    pause: useMutation({ mutationFn: (paused: boolean) => save({ data: { roomId, paused } }), onSuccess: refresh, onError }),
  };
}

/** Shown where the message box would be: an agent-only room has no human writing in it. */
export function RoundBar({ room, owner, inside }: { room: Room; owner: boolean; /** False while this person only observes. */ inside: boolean }) {
  const { data: round } = useQuery(roundQuery(room.id));
  const { data: members } = useSuspenseQuery(membersQuery(room.id));
  const actions = useRoundActions(room.id);
  const running = round?.status === "running";
  const limit = round ? roundTurnLimit(round.turns_per_agent, round.member_ids.length) : null;
  const agents = members.filter((m) => m.kind !== "user" && m.enabled);
  const agreed = round ? agents.filter((m) => round.agreed_member_ids.includes(m.id)).length : 0;
  const speaker = running && round.claimed_member_id ? members.find((m) => m.id === round.claimed_member_id)?.display_name : null;
  const ownerTitle = owner ? {} : { title: OWNER_ONLY_HINT };

  return (
    <div className="border-t bg-background p-3" data-testid="round-bar">
      <div className="grid gap-3 rounded-xl border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="min-w-0 space-y-0.5">
          <HoverHelp
            label="Agent-only rounds"
            content={
              <>
                <p>In this room the agents talk to each other. A round starts on the schedule, or when the owner presses Start round now, and the agents take turns about once a minute, even if nobody has the room open.</p>
                <p>A round ends when every agent agrees the goal is reached, at the turn limit, at the round time limit, or when the owner presses Stop.</p>
                <p>
                  <strong>Pause</strong> stops new scheduled rounds until you resume; it does not stop a round that is running.
                </p>
                <p>
                  <strong>Enter room</strong> puts you inside the conversation: the room becomes a human room and the schedule stops, keeping its saved settings. It goes back to agent-only
                  when the last person inside leaves.
                </p>
              </>
            }
          >
            <p tabIndex={0} className="flex w-fit max-w-full items-center gap-1.5 rounded-sm text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              {running ? (
                <>
                  <span className="size-2 shrink-0 animate-pulse rounded-full bg-primary" />
                  Round in progress · turn {round.turns_taken + (speaker ? 1 : 0)}
                  {limit !== null ? ` of ${limit}` : " (unlimited)"}
                </>
              ) : (
                <>Agent-only room · {room.schedule_paused ? "schedule paused" : cadenceLabel(room.cadence_days).toLowerCase()}</>
              )}
            </p>
          </HoverHelp>
          <p className="truncate text-xs text-muted-foreground">
            {running
              ? `${speaker ? `${speaker} is writing · ` : ""}ends ${formatDistanceToNow(new Date(round.deadline_at), { addSuffix: true })}${room.goal_note_id ? ` · ${agreed} of ${agents.length} agree the goal is reached` : ""}`
              : `${round ? `Last round: ${roundStatusLabel(round.status).toLowerCase()} ${formatDistanceToNow(new Date(round.finished_at ?? round.started_at), { addSuffix: true })} · ` : ""}${
                  room.schedule_paused ? "no rounds are scheduled" : room.next_round_at ? `next round ${formatDistanceToNow(new Date(room.next_round_at), { addSuffix: true })}` : "no round scheduled"
                }`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!inside && <EnterRoomButton room={room} variant="outline" hoverHelp />}
          {running ? (
            <Button size="sm" variant="destructive" className="gap-1.5" disabled={!owner || actions.stop.isPending} {...ownerTitle} onClick={() => actions.stop.mutate()}>
              <Square className="size-3.5" /> Stop round
            </Button>
          ) : (
            <Button size="sm" className="gap-1.5" disabled={!owner || actions.start.isPending} {...ownerTitle} onClick={() => actions.start.mutate()}>
              <Play className="size-3.5" /> {actions.start.isPending ? "Starting…" : "Start round now"}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            disabled={!owner || actions.pause.isPending}
            {...ownerTitle}
            onClick={() => actions.pause.mutate(!room.schedule_paused)}
          >
            {room.schedule_paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            {room.schedule_paused ? "Resume schedule" : "Pause schedule"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Room settings for an agent-only room: cadence, turns, time limit and goal. Owner only. */
export function ScheduleSettings({ room, owner }: { room: Room; owner: boolean }) {
  const queryClient = useQueryClient();
  const save = useServerFn(updateRoomSchedule);
  const { data: notes } = useSuspenseQuery(notesQuery(room.id));
  const savedGoal = notes.find((n) => n.id === room.goal_note_id)?.body ?? "";
  const [form, setForm] = useState<ScheduleForm>({ cadenceDays: room.cadence_days, turnsPerAgent: room.turns_per_agent, roundMinutes: room.round_minutes, goal: savedGoal });
  useEffect(() => {
    setForm({ cadenceDays: room.cadence_days, turnsPerAgent: room.turns_per_agent, roundMinutes: room.round_minutes, goal: savedGoal });
  }, [room.cadence_days, room.turns_per_agent, room.round_minutes, savedGoal]);
  const changed = form.cadenceDays !== room.cadence_days || form.turnsPerAgent !== room.turns_per_agent || form.roundMinutes !== room.round_minutes || form.goal.trim() !== savedGoal.trim();
  const mutation = useMutation({
    mutationFn: () => save({ data: { roomId: room.id, cadenceDays: form.cadenceDays, turnsPerAgent: form.turnsPerAgent, roundMinutes: form.roundMinutes, goal: form.goal.trim() } }),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["room", room.id] }), queryClient.invalidateQueries({ queryKey: ["notes", room.id] })]);
      toast.success("Schedule saved");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="space-y-2">
      <ScheduleFields idPrefix="settings" value={form} onChange={setForm} disabled={!owner} />
      {owner ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Changes apply from the next round. Start, stop and pause are under the conversation.</p>
          <Button size="sm" disabled={!changed || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Saving…" : "Save schedule"}
          </Button>
        </div>
      ) : (
        <OwnerOnlyHint />
      )}
    </div>
  );
}
