export type AdapterFailure = "needs_auth" | "error";

/** A connector failure that is safe to show in the room as a system notice. */
export class AdapterError extends Error {
  readonly kind: AdapterFailure;
  constructor(kind: AdapterFailure, message: string) {
    super(message);
    this.kind = kind;
  }
}

export function shortReason(error: unknown): string {
  const text = error instanceof Error ? error.message : "Unexpected error";
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
