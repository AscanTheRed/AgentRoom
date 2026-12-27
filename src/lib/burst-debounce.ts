// A person often sends several short messages in a row. The agents are asked to reply once, for
// the latest message of such a burst, instead of once per message. Pure timing rules plus a tiny
// timer wrapper; covered by src/test/burst-debounce.test.ts.

/** Quiet time after the latest message before the agents are asked. */
export const BURST_IDLE_MS = 800;
/** The longest a burst is held back, counted from its first message. */
export const BURST_MAX_MS = 2000;

export interface Burst {
  firstAt: number;
  lastAt: number;
  /** The latest message of the burst: the one the agents are asked to reply to. */
  messageId: string;
}

/** Adds a message to the burst being collected (or starts one). */
export function addToBurst(burst: Burst | null, messageId: string, now: number): Burst {
  return { firstAt: burst?.firstAt ?? now, lastAt: now, messageId };
}

/** When the burst fires: 800 ms after its latest message, but never later than 2 s after its first. */
export function burstFireAt(burst: Burst): number {
  return Math.min(burst.lastAt + BURST_IDLE_MS, burst.firstAt + BURST_MAX_MS);
}

export interface BurstDebouncer {
  /** A message was saved: (re)schedules the single trigger for the burst. */
  push(messageId: string): void;
  /** Drops the pending trigger. Saved messages are untouched. */
  cancel(): void;
  /** Asks at once for this message, in place of whatever was pending (it is not asked twice). */
  fireNow(messageId: string): void;
  pending(): boolean;
}

/** Calls `onFire` once per burst, with the id of its latest message. */
export function createBurstDebouncer(onFire: (messageId: string) => void, now: () => number = Date.now): BurstDebouncer {
  let burst: Burst | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    push(messageId) {
      burst = addToBurst(burst, messageId, now());
      clear();
      timer = setTimeout(
        () => {
          const fired = burst;
          burst = null;
          timer = null;
          if (fired) onFire(fired.messageId);
        },
        Math.max(0, burstFireAt(burst) - now()),
      );
    },
    cancel() {
      clear();
      burst = null;
    },
    fireNow(messageId) {
      clear();
      burst = null;
      onFire(messageId);
    },
    pending: () => burst !== null,
  };
}
