import { describe, expect, it } from "vitest";

import { googleOAuthCallback, safeReturnPath } from "@/lib/auth";

describe("Google sign-in return URL", () => {
  it("returns to the public auth page", () => {
    expect(googleOAuthCallback("https://agentrooms.lovable.app")).toBe("https://agentrooms.lovable.app/auth");
  });

  it("carries an in-app destination without using it as the OAuth callback", () => {
    const callback = new URL(googleOAuthCallback("https://agentrooms.lovable.app", "/app/room-123"));

    expect(callback.pathname).toBe("/auth");
    expect(callback.searchParams.get("redirect")).toBe("/app/room-123");
  });

  it.each(["https://outside.example", "//outside.example", "app", "", 42])("rejects an unsafe return path: %s", (value) => {
    expect(safeReturnPath(value)).toBeUndefined();
    expect(googleOAuthCallback("https://agentrooms.lovable.app", String(value))).toBe("https://agentrooms.lovable.app/auth");
  });

  it("accepts a normal in-app path", () => {
    expect(safeReturnPath("/app/help")).toBe("/app/help");
  });
});
