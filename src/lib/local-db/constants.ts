// Constants for local-first AgentRoom (Node + embedded PGlite).

export const LOCAL_USER_ID = "00000000-0000-4000-8000-000000000001";
export const LOCAL_USER_EMAIL = "";
export const LOCAL_USER_DEFAULT_NAME = "You";
export const GUEST_COOKIE_NAME = "agentroom_user";

export function isLocalModeServer(): boolean {
  return true;
}

export function isLocalModeClient(): boolean {
  return true;
}
