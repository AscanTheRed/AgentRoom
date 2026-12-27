// Runs work after the response has been sent. On the published app (Workers) the request's
// waitUntil keeps it alive; elsewhere it is fire-and-forget. Never throws, never blocks the caller.
import { AsyncLocalStorage } from "node:async_hooks";

type WaitUntil = (promise: Promise<unknown>) => void;

const requestWaitUntil = new AsyncLocalStorage<WaitUntil>();

/** Called once per request by src/server.ts with the platform's execution context. */
export function withRequestContext<T>(ctx: unknown, fn: () => T): T {
  const candidate = ctx && typeof ctx === "object" ? (ctx as { waitUntil?: unknown }).waitUntil : undefined;
  if (typeof candidate !== "function") return fn();
  const waitUntil: WaitUntil = (promise) => (candidate as WaitUntil).call(ctx, promise);
  return requestWaitUntil.run(waitUntil, fn);
}

export function runInBackground(label: string, task: () => Promise<unknown>): void {
  let promise: Promise<unknown>;
  try {
    promise = task().catch((error: unknown) => {
      console.error(`${label} failed`, error instanceof Error ? error.name : "unknown error");
    });
  } catch {
    console.error(`${label} failed to start`);
    return;
  }
  try {
    requestWaitUntil.getStore()?.(promise);
  } catch {
    // The request has already ended: the task still runs as fire-and-forget.
  }
}
