// In-process pub/sub bus for local SSE realtime updates (replaces cloud Supabase Realtime).

export interface LocalDbEvent {
  table: string;
  action: "insert" | "update" | "upsert" | "delete" | "rpc";
  roomId?: string | undefined;
  ts: number;
}

type Listener = (event: LocalDbEvent) => void;

const listeners = new Set<Listener>();

export function emitLocalDbEvent(event: Omit<LocalDbEvent, "ts">): void {
  if (listeners.size === 0) return;
  const payload: LocalDbEvent = { ...event, ts: Date.now() };
  for (const listener of listeners) {
    try {
      listener(payload);
    } catch {
      // Never let one broken SSE subscriber disrupt writes or other subscribers.
    }
  }
}

export function subscribeLocalDbEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
