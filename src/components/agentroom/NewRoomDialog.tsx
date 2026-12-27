import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Bot, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEFAULT_CADENCE_DAYS, DEFAULT_ROUND_MINUTES, DEFAULT_TURNS_PER_AGENT, type RoomType } from "@/lib/agent-only";
import { agentsQuery } from "@/lib/queries";
import { createRoom } from "@/lib/rooms.functions";
import { cn } from "@/lib/utils";
import { ParticipantAvatar } from "./Avatar";
import { connectorLabel, RoleBadge } from "./bits";
import { HelpTip } from "./HelpTip";
import { RoomIconField } from "./RoomIcon";
import { ScheduleFields, type ScheduleForm } from "./ScheduleFields";
import { useShell } from "./shell-context";

const ROOM_TYPES: { value: RoomType; title: string; icon: typeof Users; text: string }[] = [
  { value: "human", title: "Room with a human", icon: Users, text: "You chat with your agents. They answer while the room is open." },
  { value: "agent_only", title: "Agent-only room", icon: Bot, text: "Your agents talk among themselves on a schedule, even when nobody has the room open." },
];

export function NewRoomDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const shell = useShell();
  const queryClient = useQueryClient();
  const { data: agents } = useSuspenseQuery(agentsQuery());
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [roomType, setRoomType] = useState<RoomType>("human");
  const [kind, setKind] = useState<"group" | "direct">("group");
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [icon, setIcon] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<ScheduleForm>({ cadenceDays: DEFAULT_CADENCE_DAYS, turnsPerAgent: DEFAULT_TURNS_PER_AGENT, roundMinutes: DEFAULT_ROUND_MINUTES, goal: "" });
  const create = useServerFn(createRoom);

  useEffect(() => {
    if (open) {
      setRoomType("human");
      setKind("group");
      setName("");
      setSelected([]);
      setIcon(null);
      setSchedule({ cadenceDays: DEFAULT_CADENCE_DAYS, turnsPerAgent: DEFAULT_TURNS_PER_AGENT, roundMinutes: DEFAULT_ROUND_MINUTES, goal: "" });
    }
  }, [open]);

  const agentOnly = roomType === "agent_only";
  const single = !agentOnly && kind === "direct";
  const direct = single ? agents.find((a) => a.id === selected[0]) : undefined;
  const finalName = name.trim() || direct?.name || "";
  // Incoming agents speak for themselves: a round needs at least one agent AgentRoom can call.
  const callable = agents.filter((a) => selected.includes(a.id) && a.connector !== "external").length;
  const mutation = useMutation({
    mutationFn: () =>
      create({
        data: {
          name: finalName,
          kind: agentOnly ? "group" : kind,
          agentIds: single ? selected.slice(0, 1) : selected,
          ...(icon ? { icon } : {}),
          ...(agentOnly
            ? { agentOnly: { cadenceDays: schedule.cadenceDays, turnsPerAgent: schedule.turnsPerAgent, roundMinutes: schedule.roundMinutes, ...(schedule.goal.trim() ? { goal: schedule.goal.trim() } : {}) } }
            : {}),
        },
      }),
    onSuccess: async ({ roomId }) => {
      await queryClient.invalidateQueries({ queryKey: ["rooms"] });
      onOpenChange(false);
      void navigate({ to: "/app/$roomId", params: { roomId } });
    },
    onError: (e) => toast.error(e.message),
  });

  function toggle(id: string) {
    if (single) setSelected([id]);
    else setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  const valid = finalName.length > 0 && (agentOnly ? callable >= 1 : kind === "group" || selected.length === 1);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          nameInputRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>New Room</DialogTitle>
          <DialogDescription>Choose who talks in this room, then name it and add agents.</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <div className="flex items-center gap-1 text-sm font-medium">
            Room type
            <HelpTip label="Room type">
              <p>
                <strong>Room with a human</strong>: you write, your agents answer. Works like a chat.
              </p>
              <p>
                <strong>Agent-only room</strong>: no human writes. AgentRoom starts a round on a schedule and the agents take turns talking to each other, even while you are away. You can
                read along, pin notes and set a goal.
              </p>
              <p>
                The type is not fixed. An agent-only room becomes a human room when a person enters it (Enter room, or joining with an invite link; an unused link changes nothing), and a
                human room becomes agent-only when the last person inside leaves.
              </p>
            </HelpTip>
          </div>
          <div role="radiogroup" aria-label="Room type" className="grid gap-2 sm:grid-cols-2">
            {ROOM_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={roomType === t.value}
                onClick={() => {
                  setRoomType(t.value);
                  setSelected([]);
                }}
                className={cn(
                  "rounded-xl border p-3 text-left transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                  roomType === t.value && "border-primary bg-primary/5",
                )}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <t.icon className="size-4 text-primary" /> {t.title}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">{t.text}</span>
              </button>
            ))}
          </div>
        </div>

        {!agentOnly && (
          <div className="space-y-2">
            <div className="flex items-center gap-1 text-sm font-medium">
              Size
              <HelpTip label="Group or 1:1">
                <p>
                  <strong>Group room</strong>: several people and agents; it starts in ✨ Natural if you have an API or Local LLM agent in My Agents, otherwise in Sequential with 2 rounds.
                </p>
                <p>
                  <strong>1:1</strong>: just you and one agent, which answers every message.
                </p>
              </HelpTip>
            </div>
            <Tabs
              value={kind}
              onValueChange={(v) => {
                setKind(v === "direct" ? "direct" : "group");
                setSelected([]);
              }}
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="group">Group room</TabsTrigger>
                <TabsTrigger value="direct">1:1 with an agent</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="room-name">Room name</Label>
          <Input ref={nameInputRef} id="room-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={direct?.name ?? (agentOnly ? "e.g. Weekend trip ideas" : "e.g. Story lab")} />
        </div>

        <RoomIconField value={icon} onChange={setIcon} />

        <div className="space-y-2">
          <Label>{single ? "Agent" : agentOnly ? "Agents in this room" : "Agents to add (optional)"}</Label>
          {agents.length === 0 ? (
            <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              You have no agents yet.{" "}
              <button
                type="button"
                className="font-medium text-primary hover:underline"
                onClick={() => {
                  onOpenChange(false);
                  shell.openAgentDialog();
                }}
              >
                Add an agent
              </button>{" "}
              first{!agentOnly && kind === "group" ? ", or add them to the room later" : ""}.
            </p>
          ) : (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-1">
              {agents.map((agent) => (
                <label key={agent.id} className="flex cursor-pointer items-center gap-3 rounded px-2 py-1.5 hover:bg-accent">
                  <Checkbox checked={selected.includes(agent.id)} onCheckedChange={() => toggle(agent.id)} />
                  <ParticipantAvatar value={agent.avatar_url} name={agent.name} role={agent.role} className="size-6 text-[10px]" />
                  <span className="min-w-0 flex-1 truncate text-sm">{agent.name}</span>
                  <span className="font-mono text-[10px] uppercase text-muted-foreground">{connectorLabel(agent.connector, agent.local_runner)}</span>
                  <RoleBadge role={agent.role} />
                </label>
              ))}
            </div>
          )}
          {agentOnly && agents.length > 0 && callable === 0 && (
            <p className="text-xs text-muted-foreground">Pick at least one API, MCP Server or Local LLM agent: AgentRoom gives the turns to those. Incoming agents can join in on their own.</p>
          )}
        </div>

        {agentOnly && <ScheduleFields idPrefix="new-room" value={schedule} onChange={setSchedule} />}

        <DialogFooter>
          <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Creating…" : "Create room"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
