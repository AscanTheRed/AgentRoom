import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { grokBotActivationPrompt } from "@/lib/tailscale";

const dialog = readFileSync("src/components/agentroom/AgentDialog.tsx", "utf8");
const install = readFileSync("src/components/agentroom/IncomingAccessStep.tsx", "utf8");
const connect = readFileSync("src/components/agentroom/ConnectAgentStep.tsx", "utf8");
const panel = readFileSync("src/components/agentroom/PublicUrlConfig.tsx", "utf8");

describe("incoming agent five-screen wizard", () => {
  it("counts five steps on the first screen when Incoming agent is selected", () => {
    expect(dialog).toContain('tab === "openai" ? 4 : isLocal ? 3 : isExternal ? 5 : 2');
  });

  it("walks new incoming agents through install, serve, details and connect screens", () => {
    for (const text of [
      'setStep("ts-install")',
      'step === "ts-install"',
      'step === "ts-serve"',
      'step === "connect"',
      "Step 2 of 5 — install Tailscale and sign in.",
      "Step 3 of 5 — start Tailscale Serve and confirm the address.",
      "Step 4 of 5 — fill in the agent's details.",
      "Step 5 of 5 — connect",
    ]) {
      expect(dialog).toContain(text);
    }
  });

  it("does not put the External access panel on the new-agent details screen", () => {
    expect(dialog).toContain('{agent && <PublicUrlConfig compact idPrefix="agent-public-url" context="agent" />}');
  });

  it("updates the already-created agent instead of creating a duplicate after Back", () => {
    expect(dialog).toContain("createdId ? { id: createdId }");
    expect(dialog).toContain('createdId ? "Save & continue" : "Save & create token"');
  });

  it("always shows Tailscale instructions and an always-visible download button", () => {
    expect(install).toContain("Download Tailscale");
    expect(install).toContain("Already set up — just press Continue.");
    expect(install).toContain("Use Cloudflare or a custom URL");
    expect(install).toContain("tailscale serve --bg");
  });

  it("orders step 5 as instructions, token, then webhook", () => {
    const instructions = connect.indexOf("1. Instructions for Grok Bot");
    const token = connect.indexOf("2. Give it the token");
    const webhook = connect.indexOf("3. Webhook (optional)");
    expect(instructions).toBeGreaterThan(-1);
    expect(token).toBeGreaterThan(instructions);
    expect(webhook).toBeGreaterThan(token);
    expect(connect).toContain("Test webhook");
    expect(connect).toContain("MuseActivation");
  });

  it("labels the compact Tailscale row with an obvious way to view the steps", () => {
    expect(panel).toContain("View Tailscale steps");
  });

  it("tells Grok Bot to send the token only to the configured endpoint host", () => {
    const prompt = grokBotActivationPrompt({ agentName: "Grok Bot", publicUrl: "https://demo-pc.tail9999.ts.net" });
    expect(prompt).toContain("Send the token only to that endpoint, on the same host as the address above.");
    expect(prompt).toContain("on a different host, do not send the token there");
    expect(prompt).toContain("https://demo-pc.tail9999.ts.net/api/public/room-mcp");
  });
});


describe("incoming agent types", () => {
  const choice = readFileSync("src/components/agentroom/IncomingKindChoice.tsx", "utf8");
  const muse = readFileSync("src/components/agentroom/MuseFields.tsx", "utf8");
  const migration = readFileSync("drizzle/migrations/0031_incoming_agent_kind.sql", "utf8");
  const room = readFileSync("src/components/agentroom/RoomSettingsDialog.tsx", "utf8");

  it("offers Grok Bot, Muse and Other instead of the Starting example dropdown", () => {
    expect(choice).toContain('title: "Grok Bot"');
    expect(choice).toContain('title: "Muse"');
    expect(choice).toContain('title: "Other"');
    expect(dialog).toContain("<IncomingKindChoice");
    expect(dialog).not.toContain("Starting example");
  });

  it("shows the Muse email without the Muse switch when Muse is its own type", () => {
    expect(muse).toContain("{!emailOnly && (");
    expect(dialog).toContain('incomingKind === "muse" && <MuseFields');
  });

  it("warns when a Grok Bot webhook is empty without blocking save", () => {
    expect(connect).toContain("grokbot-webhook-warning");
    expect(connect).toContain("needed for Grok Bot to wake up");
    expect(connect).toContain("You can still finish now");
  });

  it("backfills existing agents safely: Muse stays Muse, everything else becomes Other", () => {
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS incoming_kind text");
    expect(migration).toContain("CASE WHEN is_muse THEN 'muse' ELSE 'other' END");
    expect(migration).toContain("room_mcp_tokens");
  });

  it("uses the same three types in Room settings", () => {
    expect(room).toContain("<IncomingKindChoice");
    expect(room).toContain("emailOnly");
  });
});
