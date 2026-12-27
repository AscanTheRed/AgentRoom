// Pure rules for invite links: each link lets one person in, once, and expires after 7 days if unused.

export const INVITE_DAYS = 7;
export type InviteStatus = "active" | "used" | "revoked" | "expired";

export interface InviteState {
  used_at: string | null;
  revoked_at: string | null;
  expires_at: string;
}

export function inviteStatus(invite: InviteState, now: number = Date.now()): InviteStatus {
  if (invite.used_at) return "used";
  if (invite.revoked_at) return "revoked";
  if (new Date(invite.expires_at).getTime() <= now) return "expired";
  return "active";
}

const REJECTION: Record<Exclude<InviteStatus, "active">, string> = {
  used: "This invite link has already been used. Each link works once: ask the room owner for a new one.",
  revoked: "This invite link was revoked by the room owner. Ask them for a new one.",
  expired: "This invite link expired. Links last 7 days: ask the room owner for a new one.",
};

/** Why a link cannot be used, or null when it can. */
export function inviteRejection(status: InviteStatus): string | null {
  return status === "active" ? null : REJECTION[status];
}

export const INVITE_STATUS_LABEL: Record<InviteStatus, string> = { active: "Active", used: "Used", revoked: "Revoked", expired: "Expired" };
