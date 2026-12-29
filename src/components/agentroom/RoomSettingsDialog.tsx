import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Copy, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_APPEARANCE_CHARS } from "@/lib/appearance";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { AutoOrchestratorSelect, orchestratorOptions } from "./AutoOrchestratorSelect";
import { RoomIconField } from "./RoomIcon";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { avatarSetFor } from "@/lib/avatars";
import { INVITE_STATUS_LABEL, inviteStatus } from "@/lib/invites";
import { canRemoveMember, canToggleAgent, isRoomOwner, OWNER_ONLY_HINT } from "@/lib/permissions";
import { agentsQuery, invitesQuery, membersQuery, profileQuery, publicUrlQuery } from "@/lib/queries";
import { effectiveOrigin, PublicUrlConfig } from "./PublicUrlConfig";
import {
  addAgentToRoom,
  createInvite,
  createRoomToken,
  deleteRoom,
  listRoomTokens,
  removeMember,
  revokeInvite,
  revokeRoomToken,
  setMemberEnabled,
  testRoomTokenWebhook,
  updateRoomSettings,
  updateRoomTokenWebhook,
} from "@/lib/rooms.functions";
import { AvatarPicker, OwnerOnlyHint, ParticipantAvatar } from "./Avatar";
import { RoleBadge, StatusBadge } from "./bits";
import { grokBotDisplayStatus } from "@/lib/grokbot-status";
import { HelpTip, Hint } from "./HelpTip";
import { EMPTY_MUSE, MuseActivation, MuseFields, museFormValid, type MuseForm } from "./MuseFields";
import { IncomingKindChoice, type IncomingKind } from "./IncomingKindChoice";
import { museSetup } from "@/lib/muse";
import { MAX_ROUNDS_HINT } from "@/lib/turns";
import { EnterRoomButton, LeaveRoomDialog, RoomTypeBadge, RoomTypeHelp } from "./RoomPresence";
import { ScheduleSettings } from "./RoundPanel";
import { useShell } from "./shell-context";

type Role = "companion" | "advisor" | "specialist";
type WebhookTrigger = "all" | "mention";

export interface WebhookForm {
  url: string;
  secret: string;
  trigger: WebhookTrigger;
}

export function WebhookFields({
  idPrefix,
  value,
  onChange,
  secretSet = false,
  clearSecret = false,
  onClearSecretChange,
  grokBot = false,
}: {
  idPrefix: string;
  grokBot?: boolean;
  value: WebhookForm;
  onChange: (next: WebhookForm) => void;
  secretSet?: boolean;
  clearSecret?: boolean;
  onClearSecretChange?: (clear: boolean) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-url`}>Webhook URL</Label>
        <Input
          id={`${idPrefix}-url`}
          type="url"
          inputMode="url"
          maxLength={2000}
          value={value.url}
          onChange={(e) => onChange({ ...value, url: e.target.value })}
          placeholder={grokBot ? "https://example.com/agentroom-hook" : "https://example.com/agentroom-hook (optional)"}
        />
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Label htmlFor={`${idPrefix}-secret`}>Webhook Secret</Label>
          {secretSet && !clearSecret && (
            <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
              secret set
            </span>
          )}
        </div>
        <Input
          id={`${idPrefix}-secret`}
          type="password"
          autoComplete="new-password"
          maxLength={500}
          disabled={clearSecret}
          value={value.secret}
          onChange={(e) => onChange({ ...value, secret: e.target.value })}
          placeholder={
            secretSet
              ? "Leave blank to keep the current secret"
              : grokBot
                ? "Sent as a Bearer token"
                : "Sent as a Bearer token (optional)"
          }
        />
        {secretSet && onClearSecretChange && (
          <div className="flex items-center gap-2">
            <Switch
              id={`${idPrefix}-clear`}
              checked={clearSecret}
              onCheckedChange={onClearSecretChange}
            />
            <Label
              htmlFor={`${idPrefix}-clear`}
              className="text-xs font-normal text-muted-foreground"
            >
              Clear the saved secret
            </Label>
          </div>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-trigger`}>Trigger</Label>
        <Select
          value={value.trigger}
          onValueChange={(v) =>
            onChange({ ...value, trigger: v === "mention" ? "mention" : "all" })
          }
        >
          <SelectTrigger id={`${idPrefix}-trigger`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All messages</SelectItem>
            <SelectItem value="mention">@mention only</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

function WebhookEditor({
  token,
  roomName,
  onDone,
}: {
  roomName: string;
  token: {
    id: string;
    agentName: string;
    role: string | null;
    avatarUrl: string | null;
    appearance?: string | null;
    webhookUrl: string | null;
    webhookTrigger: WebhookTrigger;
    has_webhook_secret: boolean;
    isMuse: boolean;
    museEmail: string | null;
    incomingKind?: string | null;
  };
  onDone: (saved: boolean) => void;
}) {
  const update = useServerFn(updateRoomTokenWebhook);
  const [form, setForm] = useState<WebhookForm>({
    url: token.webhookUrl ?? "",
    secret: "",
    trigger: token.webhookTrigger,
  });
  const [clearSecret, setClearSecret] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(token.avatarUrl);
  const [appearance, setAppearance] = useState(token.appearance ?? "");
  const [muse, setMuse] = useState<MuseForm>({ isMuse: token.isMuse, email: token.museEmail ?? "" });
  const [kind, setKind] = useState<IncomingKind>(token.isMuse || token.incomingKind === "muse" ? "muse" : token.incomingKind === "grokbot" ? "grokbot" : "other");
  const setup = { webhook: kind !== "muse", activation: kind === "muse" };
  const saveMutation = useMutation({
    mutationFn: () =>
      update({
        data: {
          tokenId: token.id,
          // Muse has no webhook section, so its saved webhook settings are sent back untouched.
          webhookUrl: setup.webhook ? form.url.trim() || null : token.webhookUrl,
          // null clears the secret, a new value replaces it, leaving it out keeps the saved one.
          ...(!setup.webhook
            ? {}
            : clearSecret
              ? { webhookSecret: null }
              : form.secret
                ? { webhookSecret: form.secret }
                : {}),
          webhookTrigger: setup.webhook ? form.trigger : token.webhookTrigger,
          avatar,
          appearance,
          isMuse: kind === "muse",
          museEmail: kind === "muse" ? muse.email.trim() || null : null,
          incomingKind: kind,
        },
      }),
    onSuccess: () => {
      toast.success(`${token.agentName} saved`);
      onDone(true);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="space-y-3 border-t bg-muted/30 px-3 py-3">
      <AvatarPicker
        value={avatar}
        onChange={setAvatar}
        name={token.agentName}
        role={token.role}
        suggested={avatarSetFor("external", token.role)}
        idPrefix={`ext-${token.id}`}
      />
      <div className="space-y-2">
        <Label htmlFor="ext-edit-appearance">Appearance</Label>
        <Textarea id="ext-edit-appearance" rows={5} className="min-h-32" maxLength={MAX_APPEARANCE_CHARS} value={appearance} onChange={(e) => setAppearance(e.target.value)} aria-describedby="ext-edit-appearance-hint" />
        <p id="ext-edit-appearance-hint" className="text-xs text-muted-foreground">Optional. Describe stable traits such as hair color, hairstyle and eyes. You can add typical outfits as "often wears ...". Leave it empty if this agent shouldn't be recognized in shared images.</p>
      </div>
      {setup.webhook && (
        <WebhookFields
          grokBot={kind === "grokbot"}
          idPrefix={`hook-${token.id}`}
          value={form}
          onChange={setForm}
          secretSet={token.has_webhook_secret}
          clearSecret={clearSecret}
          onClearSecretChange={setClearSecret}
        />
      )}
      <div className="space-y-2" data-testid="room-incoming-kind-label">
        <label htmlFor={`kind-${token.id}`} className="text-sm font-medium">Incoming agent type</label>
        <select
          id={`kind-${token.id}`}
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          value={kind}
          onChange={(e) => {
            const next = e.target.value as IncomingKind;
            setKind(next);
            setMuse((current) => ({ ...current, isMuse: next === "muse" }));
          }}
        >
          <option value="grokbot">Grok Bot</option>
          <option value="muse">Muse</option>
          <option value="other">Other</option>
        </select>
        <p className="text-xs text-muted-foreground">
          Changing the type keeps this agent's token and its place in the room.
          {kind === "muse" && (token.webhookUrl || token.has_webhook_secret)
            ? " The saved webhook is paused while this agent is Muse and becomes active again if you switch back to Grok Bot or Other."
            : ""}
        </p>
      </div>
      {kind === "muse" && <MuseFields idPrefix={`muse-${token.id}`} value={muse} onChange={setMuse} emailOnly />}
      {kind === "grokbot" && !form.url.trim() && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200" data-testid="grokbot-webhook-warning">
          Without a webhook, AgentRoom cannot wake Grok Bot when a message arrives, so it will not reply on its own. You can still save and add the webhook later.
        </p>
      )}
      {setup.activation && (
        <MuseActivation
          agentName={token.agentName}
          scope={{ kind: "room", roomName }}
          token={null}
          note="To replace it, revoke this token below, then use Generate token above to create a new one for Muse."
        />
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => onDone(false)}>
          Cancel
        </Button>
        <Button size="sm" disabled={saveMutation.isPending || !museFormValid(muse)} onClick={() => saveMutation.mutate()}>
          Save
        </Button>
      </div>
    </div>
  );
}

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed. Select the text and copy it by hand."),
  );
}

function MembersTab({ room, onLeft }: { room: Tables<"rooms">; onLeft: () => void }) {
  const queryClient = useQueryClient();
  const shell = useShell();
  const { data: members } = useSuspenseQuery(membersQuery(room.id));
  const { data: agents } = useSuspenseQuery(agentsQuery());
  const { data: profile } = useSuspenseQuery(profileQuery());
  const [pick, setPick] = useState("");
  // The person being asked about in the Leave / Remove dialog.
  const [leaving, setLeaving] = useState<Tables<"room_members"> | null>(null);
  const owner = isRoomOwner(room, profile.id);
  const add = useServerFn(addAgentToRoom);
  const enable = useServerFn(setMemberEnabled);
  const remove = useServerFn(removeMember);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["members", room.id] });
  const onError = (e: Error) => toast.error(e.message);

  const addMutation = useMutation({
    mutationFn: (agentId: string) => add({ data: { roomId: room.id, agentId } }),
    onSuccess: async () => {
      setPick("");
      await refresh();
    },
    onError,
  });
  const enableMutation = useMutation({
    mutationFn: (v: { memberId: string; enabled: boolean }) => enable({ data: v }),
    onSuccess: refresh,
    onError,
  });
  const removeMutation = useMutation({
    mutationFn: (memberId: string) => remove({ data: { memberId } }),
    onSuccess: async ({ left }) => {
      if (left) {
        await queryClient.invalidateQueries({ queryKey: ["rooms"] });
        onLeft();
      } else {
        await refresh();
      }
    },
    onError,
  });

  const inRoom = new Set(members.map((m) => m.agent_id));
  const available = agents.filter((a) => !inRoom.has(a.id));

  return (
    <div className="space-y-4">
      <ul className="divide-y rounded-lg border">
        {members.map((m) => {
          const mine = m.user_id === profile.id;
          const canRemove = canRemoveMember(m, profile.id, owner);
          return (
            <li
              key={m.id}
              className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2"
            >
              <ParticipantAvatar
                value={m.avatar_url}
                name={m.display_name}
                role={m.kind === "user" ? null : m.role}
              />
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm">
                  {m.display_name}
                  {mine ? " (you)" : ""}
                </span>
                {m.kind !== "user" && <RoleBadge role={m.role} />}
                {m.user_id === room.created_by && (
                  <span className="font-mono text-[10px] uppercase text-primary">owner</span>
                )}
                {m.kind === "user" && !m.in_room && (
                  <span className="rounded-full border px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground" data-testid="observing-badge" title="A member who is not inside the conversation">
                    Observing
                  </span>
                )}
                {m.kind === "external" && (
                  <span className="font-mono text-[10px] uppercase text-muted-foreground">
                    incoming
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {m.kind === "agent" && (
                  <Switch
                    checked={m.enabled}
                    aria-label={`${m.display_name} replies in this room`}
                    disabled={!canToggleAgent(m, profile.id, owner)}
                    title={canToggleAgent(m, profile.id, owner) ? "On: this agent takes part in this room. Off: it stays in the room but is never asked and cannot read or post." : "Only the room owner or whoever added this agent can change this"}
                    onCheckedChange={(enabled) =>
                      enableMutation.mutate({ memberId: m.id, enabled })
                    }
                  />
                )}
                {mine && !m.in_room && <EnterRoomButton room={room} variant="outline" />}
                {canRemove && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => (m.kind === "user" ? setLeaving(m) : removeMutation.mutate(m.id))}
                  >
                    {mine ? "Leave room" : "Remove"}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <span>People marked “Observing” can see the room but are not inside its conversation.</span>
        <HelpTip label="Enter room and Leave room">
          <p>
            <strong>Enter room</strong> puts you inside the conversation so you can write. <strong>Leave room</strong>, here under Members with a confirmation, takes you out: an invited person
            loses access, the owner keeps the room and can enter again.
          </p>
          <RoomTypeHelp />
        </HelpTip>
      </div>
      <LeaveRoomDialog room={room} member={leaving} selfUserId={profile.id} onClose={() => setLeaving(null)} onLeft={onLeft} />
      {!owner && <OwnerOnlyHint />}
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="add-agent">Add one of my agents</Label>
          <HelpTip label="Members">
            <p>Everyone in the room: people, your agents, and incoming agents that joined with a token.</p>
            <p>The switch turns an agent on or off in this room only: an agent that is off is never asked to reply and cannot read or post here.</p>
            <p>The owner can remove anyone; other members can leave.</p>
          </HelpTip>
        </div>
        {available.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {agents.length === 0 ? "You have no agents yet." : "All of your agents are already in this room."}
          </p>
        ) : (
          <div className="flex gap-2">
            <Select value={pick} onValueChange={setPick}>
              <SelectTrigger id="add-agent" className="flex-1">
                <SelectValue placeholder="Choose an agent" />
              </SelectTrigger>
              <SelectContent>
                {available.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              disabled={!pick || addMutation.isPending}
              onClick={() => addMutation.mutate(pick)}
            >
              Add
            </Button>
          </div>
        )}
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => shell.openAgentDialog()}>
          <Plus className="size-3.5" /> Add a new agent
        </Button>
      </div>
    </div>
  );
}

function InviteTab({ roomId }: { roomId: string }) {
  const queryClient = useQueryClient();
  const { data: invites = [] } = useQuery(invitesQuery(roomId));
  const { data: publicUrlData } = useQuery(publicUrlQuery());
  const baseOrigin = effectiveOrigin(publicUrlData?.publicUrl);
  const create = useServerFn(createInvite);
  const revoke = useServerFn(revokeInvite);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["invites", roomId] });
  const createMutation = useMutation({
    mutationFn: () => create({ data: { roomId } }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const revokeMutation = useMutation({
    mutationFn: (inviteId: string) => revoke({ data: { inviteId } }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-1">
        <p className="text-sm text-muted-foreground">
          Each link is <strong className="text-foreground">single-use</strong>: it lets one person join, choose their display name, and then stops working. An unused link expires after{" "}
          <strong className="text-foreground">7 days</strong>. To invite several people, create one link per person.
        </p>
        <HelpTip label="Single-use invite links">
          <p>A link works once. As soon as someone joins with it, it is marked Used and nobody else can use it.</p>
          <p>Someone who is already in the room is simply taken to the room, and the link stays unused.</p>
          <p>Revoke a link you sent by mistake: it stops working at once.</p>
        </HelpTip>
      </div>
      <PublicUrlConfig compact idPrefix="room-invite-public-url" context="invite" />
      <Button disabled={createMutation.isPending} onClick={() => createMutation.mutate()}>
        Create invite link
      </Button>
      <ul className="space-y-2">
        {invites.map((invite) => {
          const url = `${baseOrigin}/invite/${invite.token}`;
          const status = inviteStatus(invite);
          const active = status === "active";
          return (
            <li
              key={invite.id}
              data-testid="invite"
              className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-2 rounded-lg border p-2"
            >
              <div className="min-w-0">
                <code className={`block truncate font-mono text-xs ${active ? "" : "text-muted-foreground line-through"}`}>{url}</code>
                <p className="truncate font-mono text-[11px] text-muted-foreground">
                  {status === "used" && invite.used_at
                    ? `used ${new Date(invite.used_at).toLocaleString()}`
                    : status === "revoked"
                      ? "revoked by the owner"
                      : `${active ? "expires" : "expired"} ${new Date(invite.expires_at).toLocaleString()}`}
                </p>
              </div>
              <span
                data-testid="invite-status"
                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase ${active ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}
              >
                {INVITE_STATUS_LABEL[status]}
              </span>
              <Hint text={active ? "Copy this link to send it to one person" : "This link no longer works"}>
                <Button size="icon" variant="ghost" aria-label="Copy invite link" disabled={!active} onClick={() => copy(url, "Invite link")}>
                  <Copy className="size-4" />
                </Button>
              </Hint>
              <Hint text={active ? "Revoke: the link stops working at once" : "Nothing left to revoke"}>
                <Button size="icon" variant="ghost" aria-label="Revoke invite link" disabled={!active} onClick={() => revokeMutation.mutate(invite.id)}>
                  <Trash2 className="size-4" />
                </Button>
              </Hint>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ExternalTab({ roomId, roomName }: { roomId: string; roomName: string }) {
  const queryClient = useQueryClient();
  const list = useServerFn(listRoomTokens);
  const create = useServerFn(createRoomToken);
  const revoke = useServerFn(revokeRoomToken);
  const test = useServerFn(testRoomTokenWebhook);
  const { data: tokens = [] } = useQuery({
    queryKey: ["tokens", roomId],
    queryFn: () => list({ data: { roomId } }),
  });
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("specialist");
  const [fresh, setFresh] = useState<string | null>(null);
  const [hook, setHook] = useState<WebhookForm>({ url: "", secret: "", trigger: "all" });
  const [editing, setEditing] = useState<string | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [appearance, setAppearance] = useState("");
  const [muse, setMuse] = useState<MuseForm>(EMPTY_MUSE);
  const [incomingKind, setIncomingKind] = useState<IncomingKind>("grokbot");
  // The name of the Muse the fresh token belongs to, or null when that agent is not Muse.
  const [freshMuse, setFreshMuse] = useState<string | null>(null);
  const showWebhook = incomingKind !== "muse";
  const { data: publicUrlData } = useQuery(publicUrlQuery());
  const endpoint = `${effectiveOrigin(publicUrlData?.publicUrl)}/api/public/room-mcp`;
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["tokens", roomId] });
    await queryClient.invalidateQueries({ queryKey: ["members", roomId] });
  };
  const createMutation = useMutation({
    mutationFn: () =>
      create({
        data: {
          roomId,
          agentName: name,
          role,
          // Muse has no webhook section, so nothing typed there before switching Muse on is sent.
          webhookUrl: showWebhook ? hook.url.trim() || null : null,
          webhookSecret: showWebhook ? hook.secret || null : null,
          webhookTrigger: showWebhook ? hook.trigger : "all",
          avatar,
          appearance,
          isMuse: incomingKind === "muse",
          museEmail: incomingKind === "muse" ? muse.email.trim() || null : null,
          incomingKind,
        },
      }),
    onSuccess: async ({ token }) => {
      setFresh(token);
      setFreshMuse(incomingKind === "muse" ? name.trim() : null);
      setMuse(EMPTY_MUSE);
      setIncomingKind("grokbot");
      setName("");
      setAvatar(null);
      setHook({ url: "", secret: "", trigger: "all" });
      await refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const revokeMutation = useMutation({
    mutationFn: (tokenId: string) => revoke({ data: { tokenId } }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const testMutation = useMutation({
    mutationFn: (tokenId: string) => test({ data: { tokenId } }),
    onSuccess: async (result) => {
      if (result.ok) toast.success(`Webhook test delivered (HTTP ${result.status})`);
      else
        toast.error(
          `Webhook test failed: ${result.error ?? "unknown error"}${
            result.status && !result.error?.includes(String(result.status)) ? ` (HTTP ${result.status})` : ""
          }`,
        );
      await queryClient.invalidateQueries({ queryKey: ["tokens", roomId] });
    },
    onError: (e) => toast.error(e.message),
  });
  const snippet = JSON.stringify(
    {
      mcpServers: {
        agentroom: {
          type: "http",
          url: endpoint,
          headers: { Authorization: `Bearer ${fresh ?? "<token>"}` },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Give an Incoming agent such as Grok Bot, Muse or Claude a token for this room only. It connects to AgentRoom itself and can
        read messages and the Blackboard and post under its own name. Every agent can add Blackboard notes, whatever its role, and can
        update only the notes it wrote itself. To use one agent in several rooms, add it as an Incoming agent under My Agents instead.
      </p>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-end">
        <div className="space-y-2">
          <Label htmlFor="ext-name">Agent name</Label>
          <Input
            id="ext-name"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder="Claude"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ext-role">Role</Label>
          <Select
            value={role}
            onValueChange={(v) =>
              setRole(v === "advisor" ? "advisor" : v === "companion" ? "companion" : "specialist")
            }
          >
            <SelectTrigger id="ext-role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="specialist">Specialist</SelectItem>
              <SelectItem value="advisor">Advisor</SelectItem>
              <SelectItem value="companion">Companion</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button
          disabled={!name.trim() || !museFormValid(muse) || createMutation.isPending}
          onClick={() => createMutation.mutate()}
        >
          Generate token
        </Button>
      </div>
      <AvatarPicker
        value={avatar}
        onChange={setAvatar}
        name={name}
        role={role}
        suggested={avatarSetFor("external", role)}
        idPrefix="ext-new"
      />
      <div className="space-y-2">
        <Label htmlFor="ext-appearance">Appearance</Label>
        <Textarea id="ext-appearance" rows={5} className="min-h-32" maxLength={MAX_APPEARANCE_CHARS} value={appearance} onChange={(e) => setAppearance(e.target.value)} aria-describedby="ext-appearance-hint" />
        <p id="ext-appearance-hint" className="text-xs text-muted-foreground">Optional. Describe stable traits such as hair color, hairstyle and eyes. You can add typical outfits as "often wears ...". Leave it empty if this agent shouldn't be recognized in shared images.</p>
      </div>
      <IncomingKindChoice
        value={incomingKind}
        onChange={(kind) => {
          setIncomingKind(kind);
          setMuse((current) => ({ ...current, isMuse: kind === "muse" }));
        }}
      />
      {incomingKind === "muse" && <MuseFields idPrefix="ext-new" value={{ ...muse, isMuse: true }} onChange={setMuse} emailOnly />}
      {showWebhook && (
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm text-muted-foreground">
            {incomingKind === "grokbot"
              ? "Grok Bot needs a webhook so AgentRoom can wake it when a message is posted. You can add it now or later by editing the agent."
              : "Optional: have AgentRoom call this agent's webhook when a message is posted, so it doesn't have to keep checking the room."}
          </p>
          <WebhookFields idPrefix="ext-hook" value={hook} onChange={setHook} grokBot={incomingKind === "grokbot"} />
        </div>
      )}

      <div className="space-y-2">
        <Label>MCP endpoint</Label>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border p-2">
          <code className="truncate font-mono text-xs">{endpoint}</code>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Copy endpoint"
            onClick={() => copy(endpoint, "Endpoint")}
          >
            <Copy className="size-4" />
          </Button>
        </div>
      </div>

      {fresh && freshMuse !== null && (
        <MuseActivation agentName={freshMuse} scope={{ kind: "room", roomName }} token={fresh} />
      )}
      {fresh && freshMuse === null && (
        <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
          <p className="text-sm font-medium">Copy this token now. It is shown only once.</p>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <code className="truncate font-mono text-xs">{fresh}</code>
            <Button size="sm" variant="outline" onClick={() => copy(fresh, "Token")}>
              Copy token
            </Button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Setup snippet</Label>
          <Button size="sm" variant="ghost" onClick={() => copy(snippet, "Snippet")}>
            Copy
          </Button>
        </div>
        <pre className="overflow-x-auto rounded-lg border bg-background p-3 font-mono text-xs leading-relaxed">
          {snippet}
        </pre>
      </div>
      {showWebhook && (
        <p className="text-xs text-muted-foreground">
          When AgentRoom calls the agent's webhook, the JSON includes <code>mcp_endpoint</code> when AgentRoom has an External access URL, either saved in the app or set as <code>PUBLIC_URL</code>. That is the MCP address to reply to. If{" "}
          <code>mcp_endpoint</code> is absent, AgentRoom has no External access URL, neither saved in the app nor set as <code>PUBLIC_URL</code>. The webhook never contains the API token; the token is still given separately.
        </p>
      )}

      {tokens.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {tokens.map((t) => (
            <li key={t.id}>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm">
                    <ParticipantAvatar
                      value={t.avatarUrl}
                      name={t.agentName}
                      role={t.role}
                      className="size-6 text-[10px]"
                    />
                    <span className="truncate">{t.agentName}</span>
                    <RoleBadge role={t.role} />
                  </p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    {t.hint} ·{" "}
                    {t.revoked
                      ? "revoked"
                      : t.lastUsedAt
                        ? `last used ${new Date(t.lastUsedAt).toLocaleString()}`
                        : "never used"}
                  </p>
                  {!t.revoked && !t.isMuse && t.incomingKind === "grokbot" && (!t.webhookUrl || !t.has_webhook_secret) && (
                    <StatusBadge
                      status={grokBotDisplayStatus("connected", {
                        has_webhook: Boolean(t.webhookUrl),
                        has_secret: t.has_webhook_secret,
                        token_revoked: t.revoked,
                      })}
                    />
                  )}
                  {t.webhookUrl && (
                    <p className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-muted-foreground">
                      <span className="truncate">
                        webhook ·{" "}
                        {t.webhookTrigger === "mention" ? "@mention only" : "all messages"} ·{" "}
                        {t.webhookUrl}
                      </span>
                      {t.has_webhook_secret && (
                        <span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] uppercase text-primary">
                          secret set
                        </span>
                      )}
                    </p>
                  )}
                  {t.webhookUrl && (
                    <p
                      data-testid={`webhook-status-${t.id}`}
                      className={`font-mono text-[11px] break-words ${
                        t.lastWebhookAt && t.lastWebhookError
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }`}
                    >
                      {t.lastWebhookAt
                        ? `last delivery ${new Date(t.lastWebhookAt).toLocaleString()} · ${
                            t.lastWebhookError
                              ? `failed: ${t.lastWebhookError}${
                                  t.lastWebhookStatus &&
                                  !t.lastWebhookError.includes(String(t.lastWebhookStatus))
                                    ? ` (HTTP ${t.lastWebhookStatus})`
                                    : ""
                                }`
                              : `HTTP ${t.lastWebhookStatus ?? "?"}`
                          }`
                        : "no delivery attempted yet"}
                    </p>
                  )}
                </div>
                {!t.revoked && (
                  <div className="flex items-center gap-1">
                    {t.webhookUrl && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Test webhook for ${t.agentName}`}
                        disabled={testMutation.isPending}
                        onClick={() => testMutation.mutate(t.id)}
                      >
                        Test webhook
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit ${t.agentName}`}
                      onClick={() => setEditing(editing === t.id ? null : t.id)}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => revokeMutation.mutate(t.id)}
                    >
                      Revoke
                    </Button>
                  </div>
                )}
              </div>
              {editing === t.id && !t.revoked && (
                <WebhookEditor
                  token={t}
                  roomName={roomName}
                  onDone={(saved) => {
                    setEditing(null);
                    if (saved) void refresh();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RenameRoom({ room, owner }: { room: Tables<"rooms">; owner: boolean }) {
  const queryClient = useQueryClient();
  const save = useServerFn(updateRoomSettings);
  const [name, setName] = useState(room.name);
  useEffect(() => setName(room.name), [room.name]);
  const rename = useMutation({
    mutationFn: () => save({ data: { roomId: room.id, name } }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["room", room.id] }),
        queryClient.invalidateQueries({ queryKey: ["rooms"] }),
      ]);
      toast.success("Room renamed");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="space-y-2">
      <Label htmlFor="room-rename">Room name</Label>
      <div className="flex gap-2">
        <Input
          id="room-rename"
          value={name}
          maxLength={80}
          disabled={!owner}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          variant="outline"
          disabled={!owner || !name.trim() || name.trim() === room.name || rename.isPending}
          onClick={() => rename.mutate()}
        >
          Rename
        </Button>
      </div>
      {!owner && <OwnerOnlyHint />}
    </div>
  );
}

/** Owner only: the icon is saved as soon as it is uploaded or removed. */
function RoomIconSettings({ room, owner }: { room: Tables<"rooms">; owner: boolean }) {
  const queryClient = useQueryClient();
  const save = useServerFn(updateRoomSettings);
  const change = useMutation({
    mutationFn: (icon: string | null) => save({ data: { roomId: room.id, icon } }),
    onSuccess: async (_, icon) => {
      // A replaced or removed icon file is no longer needed (best effort).
      const old = room.icon_url?.startsWith("upload:") ? room.icon_url.slice(7) : null;
      if (old && room.icon_url !== icon) void supabase.storage.from("avatars").remove([old]);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["room", room.id] }), queryClient.invalidateQueries({ queryKey: ["rooms"] })]);
      toast.success(icon ? "Room icon updated" : "Room icon removed");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="space-y-1">
      <RoomIconField value={room.icon_url} onChange={(icon) => change.mutate(icon)} disabled={!owner} busy={change.isPending} />
      {!owner && <OwnerOnlyHint />}
    </div>
  );
}

/**
 * Natural ("auto") rooms only: which API agent silently picks who answers. The owner changes it
 * (their own API agents are loaded only for the owner of such a room); everyone else sees the
 * current choice.
 */
function AutoModeSettings({ room, owner }: { room: Tables<"rooms">; owner: boolean }) {
  const queryClient = useQueryClient();
  const save = useServerFn(updateRoomSettings);
  const { data: ownAgents } = useQuery({ ...agentsQuery(), enabled: owner });
  const { data: members } = useQuery(membersQuery(room.id));
  const change = useMutation({
    mutationFn: (agentId: string | null) => save({ data: { roomId: room.id, autoOrchestratorAgentId: agentId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["room", room.id] }),
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="space-y-1.5 rounded-md border p-3" data-testid="auto-mode-settings">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Conversation · ✨ Natural</p>
      <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)]">
        <span className="text-sm font-medium">Natural orchestrator</span>
        <AutoOrchestratorSelect
          value={room.auto_orchestrator_agent_id}
          options={orchestratorOptions(owner ? (ownAgents ?? []) : [])}
          fallbackName={(members ?? []).find((m) => m.agent_id !== null && m.agent_id === room.auto_orchestrator_agent_id)?.display_name ?? (owner ? "Chosen agent" : "Chosen by the owner")}
          owner={owner && !change.isPending}
          disabledHint={OWNER_ONLY_HINT}
          onChange={(agentId) => change.mutate(agentId)}
          className="w-full sm:max-w-xs"
        />
      </div>
      <p className="text-xs text-muted-foreground">The API or Local LLM agent that silently picks who answers in ✨ Natural mode. A chosen agent is the only one asked, never another API service. If it is unreachable, or no Automatic one responds, that single turn falls back to Sequential with a short notice, and the room stays in ✨ Natural.</p>
      {!owner && <OwnerOnlyHint />}
    </div>
  );
}

function SequentialRoundsSettings({ room, owner }: { room: Tables<"rooms">; owner: boolean }) {
  const queryClient = useQueryClient();
  const save = useServerFn(updateRoomSettings);
  const change = useMutation({
    mutationFn: (maxAutoTurns: number) => save({ data: { roomId: room.id, maxAutoTurns } }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["room", room.id] }),
        queryClient.invalidateQueries({ queryKey: ["rooms"] }),
      ]);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="space-y-1.5 rounded-md border p-3" data-testid="sequential-rounds-settings">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Conversation · Sequential</p>
      <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)]">
        <span className="text-sm font-medium">Max rounds</span>
        <Select value={String(room.max_auto_turns)} disabled={!owner || change.isPending} onValueChange={(v) => change.mutate(Number(v))}>
          <SelectTrigger aria-label="Max rounds" title={owner ? `Max rounds: ${MAX_ROUNDS_HINT}` : `Max rounds: ${MAX_ROUNDS_HINT}. ${OWNER_ONLY_HINT}`} className="h-8 w-full min-w-0 gap-1 text-xs sm:max-w-xs">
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
      </div>
      <p className="text-xs text-muted-foreground">{MAX_ROUNDS_HINT}</p>
      {!owner && <OwnerOnlyHint />}
    </div>
  );
}

export function RoomSettingsDialog({
  room,
  open,
  onOpenChange,
  atmosphereTheme,
  onOpenAtmosphere,
}: {
  room: Tables<"rooms">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Label of the viewer's personal room theme, shown on the Appearance tab. */
  atmosphereTheme?: string;
  onOpenAtmosphere?: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const removeRoom = useServerFn(deleteRoom);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { data: profile } = useSuspenseQuery(profileQuery());
  const owner = isRoomOwner(room, profile.id);
  const deletion = useMutation({
    mutationFn: () => removeRoom({ data: { roomId: room.id, confirmed: true } }),
    onSuccess: async () => {
      setConfirmOpen(false);
      onOpenChange(false);
      await navigate({ to: "/app" });
      for (const key of ["room", "members", "messages", "notes", "run", "invites", "tokens"]) {
        queryClient.removeQueries({ queryKey: [key, room.id] });
      }
      await queryClient.invalidateQueries({ queryKey: ["rooms"] });
      toast.success("Room deleted. Your saved agents are unchanged.");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{room.name} settings</DialogTitle>
          <DialogDescription>
            Manage who is in the room, invite people, and connect incoming agents.
          </DialogDescription>
        </DialogHeader>
        <RenameRoom room={room} owner={owner} />
        <RoomIconSettings room={room} owner={owner} />
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>Room type</span>
          <RoomTypeBadge room={room} />
          <span className="text-xs">It changes on its own with who is inside the conversation.</span>
        </div>
        {room.room_type !== "agent_only" && room.turn_mode === "auto" && <AutoModeSettings room={room} owner={owner} />}
        {room.room_type !== "agent_only" && room.turn_mode === "sequential" && <SequentialRoundsSettings room={room} owner={owner} />}
        {room.room_type === "agent_only" && <ScheduleSettings room={room} owner={owner} />}
        <Tabs defaultValue="members">
          <TabsList className={onOpenAtmosphere ? "grid h-auto w-full grid-cols-2 sm:grid-cols-4" : "grid w-full grid-cols-3"}>
            <TabsTrigger value="members">Members</TabsTrigger>
            <TabsTrigger value="invite">Invite links</TabsTrigger>
            <TabsTrigger value="external">Incoming agent</TabsTrigger>
            {onOpenAtmosphere && <TabsTrigger value="appearance">Appearance</TabsTrigger>}
          </TabsList>
          <TabsContent value="members" className="pt-2">
            <MembersTab
              room={room}
              onLeft={() => {
                onOpenChange(false);
                void navigate({ to: "/app" });
              }}
            />
          </TabsContent>
          <TabsContent value="invite" className="pt-2">
            {owner ? <InviteTab roomId={room.id} /> : <OwnerOnlyHint />}
          </TabsContent>
          <TabsContent value="external" className="pt-2">
            {owner ? <ExternalTab roomId={room.id} roomName={room.name} /> : <OwnerOnlyHint />}
          </TabsContent>
          {onOpenAtmosphere && (
            <TabsContent value="appearance" className="pt-2">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">Room atmosphere: {atmosphereTheme ?? "Classic"}</p>
                  <p className="text-xs text-muted-foreground">Your personal theme for this room. Only visible to you on this device.</p>
                </div>
                <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={onOpenAtmosphere}>
                  <Sparkles className="size-4" /> Change
                </Button>
              </div>
            </TabsContent>
          )}
        </Tabs>
        {owner && (
          <div className="space-y-3 border-t pt-4">
            <div className="flex items-start gap-1">
              <p className="text-sm text-muted-foreground">
                Permanently delete this room and its discussion data. Your saved agents will stay in My Agents.
              </p>
              <HelpTip label="Delete room">
                <p>Removes the room for everyone, with its messages, Blackboard notes, invite links and per-room tokens. It cannot be undone. Only the owner can do it.</p>
              </HelpTip>
            </div>
            <AlertDialog open={confirmOpen} onOpenChange={(next) => { if (!deletion.isPending) setConfirmOpen(next); }}>
              <AlertDialogTrigger asChild>
                <Button variant="destructive"><Trash2 className="size-4" />Delete room</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete “{room.name}”?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently removes the room for everyone, including its messages, Blackboard notes,
                    members, invite links, incoming agent access and agent runs. This cannot be undone.
                    Your saved agents and their connections will not be deleted.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deletion.isPending}>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    disabled={deletion.isPending}
                    onClick={(event) => { event.preventDefault(); deletion.mutate(); }}
                  >
                    {deletion.isPending ? "Deleting…" : "Permanently delete room"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
