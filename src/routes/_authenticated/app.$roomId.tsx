import { TURN_MODE_LABELS } from "@/lib/notices";
import { everyoneMentionAvailable, MAX_ROUNDS_HINT, mentionsEveryone, type TurnMode } from "@/lib/turns";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Download, FileText, Menu, Pencil, Pin, Settings, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { AtmosphereDialog } from "@/components/agentroom/AtmosphereDialog";
import { RouteError, RoomNotFound } from "@/components/agentroom/bits";
import { Blackboard } from "@/components/agentroom/Blackboard";
import { Composer } from "@/components/agentroom/Composer";
import { Hint, HoverHelp } from "@/components/agentroom/HelpTip";
import { MusicToggle } from "@/components/agentroom/MusicToggle";
import { MessageList } from "@/components/agentroom/MessageList";
import { MobileAgentOnlyBar } from "@/components/agentroom/mobile/MobileAgentOnlyBar";
import { MobileBlackboardSheet } from "@/components/agentroom/mobile/MobileBlackboardSheet";
import { MobileComposer } from "@/components/agentroom/mobile/MobileComposer";
import { MobileMessageList } from "@/components/agentroom/mobile/MobileMessageList";
import { MobileRoomHeader } from "@/components/agentroom/mobile/MobileRoomHeader";
import { MobileRoomToolsSheet } from "@/components/agentroom/mobile/MobileRoomToolsSheet";
import { RoomAtmosphere } from "@/components/agentroom/RoomAtmosphere";
import { EnterRoomBar, RoomControlsHelp, RoomTypeBadge } from "@/components/agentroom/RoomPresence";
import { RoomIcon } from "@/components/agentroom/RoomIcon";
import { NaturalUnavailableDialog } from "@/components/agentroom/NaturalUnavailableDialog";
import { RoomSettingsDialog } from "@/components/agentroom/RoomSettingsDialog";
import { RoundBar } from "@/components/agentroom/RoundPanel";
import { SummaryDialog } from "@/components/agentroom/SummaryDialog";
import { useShell } from "@/components/agentroom/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useAtmosphere } from "@/hooks/use-atmosphere";
import { useRoomMusic } from "@/hooks/use-room-music";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useRoomRealtime } from "@/hooks/use-realtime";
import { useLocalOrchestrator, useLocalTurns } from "@/hooks/use-local-llm";
import { useRoundDriver } from "@/hooks/use-round-driver";
import { useRunDriver } from "@/hooks/use-run-driver";
import { useVision } from "@/hooks/use-vision";
import type { ProcessedImage } from "@/lib/image-client";
import { messagesForAgent } from "@/lib/image-audience";
import { formatMessageWithImage } from "@/lib/vision";
import { recognitionSentence } from "@/lib/image-recognition";
import { isParticipantsCommand } from "@/lib/room-participants";
import { createBurstDebouncer, type BurstDebouncer } from "@/lib/burst-debounce";
import { supabase } from "@/integrations/supabase/client";
import { AUTO_NEEDS_API_AGENT } from "@/lib/auto-mode";
import { chatLogSlug, formatRoomChatLog, roomChatLogFilename } from "@/lib/chat-log";
import { deliverTextFile } from "@/lib/download";
import { isRoomOwner, OWNER_ONLY_HINT } from "@/lib/permissions";
import { atmosphereLabel } from "@/lib/room-atmospheres";
import { activeRunQuery, agentsQuery, fetchAllRoomMessages, membersQuery, messagesQuery, notesQuery, profileQuery, roomQuery, roundQuery } from "@/lib/queries";
import { openRoom, orchestrateRoom, resendRoomParticipants, sendMessage, stopRun, summarizeRoom, updateRoomSettings } from "@/lib/rooms.functions";
import { buildRoomSummaryPrompt, localRoomRecap, promptForCopy, summaryFilename } from "@/lib/summary";

export const Route = createFileRoute("/_authenticated/app/$roomId")({
  loader: async ({ context, params }) => {
    await context.queryClient.ensureQueryData(roomQuery(params.roomId));
    await Promise.all([
      context.queryClient.ensureQueryData(membersQuery(params.roomId)),
      context.queryClient.ensureQueryData(messagesQuery(params.roomId)),
      context.queryClient.ensureQueryData(notesQuery(params.roomId)),
    ]);
  },
  component: RoomPage,
  errorComponent: RouteError,
  notFoundComponent: RoomNotFound,
});

const TURN_MODE_VALUES: TurnMode[] = ["mentioned", "parallel", "sequential", "auto"];
const TURN_MODES = TURN_MODE_VALUES.map((value) => ({ value, label: TURN_MODE_LABELS[value] }));

function RoomPage() {
  const { roomId } = Route.useParams();
  const shell = useShell();
  const queryClient = useQueryClient();
  const wide = useMediaQuery("(min-width: 1024px)");
  // Phones (below 768px) get their own room presentation; tablet and desktop keep the original one.
  const isMobile = useMediaQuery("(max-width: 767px)");
  const { data: room } = useSuspenseQuery(roomQuery(roomId));
  const { data: members } = useSuspenseQuery(membersQuery(roomId));
  const { data: messages } = useSuspenseQuery(messagesQuery(roomId));
  const { data: profile } = useSuspenseQuery(profileQuery());
  const { data: run } = useQuery(activeRunQuery(roomId));
  const { data: notes } = useSuspenseQuery(notesQuery(roomId));
  const { data: agents } = useQuery(agentsQuery());
  const [toolsOpen, setToolsOpen] = useState(false);
  // The Blackboard side panel starts closed, and never follows the person into another room.
  const [boardOpen, setBoardOpen] = useState(false);
  useEffect(() => setBoardOpen(false), [roomId]);
  const [boardSheet, setBoardSheet] = useState(false);
  // Shown when ✨ Natural was picked but no API agent can orchestrate it.
  const [naturalBlocked, setNaturalBlocked] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  // The personal backdrop behind the messages: this browser only, never shared with the room.
  const [atmosphereOpen, setAtmosphereOpen] = useState(false);
  const atmosphere = useAtmosphere(profile.id, roomId);
  const activeAtmosphere = atmosphere.active;
  const music = useRoomMusic(profile.id, roomId, activeAtmosphere.theme);
  const agentOnly = room.room_type === "agent_only";
  const { data: round } = useQuery({ ...roundQuery(roomId), enabled: agentOnly });
  // While this agent-only room is open it also asks for the running round's turns, one request each.
  useRoundDriver(roomId, agentOnly && round?.status === "running" ? round.id : null);
  // Renaming from the header: null while the title is shown, else the name being typed.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  useRoomRealtime(roomId);

  const owner = isRoomOwner(room, profile.id);

  // Opening a room clears any agent run that died without finishing.
  const open = useServerFn(openRoom);
  useEffect(() => {
    open({ data: { roomId } }).catch(() => undefined);
  }, [open, roomId]);

  // While this room is open it asks for the agents' replies, one request per reply.
  useRunDriver(roomId, run && !run.cancel_requested ? run : null);
  // Local LLM agents ("Direct from this browser"): while agents are replying, this browser answers
  // the turns of the ones this person owns by asking the model on this PC.
  useLocalTurns(roomId, members, Boolean(run && !run.cancel_requested) || (agentOnly && round?.status === "running"));
  // ✨ Natural with a Local LLM orchestrator: this browser asks it who replies, before the run is planned.
  const pickSpeakers = useLocalOrchestrator(roomId, room.turn_mode);
  const vision = useVision({ roomId, ownerId: room.created_by, agents: agents ?? [], members });
  const [describingImage, setDescribingImage] = useState(false);

  const me = members.find((m) => m.user_id === profile.id) ?? null;
  const myMemberId = me?.id ?? null;
  // A member can see the room without being inside its conversation (the owner of an agent-only room).
  const inside = me?.in_room ?? false;
  const agentCount = members.filter((m) => m.kind !== "user").length;
  const roundSpeaker = agentOnly && round?.status === "running" ? round.claimed_member_id : null;
  const typing = useMemo(
    () =>
      roundSpeaker
        ? members.filter((m) => m.id === roundSpeaker).map((m) => m.display_name)
        : run && !run.cancel_requested
          ? members.filter((m) => run.active_member_ids.includes(m.id)).map((m) => m.display_name)
          : [],
    [run, members, roundSpeaker],
  );

  // Mark the room as read whenever new messages arrive while it is open.
  const messageCount = messages.length;
  useEffect(() => {
    if (!myMemberId) return;
    const timer = setTimeout(() => {
      void supabase
        .from("room_members")
        .update({ last_read_at: new Date().toISOString() })
        .eq("id", myMemberId)
        .then(() => queryClient.invalidateQueries({ queryKey: ["rooms"] }));
    }, 500);
    return () => clearTimeout(timer);
  }, [myMemberId, messageCount, queryClient]);

  const send = useServerFn(sendMessage);
  const resendParticipants = useServerFn(resendRoomParticipants);
  const orchestrate = useServerFn(orchestrateRoom);
  // Several quick messages ask the agents once, for the latest one: about 0.8 s after the person
  // stops, at most 2 s after the first. Every message is still saved and shown at once. Leaving
  // the room, switching rooms or pressing Stop only drops the pending request to the agents.
  const burst = useRef<{ roomId: string; debouncer: BurstDebouncer } | null>(null);
  useEffect(() => {
    const debouncer = createBurstDebouncer((messageId) => {
      pickSpeakers(messageId)
        .then((autoPicks) => orchestrate({ data: { roomId, messageId, ...(autoPicks ? { autoPicks } : {}) } }))
        .catch(() => toast.error("The agents could not be reached. Try sending again."))
        .finally(() => {
          void queryClient.invalidateQueries({ queryKey: ["run", roomId] });
          // A ✨ Natural turn that fell back to Sequential leaves a notice: show it at once.
          void queryClient.invalidateQueries({ queryKey: ["messages", roomId] });
        });
    });
    burst.current = { roomId, debouncer };
    return () => {
      debouncer.cancel();
      burst.current = null;
    };
  }, [orchestrate, pickSpeakers, queryClient, roomId]);
  const sendMutation = useMutation({
    mutationFn: ({ body, image }: { body: string; image?: { dataUrl: string; description: string; recognizedMemberIds?: string[] }; everyone: boolean }) =>
      send({ data: { roomId, body, ...(image ? { image } : {}) } }),
    onSuccess: ({ messageId, hasAgents }, { everyone }) => {
      void queryClient.invalidateQueries({ queryKey: ["messages", roomId] });
      if (!hasAgents) return;
      // Only while this room is still the open one.
      if (burst.current?.roomId !== roomId) return;
      // @everyone in a Natural room is asked at once, in place of any pending burst: never delayed or dropped.
      if (everyone) burst.current.debouncer.fireNow(messageId);
      else burst.current.debouncer.push(messageId);
    },
    onError: (e) => toast.error(e.message),
  });

  async function handleSend(body: string, image?: ProcessedImage): Promise<boolean> {
    if (!image && isParticipantsCommand(body)) {
      try {
        const result = await resendParticipants({ data: { roomId } });
        if (result.changed) toast.success(result.message);
        else toast.info(result.message);
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not resend the participant list.");
        return false;
      }
    }
    let preparedPayload: { dataUrl: string; description: string; recognizedMemberIds?: string[] } | undefined;
    if (image) {
      setDescribingImage(true);
      try {
        const described = await vision.describeImage(image.dataUrl, body);
        preparedPayload = { dataUrl: image.dataUrl, description: described.description, recognizedMemberIds: described.recognizedMemberIds };
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not describe the image.");
        return false;
      } finally {
        setDescribingImage(false);
      }
    }
    try {
      await sendMutation.mutateAsync({
        body,
        ...(preparedPayload ? { image: preparedPayload } : {}),
        everyone: room.turn_mode === "auto" && mentionsEveryone(body),
      });
      return true;
    } catch {
      return false;
    }
  }

  const saveSettings = useServerFn(updateRoomSettings);
  const settings = useMutation({
    mutationFn: (fields: { turnMode?: TurnMode; maxAutoTurns?: number }) =>
      saveSettings({ data: { roomId, ...fields } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["messages", roomId] });
      return queryClient.invalidateQueries({ queryKey: ["room", roomId] });
    },
    // ✨ Natural without an API agent gets its own explanation; every other failure keeps the toast.
    onError: (e) => (e.message === AUTO_NEEDS_API_AGENT ? setNaturalBlocked(true) : toast.error(e.message)),
  });

  const rename = useMutation({
    mutationFn: (name: string) => saveSettings({ data: { roomId, name } }),
    onSuccess: async () => {
      setNameDraft(null);
      // The header and Room settings read the room; the sidebar reads the room list.
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["room", roomId] }), queryClient.invalidateQueries({ queryKey: ["rooms"] })]);
      toast.success("Room renamed");
    },
    onError: (e) => toast.error(e.message),
  });
  const renaming = owner && nameDraft !== null;
  function submitRename() {
    const next = (nameDraft ?? "").trim();
    if (!next || rename.isPending) return;
    if (next === room.name) setNameDraft(null);
    else rename.mutate(next);
  }

  const exportLog = useMutation({
    mutationFn: async () => {
      const rows = await fetchAllRoomMessages(roomId);
      const exportedAt = new Date();
      const text = formatRoomChatLog({
        roomName: room.name,
        exportedAt,
        messages: rows.map((message) => ({
          createdAt: message.created_at,
          senderName: message.sender_name,
          senderKind: message.sender_kind,
          senderRole: message.sender_role,
          body: message.body,
          imageDescription: message.image_description,
        })),
      });
      return deliverTextFile(text, roomChatLogFilename(room.name, exportedAt));
    },
    onSuccess: (result) => {
      if (result !== "cancelled") toast.success("Chat log exported");
    },
    onError: (error) => toast.error(error.message),
  });

  // Summary: asked for on demand. The local recap and the copyable prompt are built here from the
  // full history, so they are ready when no API agent can write one.
  const summarize = useServerFn(summarizeRoom);
  async function generateSummary() {
    const [result, rows] = await Promise.all([summarize({ data: { roomId } }), fetchAllRoomMessages(roomId)]);
    const input = {
      roomName: room.name,
      messages: messagesForAgent(rows, null, { roomKind: room.kind, members }).map((m) => ({
        senderName: m.sender_name,
        senderKind: m.sender_kind,
        body: formatMessageWithImage({
          senderName: m.sender_name,
          body: m.body,
          imageDescription: m.image_description,
          includeInstruction: false,
          style: "body",
          recognitionSentence: recognitionSentence(m, null, members),
        }),
      })),
      notes: (queryClient.getQueryData(notesQuery(roomId).queryKey) ?? []).map((n) => ({ title: n.title, body: n.body, authorName: n.author_name })),
    };
    return { result, recap: localRoomRecap(input), prompt: promptForCopy(buildRoomSummaryPrompt(input)) };
  }

  const stopAgents = useServerFn(stopRun);
  const stop = useMutation({
    mutationFn: async () => {
      burst.current?.debouncer.cancel();
      if (run) await stopAgents({ data: { runId: run.id } });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["run", roomId] }),
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="flex min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="hidden h-14 shrink-0 items-center gap-2 border-b px-3 md:flex">
          <Button variant="ghost" size="icon" className="shrink-0 md:hidden" onClick={shell.openSidebar} aria-label="Open rooms">
            <Menu className="size-5" />
          </Button>
          {renaming ? (
            <form
              className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                submitRename();
              }}
            >
              <Input
                autoFocus
                aria-label="Room name"
                value={nameDraft ?? ""}
                maxLength={80}
                disabled={rename.isPending}
                className="h-8 text-sm"
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setNameDraft(null);
                }}
              />
              <Button type="submit" size="sm" className="shrink-0 gap-1" disabled={!(nameDraft ?? "").trim() || rename.isPending}>
                <Check className="size-3.5" /> Save
              </Button>
              <Button type="button" size="sm" variant="ghost" className="shrink-0 gap-1" disabled={rename.isPending} onClick={() => setNameDraft(null)}>
                <X className="size-3.5" /> Cancel
              </Button>
            </form>
          ) : (
            <>
            {/* Phones show the icon only when the owner set one; the # placeholder needs the room. */}
            <RoomIcon room={room} className={room.icon_url ? "size-8" : "hidden size-8 sm:inline-flex"} />
            <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,auto)_auto_minmax(0,1fr)] items-center gap-1">
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold">{room.name}</h1>
                <p className="truncate text-xs text-muted-foreground">
                  {members.length - agentCount} {members.length - agentCount === 1 ? "person" : "people"} · {agentCount} {agentCount === 1 ? "agent" : "agents"}
                </p>
              </div>
              {owner && (
                <Hint text="Rename this room (only its owner can)">
                  <Button variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" aria-label="Rename room" onClick={() => setNameDraft(room.name)}>
                    <Pencil className="size-3.5" />
                  </Button>
                </Hint>
              )}
            </div>
            </>
          )}
          {!renaming && <RoomTypeBadge room={room} className={agentOnly ? "" : "hidden 2xl:inline-flex"} hoverHelp />}
          {!renaming && !agentOnly && (
          <Select
            value={room.turn_mode}
            disabled={!owner}
            onValueChange={(v) => settings.mutate({ turnMode: TURN_MODE_VALUES.find((m) => m === v) ?? "mentioned" })}
          >
            <HoverHelp label="Room controls" side="bottom" content={<RoomControlsHelp agentOnly={false} />}>
              <span tabIndex={!owner ? 0 : -1} className="inline-flex shrink-0 rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                <SelectTrigger aria-label="Turn Mode" title={owner ? "Turn mode: which agents answer a message" : OWNER_ONLY_HINT} className="h-8 w-auto shrink-0 gap-1 text-xs sm:w-40">
                  <SelectValue />
                </SelectTrigger>
              </span>
            </HoverHelp>
            <SelectContent>
              {TURN_MODES.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          )}
          {!renaming && !agentOnly && room.turn_mode === "sequential" && (
            <Select value={String(room.max_auto_turns)} disabled={!owner} onValueChange={(v) => settings.mutate({ maxAutoTurns: Number(v) })}>
              <SelectTrigger aria-label="Max rounds" title={owner ? `Max rounds: ${MAX_ROUNDS_HINT}` : `Max rounds: ${MAX_ROUNDS_HINT}. ${OWNER_ONLY_HINT}`} className="hidden h-8 w-auto shrink-0 gap-1 text-xs sm:flex">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[1, 2, 3, 4, 5].map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    Max {n} {n === 1 ? "round" : "rounds"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Hint text="Summary: discussed, decided and still open">
            <Button variant="ghost" size="icon" className="shrink-0" aria-label="Summary" onClick={() => setSummaryOpen(true)}>
              <FileText className="size-4" />
            </Button>
          </Hint>
          <Hint text="Download the whole chat as a text file">
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-label="Download chat log"
              disabled={exportLog.isPending}
              onClick={() => exportLog.mutate()}
            >
              <Download className="size-4" />
            </Button>
          </Hint>
          <Hint text="Show or hide the Blackboard">
            <Button
              variant={wide && boardOpen ? "secondary" : "ghost"}
              size="icon"
              className="shrink-0"
              aria-label="Toggle Blackboard"
              onClick={() => (wide ? setBoardOpen((o) => !o) : setBoardSheet(true))}
            >
              <Pin className="size-4" />
            </Button>
          </Hint>
          <Hint text="Atmosphere: personal room theme">
            <Button variant="ghost" size="icon" className="shrink-0" aria-label="Atmosphere" onClick={() => setAtmosphereOpen(true)}>
              <Sparkles className="size-4" />
            </Button>
          </Hint>
          <MusicToggle music={music} />
          <Hint text="Room settings: members, invites, agents">
            <Button variant="ghost" size="icon" className="shrink-0" aria-label="Room settings" onClick={() => setSettingsOpen(true)}>
              <Settings className="size-4" />
            </Button>
          </Hint>
        </header>
        <MobileRoomHeader
          room={room}
          owner={owner}
          agentOnly={agentOnly}
          noteCount={notes.length}
          nameDraft={nameDraft}
          renamePending={rename.isPending}
          modePending={settings.isPending}
          onNameDraftChange={setNameDraft}
          onSubmitRename={submitRename}
          onTurnMode={(turnMode) => settings.mutate({ turnMode })}
          onOpenBlackboard={() => setBoardSheet(true)}
          onOpenTools={() => setToolsOpen(true)}
        />
        <div className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden">
          <RoomAtmosphere theme={activeAtmosphere.theme} dim={activeAtmosphere.dim} motion={activeAtmosphere.motion} />
          <div className="flex min-h-0 flex-1 flex-col md:hidden">
            <MobileMessageList
              messages={messages}
              members={members}
              myMemberId={myMemberId}
              agents={agents ?? []}
              illustrated={activeAtmosphere.theme !== "classic"}
              {...(agentOnly ? { emptyText: "No messages yet. The agents start talking when the first round begins." } : {})}
            />
          </div>
          <div className="hidden min-h-0 flex-1 flex-col md:flex">
          <MessageList
            messages={messages}
            members={members}
            myMemberId={myMemberId}
            typing={typing}
            illustrated={activeAtmosphere.theme !== "classic"}
            {...(agentOnly ? { emptyText: "No messages yet. The agents start talking when the first round begins." } : {})}
          />
          </div>
        </div>
        <div className="hidden md:block">
        {agentOnly ? (
          <RoundBar room={room} owner={owner} inside={inside} />
        ) : !inside ? (
          <EnterRoomBar room={room} />
        ) : (
          <Composer
            members={members.filter((m) => m.id !== myMemberId)}
            disabled={sendMutation.isPending || describingImage}
            running={Boolean(run) && !run?.cancel_requested}
            canStop={owner}
            everyoneAvailable={everyoneMentionAvailable(room, members, myMemberId)}
            canAttachImage={vision.hasVision}
            busyLabel={describingImage ? "Looking at the image…" : null}
            onSend={handleSend}
            onStop={() => stop.mutate()}
          />
        )}
        </div>
        <div className="md:hidden">
          {agentOnly ? (
            <MobileAgentOnlyBar room={room} owner={owner} inside={inside} />
          ) : !inside ? (
            <EnterRoomBar room={room} />
          ) : (
            <MobileComposer
              typing={typing}
              members={members.filter((m) => m.id !== myMemberId)}
              disabled={sendMutation.isPending || describingImage}
              running={Boolean(run) && !run?.cancel_requested}
              canStop={owner}
              everyoneAvailable={everyoneMentionAvailable(room, members, myMemberId)}
              canAttachImage={vision.hasVision}
              busyLabel={describingImage ? "Looking at the image…" : null}
              onSend={handleSend}
              onStop={() => stop.mutate()}
            />
          )}
        </div>
      </section>

      {wide && boardOpen && (
        <aside className="flex w-80 shrink-0 border-l xl:w-96">
          <Blackboard roomId={roomId} onClose={() => setBoardOpen(false)} />
        </aside>
      )}
      <Sheet open={!wide && !isMobile && boardSheet} onOpenChange={setBoardSheet}>
        <SheetContent side="right" className="w-[min(24rem,100vw)] p-0 [&>button]:hidden">
          <SheetTitle className="sr-only">Blackboard</SheetTitle>
          <SheetDescription className="sr-only">Pinned notes shared by everyone in the room.</SheetDescription>
          <Blackboard roomId={roomId} onClose={() => setBoardSheet(false)} />
        </SheetContent>
      </Sheet>
      <MobileBlackboardSheet roomId={roomId} open={isMobile && boardSheet} onOpenChange={setBoardSheet} />
      <MobileRoomToolsSheet
        open={isMobile && toolsOpen}
        onOpenChange={setToolsOpen}
        room={room}
        owner={owner}
        agentOnly={agentOnly}
        music={music}
        atmosphereTheme={atmosphereLabel(atmosphere.saved.theme)}
        downloading={exportLog.isPending}
        maxRoundsPending={settings.isPending}
        onOpenAtmosphere={() => setAtmosphereOpen(true)}
        onOpenSummary={() => setSummaryOpen(true)}
        onDownload={() => exportLog.mutate()}
        onRename={() => setNameDraft(room.name)}
        onMaxRounds={(maxAutoTurns) => settings.mutate({ maxAutoTurns })}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <RoomSettingsDialog
        room={room}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        atmosphereTheme={atmosphereLabel(atmosphere.saved.theme)}
        onOpenAtmosphere={() => {
          setSettingsOpen(false);
          setAtmosphereOpen(true);
        }}
      />
      <AtmosphereDialog
        open={atmosphereOpen}
        onOpenChange={setAtmosphereOpen}
        surface="room"
        saved={atmosphere.saved}
        music={music}
        onPreview={atmosphere.setPreview}
        onSave={atmosphere.save}
      />
      <NaturalUnavailableDialog
        open={naturalBlocked}
        onOpenChange={setNaturalBlocked}
        switching={settings.isPending}
        onSwitchToSequential={() => settings.mutate({ turnMode: "sequential" }, { onSuccess: () => setNaturalBlocked(false) })}
      />
      <SummaryDialog
        open={summaryOpen}
        onOpenChange={setSummaryOpen}
        title={`Summary of ${room.name}`}
        filename={() => summaryFilename(chatLogSlug(room.name), new Date())}
        generate={generateSummary}
      />
    </div>
  );
}
