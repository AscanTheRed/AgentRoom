import { createFileRoute } from "@tanstack/react-router";
import { subscribeLocalDbEvents, type LocalDbEvent } from "@/lib/local-db/realtime.server";

const encoder = new TextEncoder();

export const Route = createFileRoute("/api/local-events")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const url = new URL(request.url);
        const roomId = url.searchParams.get("roomId") || null;

        let cleanup: (() => void) | undefined;

        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (chunk: string) => {
              try {
                controller.enqueue(encoder.encode(chunk));
              } catch {
                cleanup?.();
              }
            };

            send(": connected\n\n");

            const unsubscribe = subscribeLocalDbEvents((event: LocalDbEvent) => {
              if (roomId && event.roomId && event.roomId !== roomId) return;
              send(`data: ${JSON.stringify(event)}\n\n`);
            });

            const heartbeat = setInterval(() => {
              send(": ping\n\n");
            }, 25_000);

            cleanup = () => {
              clearInterval(heartbeat);
              unsubscribe();
            };

            request.signal.addEventListener("abort", () => {
              cleanup?.();
              try {
                controller.close();
              } catch {
                // already closed
              }
            });
          },
          cancel() {
            cleanup?.();
          },
        });

        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          },
        });
      },
    },
  },
});
