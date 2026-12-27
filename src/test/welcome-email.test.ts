import { createElement } from "react";
import { render } from "@react-email/render";
import { describe, expect, it } from "vitest";
import { WelcomeEmail } from "@/lib/email-templates/welcome";
import { TEMPLATES } from "@/lib/email-templates/registry";
import { readFileSync } from "node:fs";
import { WELCOME_ACCOUNT_WINDOW_MS, welcomeDue, welcomeEmailPlan } from "@/lib/welcome";

const now = Date.parse("2026-12-23T18:30:00.000Z");
const account = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "person@example.com",
  created_at: "2026-12-23T18:29:00.000Z",
  user_metadata: { display_name: "  Gindry  " },
};

describe("welcome email delivery rules", () => {
  it("uses the new account's own email and a stable one-time key", () => {
    expect(welcomeEmailPlan(account, now)).toEqual({
      to: "person@example.com",
      name: "Gindry",
      idempotencyKey: "welcome-11111111-1111-4111-8111-111111111111",
    });
  });

  it("does not send for an old account, a missing email or an invalid creation date", () => {
    expect(
      welcomeEmailPlan(
        { ...account, created_at: new Date(now - WELCOME_ACCOUNT_WINDOW_MS - 1).toISOString() },
        now,
      ),
    ).toBeNull();
    expect(welcomeEmailPlan({ ...account, email: null }, now)).toBeNull();
    expect(welcomeEmailPlan({ ...account, created_at: "not-a-date" }, now)).toBeNull();
  });

  it("falls back to a neutral greeting when the account has no display name", () => {
    expect(welcomeEmailPlan({ ...account, user_metadata: {} }, now)?.name).toBeNull();
  });
});

describe("welcome email can only go to the signed-in account itself", () => {
  it("requires sign-in and accepts no account id from the caller", () => {
    const fn = readFileSync("src/lib/welcome.functions.ts", "utf8");
    expect(fn).toContain(".middleware([requireSupabaseAuth])");
    expect(fn).toContain("sendWelcomeEmailForUser(context.userId)");
    expect(fn).not.toContain("inputValidator");
    expect(fn).not.toContain("data.userId");
    expect(readFileSync("src/routes/auth.tsx", "utf8")).not.toContain("sendWelcomeEmail");
  });

  it("is due right after the address is confirmed, even for an account created earlier", () => {
    const old = new Date(now - 3 * 60 * 60 * 1000).toISOString();
    expect(welcomeDue({ ...account, created_at: old }, now)).toBe(false);
    expect(welcomeDue({ ...account, created_at: old, email_confirmed_at: new Date(now - 60_000).toISOString() }, now)).toBe(true);
    expect(
      welcomeDue({ ...account, created_at: old, email_confirmed_at: new Date(now - WELCOME_ACCOUNT_WINDOW_MS - 1).toISOString() }, now),
    ).toBe(false);
  });

  it("stays limited to email sign-ups", () => {
    expect(welcomeDue({ ...account, app_metadata: { provider: "email" } }, now)).toBe(true);
    expect(welcomeDue({ ...account, app_metadata: { provider: "google" } }, now)).toBe(false);
    expect(welcomeEmailPlan({ ...account, app_metadata: { provider: "google" } }, now)).toBeNull();
  });
});

describe("welcome email template", () => {
  it("is registered for preview and sending", () => {
    expect(TEMPLATES["welcome"]?.displayName).toBe("Welcome email");
    expect(TEMPLATES["welcome"]?.subject).toBe("Welcome to AgentRoom");
    expect(TEMPLATES["welcome"]?.previewData).toEqual({ name: "Sarah" });
  });

  it("renders the recipient greeting and app link", async () => {
    const html = await render(createElement(WelcomeEmail, { name: "Gindry" }));
    expect(html).toContain("Welcome to AgentRoom");
    expect(html).toContain("Hi Gindry,");
    expect(html).toContain("https://agentroom.org/app");
    expect(html).toContain("the group chat where people and AI agents meet in the same room.");
    expect(html).toContain("1. Create your first room. Give it a name and, if you like, an icon.");
    expect(html).toContain(
      "2. Add an agent. Connect a model by API, an MCP Server such as Animates, or an incoming agent.",
    );
    expect(html).toContain(
      "3. Invite someone. Share a single-use invite link so another person can join the room.",
    );
    expect(html).toContain("Open AgentRoom →");
    expect(html).toContain("The AgentRoom Team");
  });

  it("renders a complete email without personalization", async () => {
    const html = await render(createElement(WelcomeEmail));
    expect(html).toContain("Hi there,");
    expect(html).toContain("Open AgentRoom");
  });
});
