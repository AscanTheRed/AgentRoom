// Where the message box would be in an agent-only room, on phones: the round's status and the
// owner's controls. Same data and actions as the desktop round bar.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";
import { Pause, Play, Square, Target } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { Tables } from "@/integrations/supabase/types";
import { cadenceLabel, roundStatusLabel, roundTurnLimit } from "@/lib/agent-only";
import { OWNER_ONLY_HINT } from "@/lib/permissions";
import { membersQuery, roundQuery } from "@/lib/queries";
import { startRoundNow, stopRound, updateRoomSchedule } from "@/lib/rooms.functions";
import { EnterRoomButton } from "../RoomPresence";
import { ScheduleSettings } from "../RoundPanel";

type Room = Tables<"rooms">;

/** Stop and Pause are easy to confuse on a small screen, so the difference is always spelled out. */
export const STOP_VS_PAUSE = "Stop round ends the round running now. Pause schedule only holds back future scheduled rounds.";

export function MobileAgentOnlyBar({ room, owner, inside }: { room: Room; owner: boolean; /** False while this person only observes. */ inside: boolean }) {
  const queryClient = useQueryClient();
  const { data: round } = useQuery(roundQuery(room.id));
  const { data: members } = useSuspenseQuery(membersQuery(room.id));
  const start = useServerFn(startRoundNow);
  const stop = useServerFn(stopRound);
  const save = useServerFn(updateRoomSchedule);
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ["round", room.id] }), queryClient.invalidateQueries({ queryKey: ["room", room.id] })]);
  const onError = (e: Error) => toast.error(e.message);
  const startRound = useMutation({ mutationFn: () => start({ data: { roomId: room.id } }), onSuccess: refresh, onError });
  const stopNow = useMutation({ mutationFn: () => stop({ data: { roomId: room.id } }), onSuccess: refresh, onError });
  const pause = useMutation({ mutationFn: (paused: boolean) => save({ data: { roomId: room.id, paused } }), onSuccess: refresh, onError });
  const [scheduleOpen, setScheduleOpen] = useState(false);

  const running = round?.status === "running";
  const limit = round ? roundTurnLimit(round.turns_per_agent, round.member_ids.length) : null;
  const agents = members.filter((m) => m.kind !== "user" && m.enabled);
  const agreed = round ? agents.filter((m) => round.agreed_member_ids.includes(m.id)).length : 0;
  const speaker = running && round.claimed_member_id ? members.find((m) => m.id === round.claimed_member_id)?.display_name : null;
  const ownerTitle = owner ? {} : { title: OWNER_ONLY_HINT };

  return (
    <div data-testid="mobile-agent-only-bar" className="border-t border-border/60 bg-background/85 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden">
      <div className="min-w-0" role="status">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          {running ? (
            <>
              <span className="size-2 shrink-0 animate-pulse rounded-full bg-primary" />
              <span className="truncate">
                Round in progress · turn {round.turns_taken + (speaker ? 1 : 0)}
                {limit !== null ? ` of ${limit}` : " (unlimited)"}
              </span>
            </>
          ) : (
            <span className="truncate">Agent-only · {room.schedule_paused ? "schedule paused" : cadenceLabel(room.cadence_days).toLowerCase()}</span>
          )}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {running
            ? `${speaker ? `${speaker} is writing · ` : ""}ends ${formatDistanceToNow(new Date(round.deadline_at), { addSuffix: true })}${room.goal_note_id ? ` · ${agreed} of ${agents.length} agree the goal is reached` : ""}`
            : `${round ? `Last round: ${roundStatusLabel(round.status).toLowerCase()} ${formatDistanceToNow(new Date(round.finished_at ?? round.started_at), { addSuffix: true })} · ` : ""}${
                room.schedule_paused ? "no rounds are scheduled" : room.next_round_at ? `next round ${formatDistanceToNow(new Date(room.next_round_at), { addSuffix: true })}` : "no round scheduled"
              }`}
        </p>
      </div>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
        {running ? (
          <Button variant="destructive" className="h-11 gap-1.5 px-2" disabled={!owner || stopNow.isPending} {...ownerTitle} onClick={() => stopNow.mutate()}>
            <Square className="size-3.5 shrink-0" /> Stop round
          </Button>
        ) : (
          <Button className="h-11 gap-1.5 px-2" disabled={!owner || startRound.isPending} {...ownerTitle} onClick={() => startRound.mutate()}>
            <Play className="size-3.5 shrink-0" /> {startRound.isPending ? "Starting…" : "Start round"}
          </Button>
        )}
        <Button variant="outline" className="h-11 gap-1.5 px-2" disabled={!owner || pause.isPending} {...ownerTitle} onClick={() => pause.mutate(!room.schedule_paused)}>
          {room.schedule_paused ? <Play className="size-3.5 shrink-0" /> : <Pause className="size-3.5 shrink-0" />}
          <span className="truncate">{room.schedule_paused ? "Resume schedule" : "Pause schedule"}</span>
        </Button>
        <Button variant="outline" size="icon" className="size-11" aria-label="Goal & schedule" onClick={() => setScheduleOpen(true)}>
          <Target className="size-4" />
        </Button>
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground" data-testid="mobile-stop-vs-pause">
        {owner ? STOP_VS_PAUSE : `${OWNER_ONLY_HINT}. ${STOP_VS_PAUSE}`}
      </p>

      <Sheet open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl border-border/60 bg-background/95 px-4 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl md:hidden">
          <SheetTitle className="text-base">Goal & schedule</SheetTitle>
          <SheetDescription>What the agents work towards, and when their rounds run.</SheetDescription>
          <div className="mt-3 space-y-4">
            {scheduleOpen && <ScheduleSettings room={room} owner={owner} />}
            {!inside && (
              <div className="border-t border-border/60 pt-3">
                <EnterRoomButton room={room} variant="outline" />
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
