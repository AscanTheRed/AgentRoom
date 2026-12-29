// Pure plain-text formatting for room exports.
export interface RoomChatLogMessage {
  createdAt: string;
  senderName: string;
  senderKind: string;
  senderRole: string | null;
  body: string;
  imageDescription?: string | null | undefined;
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function formatChatLogTimestamp(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 19)} UTC`;
}

function senderDescription(message: RoomChatLogMessage): string {
  if (message.senderKind === "user") return "Human";
  if (message.senderKind === "system") return "System";
  if (message.senderRole) return titleCase(message.senderRole);
  if (message.senderKind === "external") return "Incoming agent";
  return "Agent";
}

/** A complete room transcript, oldest message first, including system notices. */
export function formatRoomChatLog(input: { roomName: string; messages: RoomChatLogMessage[]; exportedAt: Date }): string {
  const lines = [
    "AgentRoom chat log",
    `Room: ${input.roomName}`,
    `Exported: ${formatChatLogTimestamp(input.exportedAt)}`,
    `Messages: ${input.messages.length}`,
  ];
  if (input.messages.length === 0) lines.push("", "No messages yet.");
  for (const message of input.messages) {
    const bodyLines: string[] = [];
    if (message.body.trim()) bodyLines.push(message.body);
    if (message.imageDescription?.trim()) bodyLines.push(`[Image: ${message.imageDescription.trim()}]`);
    lines.push(
      "",
      "----------------------------------------",
      `${formatChatLogTimestamp(message.createdAt)} · ${message.senderName} (${senderDescription(message)})`,
      bodyLines.join("\n") || message.body,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Lowercase ASCII filename part, safe across browsers and operating systems. */
export function chatLogSlug(value: string, fallback = "room"): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || fallback;
}

export function roomChatLogFilename(roomName: string, exportedAt: Date): string {
  return `${chatLogSlug(roomName)}-chat-log-${exportedAt.toISOString().slice(0, 10)}.txt`;
}
