import { describe, expect, it, beforeAll } from "vitest";
import { LOCAL_USER_EMAIL, LOCAL_USER_ID } from "@/lib/local-db/constants";
import { createLocalSupabaseServerClient } from "@/lib/local-db/pg-supabase-adapter.server";
import { subscribeLocalDbEvents, type LocalDbEvent } from "@/lib/local-db/realtime.server";
import { createGuestProfile, resolveRequestUserId } from "@/lib/local-db/session.server";
import { getPublicUrl, setPublicUrl } from "@/lib/settings.server";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import { encryptJson, decryptJson } from "@/lib/crypto.server";

describe("local embedded PGlite runtime", () => {
  beforeAll(() => {
    process.env["AGENTROOM_PGLITE_DIR"] = ":memory:";
    process.env["AGENTROOM_LOCAL_MODE"] = "true";
  });

  it("auto-creates the local owner profile without 'Local User' or fake email", async () => {
    const client = createLocalSupabaseServerClient();
    const { data: profile, error } = await client
      .from("profiles")
      .select("id, display_name, beta_disclaimer_accepted_at")
      .eq("id", LOCAL_USER_ID)
      .single();

    expect(error).toBeNull();
    expect(profile?.id).toBe(LOCAL_USER_ID);
    expect(profile?.display_name).not.toBe("Local User");
    expect(LOCAL_USER_EMAIL).toBe("");
  });

  it("supports creating rooms, members, messages, nested selects, RPCs, and emits SSE realtime events", async () => {
    const events: LocalDbEvent[] = [];
    const unsubscribe = subscribeLocalDbEvents((ev) => events.push(ev));

    try {
      const client = createLocalSupabaseServerClient();
      const { data: room, error: roomErr } = await client
        .from("rooms")
        .insert({ name: "Local Test Room", created_by: LOCAL_USER_ID })
        .select("id, name")
        .single();

      expect(roomErr).toBeNull();
      expect(room?.name).toBe("Local Test Room");

      const { data: member, error: memErr } = await client
        .from("room_members")
        .insert({
          room_id: room.id,
          kind: "user",
          user_id: LOCAL_USER_ID,
          display_name: "Alex",
        })
        .select("id, display_name")
        .single();

      expect(memErr).toBeNull();
      expect(member?.display_name).toBe("Alex");

      const { data: roomsWithMembers, error: joinErr } = await client
        .from("rooms")
        .select("id, name, room_members(kind, display_name)")
        .eq("id", room.id);

      expect(joinErr).toBeNull();
      expect(roomsWithMembers?.[0]?.room_members).toHaveLength(1);

      const { data: msg, error: msgErr } = await client
        .from("messages")
        .insert({
          room_id: room.id,
          sender_kind: "user",
          sender_member_id: member.id,
          sender_name: "Alex",
          body: "Hello from embedded PGlite!",
        })
        .select("id, seq, body")
        .single();

      expect(msgErr).toBeNull();
      expect(msg?.seq).toBeGreaterThan(0);
      expect(msg?.body).toBe("Hello from embedded PGlite!");

      expect(events.some((e) => e.table === "rooms" && e.action === "insert")).toBe(true);
      expect(events.some((e) => e.table === "messages" && e.action === "insert" && e.roomId === room.id)).toBe(true);

      const { data: unread, error: rpcErr } = await client.rpc("room_unread_counts");
      expect(rpcErr).toBeNull();
      expect(Array.isArray(unread)).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it("persists configurable PUBLIC_URL in app_settings and never defaults to agentroom.org", async () => {
    const initial = await getPublicUrl();
    expect(initial.publicUrl).not.toContain("agentroom.org");

    const saved = await setPublicUrl("https://my-tunnel.example.com/extra/path");
    expect(saved.publicUrl).toBe("https://my-tunnel.example.com");

    const readBack = await getPublicUrl();
    expect(readBack.publicUrl).toBe("https://my-tunnel.example.com");
    expect(readBack.source).toBe("database");

    await setPublicUrl("");
    const cleared = await getPublicUrl();
    expect(cleared.publicUrl).toBe("");
  });

  it("creates guest profiles with chosen display names and resolves them from the guest cookie", async () => {
    const { userId, setCookieHeader } = await createGuestProfile("Giulia");
    expect(userId).not.toBe(LOCAL_USER_ID);
    expect(setCookieHeader).toContain("agentroom_user=");

    const cookiePair = setCookieHeader.split(";")[0]!;
    const req = new Request("http://localhost:3000/app", { headers: { cookie: cookiePair } });
    const resolved = await resolveRequestUserId(req);
    expect(resolved).toBe(userId);

    const ownerReq = new Request("http://localhost:3000/app");
    expect(await resolveRequestUserId(ownerReq)).toBe(LOCAL_USER_ID);
  });

  it("treats SMTP as optional when SMTP_HOST is not configured", async () => {
    const prev = process.env["SMTP_HOST"];
    delete process.env["SMTP_HOST"];
    try {
      const res = await sendTemplateEmail("muse-wake", "test@muse.ai");
      expect(res).toEqual({ sent: false, reason: "smtp_not_configured" });
    } finally {
      if (prev !== undefined) process.env["SMTP_HOST"] = prev;
    }
  });

  it("auto-generates a local encryption key when TOKEN_ENCRYPTION_KEY is unset", async () => {
    const prev = process.env["TOKEN_ENCRYPTION_KEY"];
    delete process.env["TOKEN_ENCRYPTION_KEY"];
    try {
      const enc = await encryptJson({ apiKey: "test-local-key" });
      const dec = await decryptJson<{ apiKey: string }>(enc);
      expect(dec.apiKey).toBe("test-local-key");
    } finally {
      if (prev !== undefined) process.env["TOKEN_ENCRYPTION_KEY"] = prev;
    }
  });
});
