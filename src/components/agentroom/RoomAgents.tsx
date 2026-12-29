import { agentDisplayStatus } from "@/lib/grokbot-status";
import { useId, useMemo } from "react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";
import { agentsQuery, membersQuery } from "@/lib/queries";
import { reorderRoomAgents } from "@/lib/rooms.functions";
import { byRoomOrder } from "@/lib/turns";
import { cn } from "@/lib/utils";
import { ParticipantAvatar } from "./Avatar";
import { RoleBadge, StatusBadge } from "./bits";
import { useShell } from "./shell-context";

type Member = Tables<"room_members">;
type Agent = Tables<"agents">;

function RoomAgentRow({ member, agent }: { member: Member; agent: Agent | undefined }) {
  const shell = useShell();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging, isOver, index, activeIndex } = useSortable({ id: member.id });
  // Where the dragged agent would land: above this row when it comes from below, else under it.
  const dropEdge = isOver && !isDragging ? (activeIndex > index ? "before:top-0" : "before:bottom-0") : null;
  const identity = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <ParticipantAvatar value={member.avatar_url} name={member.display_name} role={member.role} className="size-6 text-[10px]" />
        <span className="truncate text-sm">{member.display_name}</span>
        <RoleBadge role={member.role} />
      </span>
      {agent && <StatusBadge status={agentDisplayStatus(agent)} />}
    </>
  );
  return (
    <div
      ref={setNodeRef}
      data-testid="room-agent"
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group relative rounded-md py-1.5 pl-0.5 pr-2 hover:bg-sidebar-accent",
        isDragging && "z-10 bg-sidebar-accent opacity-70 shadow-lg ring-1 ring-primary/50",
        dropEdge && "before:absolute before:inset-x-1 before:h-0.5 before:rounded-full before:bg-primary",
        dropEdge,
      )}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-0.5">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${member.display_name}`}
          title="Drag to change the room order"
          className="shrink-0 cursor-grab touch-none rounded p-0.5 text-muted-foreground/50 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring active:cursor-grabbing"
        >
          <GripVertical className="size-3.5" />
        </button>
        {agent ? (
          <button onClick={() => shell.openAgentDialog({ agent })} title={`Edit ${agent.name}`} className={agentDisplayStatus(agent).startsWith("missing_") ? "grid w-full grid-cols-[minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 text-left [&>span:last-child]:pl-8" : "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-left"}>
            {identity}
          </button>
        ) : (
          <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2">{identity}</div>
        )}
      </div>
      {agent && agent.connector === "mcp_remote" && agent.status !== "connected" && (
        <button onClick={() => shell.connectAgent(agent.id)} className="ml-5 mt-1 inline-flex items-center rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning transition-colors hover:bg-warning/20">
          Connect now
        </button>
      )}
    </div>
  );
}

/** The agents of the open room, in the saved room order; dragging a handle changes that order. */
export function RoomAgents({ roomId }: { roomId: string }) {
  const queryClient = useQueryClient();
  const dndId = useId();
  const { data: members } = useQuery(membersQuery(roomId));
  const { data: agents } = useSuspenseQuery(agentsQuery());
  const ordered = useMemo(() => byRoomOrder((members ?? []).filter((m) => m.kind !== "user")), [members]);
  const save = useServerFn(reorderRoomAgents);
  const key = membersQuery(roomId).queryKey;
  const reorder = useMutation({
    mutationFn: (memberIds: string[]) => save({ data: { roomId, memberIds } }),
    onMutate: async (memberIds) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      const position = new Map(memberIds.map((id, i) => [id, i]));
      queryClient.setQueryData(key, (current) =>
        current?.map((m) => {
          const next = position.get(m.id);
          return next === undefined ? m : { ...m, sort_order: next };
        }),
      );
      return { previous };
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      toast.error("The new agent order could not be saved, so it was put back.");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["members", roomId] }),
  });
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const ids = ordered.map((m) => m.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    reorder.mutate(arrayMove(ids, from, to));
  }

  if (!members) return null;
  if (ordered.length === 0) return <p className="px-2 py-2 text-sm text-muted-foreground">No agents in this room yet.</p>;
  return (
    <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd}>
      <SortableContext items={ordered.map((m) => m.id)} strategy={verticalListSortingStrategy}>
        <div className="space-y-0.5">
          {ordered.map((member) => (
            <RoomAgentRow key={member.id} member={member} agent={agents.find((a) => a.id === member.agent_id)} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}
