import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const help = readFileSync("src/components/agentroom/HelpTip.tsx", "utf8");
const presence = readFileSync("src/components/agentroom/RoomPresence.tsx", "utf8");
const roundPanel = readFileSync("src/components/agentroom/RoundPanel.tsx", "utf8");
const roomPage = readFileSync("src/routes/_authenticated/app.$roomId.tsx", "utf8");
const settings = readFileSync("src/components/agentroom/RoomSettingsDialog.tsx", "utf8");

const header = roomPage.slice(roomPage.indexOf("<header"), roomPage.indexOf("</header>"));
const roundBar = roundPanel.slice(roundPanel.indexOf("export function RoundBar"), roundPanel.indexOf("export function ScheduleSettings"));
const hoverHelp = help.slice(help.indexOf("export function HoverHelp"), help.indexOf("export function Hint"));

describe("Room header and agent-only bar help cleanup", () => {
  it("uses the existing Radix tooltip with a 600 ms delay and readable rich content", () => {
    expect(hoverHelp).toContain("<TooltipProvider delayDuration={600} skipDelayDuration={0}>");
    expect(hoverHelp).toContain("<TooltipTrigger asChild>{children}</TooltipTrigger>");
    expect(hoverHelp).toContain("<TooltipContent");
    expect(hoverHelp).toContain("w-96 max-w-[calc(100vw-2rem)]");
    expect(hoverHelp).toContain("text-left text-xs leading-relaxed");
    expect(hoverHelp).not.toContain("Popover");
  });

  it("removes both info icons from the room header without replacing the short button hints", () => {
    expect(header).not.toContain("<HelpTip");
    expect(header).not.toContain("data-help-tip");
    expect(header).toContain("<RoomTypeBadge room={room}");
    expect(header).toContain("hoverHelp />");
    expect(header).toContain('<HoverHelp label="Room controls"');
    expect(header).toContain('<SelectTrigger aria-label="Turn Mode" title={owner ? "Turn mode: which agents answer a message" : OWNER_ONLY_HINT}');
    expect(header).toContain('<Hint text="Summary: discussed, decided and still open">');
    expect(header).toContain('<Hint text="Room settings: members, invites, agents">');
  });

  it("puts the agent-only room controls in a second titled section on the focusable badge", () => {
    expect(presence).toContain("tabIndex={hoverHelp ? 0 : undefined}");
    expect(presence).toContain("hoverHelp && \"focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring\"");
    expect(presence).toContain('<p className="mb-1 font-medium text-foreground">Room controls</p>');
    expect(presence).toContain("<RoomControlsHelp agentOnly />");
    expect(presence).toContain("<RoomTypeExplanation agentOnly={agentOnly} />");
  });

  it("removes both info icons from the agent-only bottom bar and keeps the status keyboard-focusable", () => {
    expect(roundBar).not.toContain("<HelpTip");
    expect(roundBar).not.toContain("data-help-tip");
    expect(roundBar).toContain('label="Agent-only rounds"');
    expect(roundBar).toContain("<p tabIndex={0}");
    expect(roundBar).toContain("focus-visible:ring-2 focus-visible:ring-ring");
    expect(roundBar).toContain('<EnterRoomButton room={room} variant="outline" hoverHelp />');
  });

  it("uses hover help for both Enter room bars, including a focusable host while pending", () => {
    expect(presence).toContain('<HoverHelp label="Enter room" content={explanation}>');
    expect(presence).toContain("tabIndex={mutation.isPending ? 0 : -1}");
    expect(presence).toContain("<EnterRoomButton room={room} hoverHelp />");
  });

  it("keeps the original info icons in Room settings unchanged", () => {
    expect(settings).toContain("<RoomTypeBadge room={room} />");
    expect(settings).toContain('<EnterRoomButton room={room} variant="outline" />');
    expect(settings).toContain('<HelpTip label="Enter room and Leave room">');
    expect(presence).toContain('<HelpTip label="Room type" side="bottom">');
    expect(presence).toContain('<HelpTip label="Enter room">{explanation}</HelpTip>');
    expect(presence).toContain("hoverHelp = false");
  });
});
