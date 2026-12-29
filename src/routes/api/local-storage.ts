import fs from "node:fs";
import path from "node:path";
import { createFileRoute } from "@tanstack/react-router";
import { isLocalModeServer } from "@/lib/local-db/constants";
import { resolveLocalStoragePath } from "@/lib/local-db/pg-supabase-adapter.server";
import { getLocalDb } from "@/lib/local-db/pglite.server";
import { resolveRequestUserId } from "@/lib/local-db/session.server";
import { CHAT_IMAGES_BUCKET } from "@/lib/vision";

function guessContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".svg") return "image/svg+xml";
  return "application/octet-stream";
}

export const Route = createFileRoute("/api/local-storage")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isLocalModeServer()) return new Response("Not found", { status: 404 });
        const url = new URL(request.url);
        const bucket = url.searchParams.get("bucket") ?? "";
        const objectPath = url.searchParams.get("path") ?? "";
        if (!bucket || !objectPath) return new Response("Bad request", { status: 400 });
        try {
          if (bucket === CHAT_IMAGES_BUCKET) {
            const roomId = objectPath.replace(/^\/+/, "").split("/")[0] ?? "";
            if (!/^[0-9a-f-]{36}$/i.test(roomId)) return new Response("Bad request", { status: 400 });
            const userId = await resolveRequestUserId(request);
            const db = await getLocalDb();
            const member = await db.query<{ id: string }>(
              "SELECT id::text FROM public.room_members WHERE room_id = $1::uuid AND user_id = $2::uuid LIMIT 1",
              [roomId, userId],
            );
            if (member.rows.length === 0) return new Response("Forbidden", { status: 403 });
          }
          const filePath = resolveLocalStoragePath(bucket, objectPath);
          if (!fs.existsSync(filePath)) return new Response("Not found", { status: 404 });
          const bytes = fs.readFileSync(filePath);
          return new Response(bytes, {
            status: 200,
            headers: {
              "Content-Type": guessContentType(filePath),
              "Cache-Control": "private, max-age=3600",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch {
          return new Response("Bad request", { status: 400 });
        }
      },
      POST: async ({ request }) => {
        if (!isLocalModeServer()) return new Response("Not found", { status: 404 });
        const url = new URL(request.url);
        const bucket = url.searchParams.get("bucket") ?? "";
        const objectPath = url.searchParams.get("path") ?? "";
        if (!bucket || !objectPath) return new Response("Bad request", { status: 400 });
        if (bucket === CHAT_IMAGES_BUCKET) return new Response("Forbidden", { status: 403 });
        try {
          const filePath = resolveLocalStoragePath(bucket, objectPath);
          fs.mkdirSync(path.dirname(filePath), { recursive: true });
          const buf = new Uint8Array(await request.arrayBuffer());
          fs.writeFileSync(filePath, buf);
          return new Response(JSON.stringify({ path: objectPath }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        } catch {
          return new Response("Bad request", { status: 400 });
        }
      },
    },
  },
});
