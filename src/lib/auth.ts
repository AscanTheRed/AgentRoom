export function safeReturnPath(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : undefined;
}

/** OAuth always returns to the public auth page, never directly to a protected route. */
export function googleOAuthCallback(origin: string, returnPath?: string): string {
  const callback = new URL("/auth", origin);
  const target = safeReturnPath(returnPath);
  if (target) callback.searchParams.set("redirect", target);
  return callback.toString();
}
