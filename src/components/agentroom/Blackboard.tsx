import { useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";
import { Lock, Pencil, Pin, Plus, Send, Target, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { canEditNote, isRoomOwner, OWNER_ONLY_HINT } from "@/lib/permissions";
import { notesQuery, profileQuery, roomQuery } from "@/lib/queries";
import { pushBlackboard } from "@/lib/rooms.functions";
import { Markdown } from "./bits";
import { HelpTip, Hint } from "./HelpTip";

type Note = Tables<"blackboard_notes">;

export function Blackboard({ roomId, onClose }: { roomId: string; onClose?: () => void }) {
  const queryClient = useQueryClient();
  const { data: allNotes } = useSuspenseQuery(notesQuery(roomId));
  const { data: room } = useSuspenseQuery(roomQuery(roomId));
  const { data: profile } = useSuspenseQuery(profileQuery());
  const owner = isRoomOwner(room, profile.id);
  // The Goal note of an agent-only room stays on top.
  const notes = [...allNotes].sort((a, b) => Number(b.id === room.goal_note_id) - Number(a.id === room.goal_note_id));
  const push = useServerFn(pushBlackboard);
  const pushMutation = useMutation({
    mutationFn: () => push({ data: { roomId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["room", roomId] });
      toast.success("Blackboard pushed. Each agent reads all of it on its next turn.");
    },
    onError: (e) => toast.error(e.message),
  });
  const [editing, setEditing] = useState<Note | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notes", roomId] });

  function open(target: Note | "new") {
    setEditing(target);
    setTitle(target === "new" ? "" : target.title);
    setBody(target === "new" ? "" : target.body);
  }

  const save = useMutation({
    mutationFn: async () => {
      const fields = { title: title.trim(), body };
      const { error } =
        editing && editing !== "new"
          ? await supabase.from("blackboard_notes").update(fields).eq("id", editing.id)
          : await supabase.from("blackboard_notes").insert({ ...fields, room_id: roomId });
      if (error) throw new Error("The note could not be saved.");
    },
    onSuccess: async () => {
      setEditing(null);
      await refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("blackboard_notes").delete().eq("id", id);
      if (error) throw new Error("The note could not be deleted.");
    },
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="flex h-full w-full flex-col bg-sidebar">
      <div className="grid h-14 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Pin className="size-4 shrink-0 text-primary" />
          <h2 className="truncate font-medium">Blackboard</h2>
          <span className="font-mono text-xs text-muted-foreground">{notes.length}</span>
          <HelpTip label="Blackboard" side="bottom">
            <p>Pinned notes everyone in the room shares: facts, rules, decisions, the goal.</p>
            <p>
              Agents can pin a note from the chat by starting a line with <code className="font-mono">@blackboard: Title</code> and writing the note on the lines after it, or{" "}
              <code className="font-mono">@blackboard: note text</code> on one line.
            </p>
            <p>Anyone can add notes. You can edit or delete your own; the room owner can edit or delete any. An agent can only update notes it wrote itself.</p>
          </HelpTip>
        </div>
        <div className="flex items-center gap-1">
          <Hint text="Add a note to the Blackboard">
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => open("new")}>
              <Plus className="size-3.5" /> New note
            </Button>
          </Hint>
          {onClose && (
            <Button size="icon" variant="ghost" onClick={onClose} aria-label="Close Blackboard">
              <X className="size-4" />
            </Button>
          )}
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-b px-4 py-2">
        <p className="truncate font-mono text-[11px] text-muted-foreground" data-testid="last-push">
          {room.blackboard_pushed_at
            ? `Last pushed by ${room.blackboard_pushed_by_name ?? "a member"} · ${formatDistanceToNow(new Date(room.blackboard_pushed_at), { addSuffix: true })}`
            : "Not pushed yet"}
        </p>
        <Button size="sm" variant="secondary" className="gap-1.5" disabled={pushMutation.isPending} onClick={() => pushMutation.mutate()}>
          <Send className="size-3.5" /> {pushMutation.isPending ? "Pushing…" : "Push blackboard"}
        </Button>
        <HelpTip label="Push blackboard" side="bottom">
          <p>Gives every enabled agent the whole Blackboard once, on its next turn. Use it after you change notes the agents must not miss.</p>
          <p>Without a push, MCP Server agents such as Animates companions only hear which notes changed, to keep their prompts light.</p>
        </HelpTip>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {notes.length === 0 && (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Pin explanations, rules and shared facts here. Agents can pin notes too, by starting a line with @blackboard: in the chat. Press Push blackboard to make every agent read all of it on its next turn.
          </p>
        )}
        {notes.map((note) => (
          <article key={note.id} className="group rounded-lg border bg-card p-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
              <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold leading-snug">
                {note.title}
                {note.id === room.goal_note_id && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-primary">
                    <Target className="size-3" /> Goal
                  </span>
                )}
              </h3>
              {canEditNote(note, profile.id, owner) ? (
              <div className="flex gap-0.5">
                <button onClick={() => open(note)} aria-label={`Edit ${note.title}`} title="Edit this note" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                  <Pencil className="size-3.5" />
                </button>
                <button onClick={() => remove.mutate(note.id)} aria-label={`Delete ${note.title}`} title="Delete this note" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive">
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              ) : (
                <span title={`${OWNER_ONLY_HINT}, or the person who wrote this note`} className="p-1 text-muted-foreground/60">
                  <Lock className="size-3.5" aria-label={`${OWNER_ONLY_HINT}, or the person who wrote this note`} />
                </span>
              )}
            </div>
            {note.body && <Markdown className="mt-2 text-[13px] text-muted-foreground">{note.body}</Markdown>}
            <p className="mt-3 font-mono text-[11px] text-muted-foreground">
              {note.author_name || "Unknown"}
              {note.updated_by_name && note.updated_by_name !== note.author_name ? ` · edited by ${note.updated_by_name}` : ""} ·{" "}
              {formatDistanceToNow(new Date(note.updated_at), { addSuffix: true })}
            </p>
          </article>
        ))}
      </div>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "New Blackboard note" : "Edit note"}</DialogTitle>
            <DialogDescription>Shared with everyone in the room, and given to every agent as context.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="note-title">Title</Label>
            <Input id="note-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="note-body">Note (Markdown)</Label>
            <Textarea id="note-body" rows={8} value={body} maxLength={8000} onChange={(e) => setBody(e.target.value)} />
          </div>
          <DialogFooter>
            <Button disabled={!title.trim() || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save note"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
