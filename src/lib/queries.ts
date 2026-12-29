// Browser-side reads backed by /api/local-db (embedded PGlite).
import { queryOptions } from "@tanstack/react-query";
import { notFound } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { isRunStale } from "./turns";
import type { GrokBotWebhookState } from "./grokbot-status";

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

export type RoomSummary = Pick<Tables<"rooms">, "id" | "name" | "kind" | "room_type" | "icon_url" | "created_by" | "created_at"> & {
  unread: number;
  partner: Pick<Tables<"room_members">, "kind" | "display_name" | "role" | "avatar_url" | "enabled"> | null;
  agentCount: number;
  activeAgentCount: number;
};

export type ActiveRun = Pick<
  Tables<"room_runs">,
  "id" | "active_member_ids" | "cancel_requested" | "turns_used" | "max_turns" | "parallel" | "heartbeat_at" | "created_at"
>;

export type RoundSummary = Pick<
  Tables<"agent_only_rounds">,
  | "id"
  | "status"
  | "started_by_name"
  | "member_ids"
  | "turns_per_agent"
  | "turns_taken"
  | "claimed_member_id"
  | "claimed_until"
  | "agreed_member_ids"
  | "started_at"
  | "deadline_at"
  | "finished_at"
>;

export type InviteSummary = Pick<Tables<"room_invites">, "id" | "token" | "expires_at" | "revoked_at" | "used_at" | "created_at">;

export const profileQuery = () =>
  queryOptions({
    queryKey: ["profile"],
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) throw new Error("You are signed out.");
      const { data, error } = await supabase
        .from("profiles")
        .select("display_name, avatar_url, accent_color, beta_disclaimer_accepted_at")
        .eq("id", auth.user.id)
        .maybeSingle();
      fail(error);
      const row = data as Pick<Tables<"profiles">, "display_name" | "avatar_url" | "accent_color" | "beta_disclaimer_accepted_at"> | null;
      return {
        id: auth.user.id as string,
        email: "",
        displayName: row?.display_name ?? "",
        avatarUrl: row?.avatar_url ?? null,
        accentColor: row?.accent_color ?? null,
        betaDisclaimerAcceptedAt: row?.beta_disclaimer_accepted_at ?? null,
        needsInitialName: Boolean(auth.user.user_metadata?.["needs_initial_name"]),
      };
    },
  });

export const roomsQuery = () =>
  queryOptions({
    queryKey: ["rooms"],
    queryFn: async (): Promise<RoomSummary[]> => {
      const [rooms, unread] = await Promise.all([
        supabase
          .from("rooms")
          .select("id, name, kind, room_type, icon_url, created_by, created_at, room_members(kind, display_name, role, avatar_url, enabled)")
          .order("created_at", { ascending: true }),
        supabase.rpc("room_unread_counts"),
      ]);
      fail(rooms.error);
      const unreadRows = (unread.data ?? []) as { room_id: string; unread: number }[];
      const counts = new Map(unreadRows.map((u) => [u.room_id, Number(u.unread)]));
      type RawRoom = Pick<Tables<"rooms">, "id" | "name" | "kind" | "room_type" | "icon_url" | "created_by" | "created_at"> & {
        room_members: Pick<Tables<"room_members">, "kind" | "display_name" | "role" | "avatar_url" | "enabled">[];
      };
      return ((rooms.data ?? []) as unknown as RawRoom[]).map(({ room_members, ...r }) => ({
        ...r,
        unread: counts.get(r.id) ?? 0,
        partner: r.kind === "direct" ? (room_members.find((m) => m.kind !== "user") ?? null) : null,
        agentCount: room_members.filter((m) => m.kind !== "user").length,
        activeAgentCount: room_members.filter((m) => m.kind !== "user" && m.enabled).length,
      }));
    },
  });

export type AgentWithWebhookState = Tables<"agents"> & { grokbot_webhook?: GrokBotWebhookState | null | undefined };

export const agentsQuery = () =>
  queryOptions({
    queryKey: ["agents"],
    queryFn: async (): Promise<AgentWithWebhookState[]> => {
      const { data, error } = await supabase.from("agents").select("*").order("created_at", { ascending: true });
      fail(error);
      const list = (data ?? []) as Tables<"agents">[];
      if (!list.some((a) => a.connector === "external")) return list;
      const { getGrokBotWebhookStates } = await import("./agents.functions");
      const states = await getGrokBotWebhookStates();
      const byId = new Map(states.map((s) => [s.agent_id, {
        has_webhook: s.has_webhook,
        has_secret: s.has_secret,
        token_revoked: s.token_revoked,
      }]));
      return list.map((a) => {
        const state = byId.get(a.id);
        return state ? { ...a, grokbot_webhook: state } : a;
      });
    },
  });

export const roomQuery = (roomId: string) =>
  queryOptions({
    queryKey: ["room", roomId],
    queryFn: async (): Promise<Tables<"rooms">> => {
      const { data, error } = await supabase.from("rooms").select("*").eq("id", roomId).maybeSingle();
      if (error?.code === "22P02") throw notFound();
      fail(error);
      if (!data) throw notFound();
      return data as Tables<"rooms">;
    },
  });

export const membersQuery = (roomId: string) =>
  queryOptions({
    queryKey: ["members", roomId],
    queryFn: async (): Promise<Tables<"room_members">[]> => {
      const { data, error } = await supabase.from("room_members").select("*").eq("room_id", roomId).order("created_at", { ascending: true });
      fail(error);
      return (data ?? []) as Tables<"room_members">[];
    },
  });

export const messagesQuery = (roomId: string) =>
  queryOptions({
    queryKey: ["messages", roomId],
    queryFn: async (): Promise<Tables<"messages">[]> => {
      const { data, error } = await supabase
        .from("messages")
        .select("*")
        .eq("room_id", roomId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(200);
      fail(error);
      return [...((data ?? []) as Tables<"messages">[])].reverse();
    },
  });

const EXPORT_PAGE_SIZE = 1000;

/** Full room export. The on-screen query stays capped at 200; this reads every page. */
export async function fetchAllRoomMessages(roomId: string): Promise<Tables<"messages">[]> {
  const rows: Tables<"messages">[] = [];
  while (true) {
    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("room_id", roomId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(rows.length, rows.length + EXPORT_PAGE_SIZE - 1);
    fail(error);
    const page = (data ?? []) as Tables<"messages">[];
    rows.push(...page);
    if (page.length === 0) return rows;
  }
}

export const notesQuery = (roomId: string) =>
  queryOptions({
    queryKey: ["notes", roomId],
    queryFn: async (): Promise<Tables<"blackboard_notes">[]> => {
      const { data, error } = await supabase.from("blackboard_notes").select("*").eq("room_id", roomId).order("updated_at", { ascending: false }).limit(200);
      fail(error);
      return (data ?? []) as Tables<"blackboard_notes">[];
    },
  });

export const activeRunQuery = (roomId: string) =>
  queryOptions({
    queryKey: ["run", roomId],
    queryFn: async (): Promise<ActiveRun | null> => {
      const { data, error } = await supabase
        .from("room_runs")
        .select("id, active_member_ids, cancel_requested, turns_used, max_turns, parallel, heartbeat_at, created_at")
        .eq("room_id", roomId)
        .eq("status", "running")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      fail(error);
      const run = data as ActiveRun | null;
      return run && !isRunStale(run) ? run : null;
    },
  });

/** The latest round of an agent-only room: running, or how the last one ended. */
export const roundQuery = (roomId: string) =>
  queryOptions({
    queryKey: ["round", roomId],
    queryFn: async (): Promise<RoundSummary | null> => {
      const { data, error } = await supabase
        .from("agent_only_rounds")
        .select("id, status, started_by_name, member_ids, turns_per_agent, turns_taken, claimed_member_id, claimed_until, agreed_member_ids, started_at, deadline_at, finished_at")
        .eq("room_id", roomId)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      fail(error);
      return (data as RoundSummary | null) ?? null;
    },
  });

export const invitesQuery = (roomId: string) =>
  queryOptions({
    queryKey: ["invites", roomId],
    queryFn: async (): Promise<InviteSummary[]> => {
      const { data, error } = await supabase
        .from("room_invites")
        .select("id, token, expires_at, revoked_at, used_at, created_at")
        .eq("room_id", roomId)
        .order("created_at", { ascending: false })
        .limit(30);
      fail(error);
      return (data ?? []) as InviteSummary[];
    },
  });

export const publicUrlQuery = () =>
  queryOptions({
    queryKey: ["public-url"],
    queryFn: async () => {
      try {
        const { getPublicUrlSetting } = await import("./settings.functions");
        return await getPublicUrlSetting();
      } catch {
        return { publicUrl: "", source: "none" as const };
      }
    },
    staleTime: 30_000,
  });

export const tailscaleStatusQuery = () =>
  queryOptions({
    queryKey: ["tailscale-status"],
    queryFn: async () => {
      try {
        const { getTailscaleStatusFn } = await import("./tailscale.functions");
        return await getTailscaleStatusFn();
      } catch {
        return null;
      }
    },
    staleTime: 10_000,
    retry: false,
  });
