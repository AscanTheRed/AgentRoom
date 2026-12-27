export const WELCOME_ACCOUNT_WINDOW_MS = 15 * 60 * 1000;

export interface WelcomeAccount {
  id: string;
  email?: string | null;
  created_at: string;
  email_confirmed_at?: string | null | undefined;
  app_metadata?: unknown;
  user_metadata?: unknown;
}

export interface WelcomeEmailPlan {
  to: string;
  name: string | null;
  idempotencyKey: string;
}

/**
 * Whether an account is due its welcome: an email sign-up that was created, or confirmed its
 * address, within the window. Checked in the browser to skip the call and again on the server.
 */
export function welcomeDue(account: WelcomeAccount, now = Date.now()): boolean {
  const createdAt = Date.parse(account.created_at);
  if (!account.email || !Number.isFinite(createdAt)) return false;
  const app =
    typeof account.app_metadata === "object" && account.app_metadata !== null
      ? (account.app_metadata as Record<string, unknown>)
      : {};
  const provider = app["provider"];
  if (typeof provider === "string" && provider !== "email") return false;
  const confirmedAt = account.email_confirmed_at ? Date.parse(account.email_confirmed_at) : NaN;
  const newest = Number.isFinite(confirmedAt) ? Math.max(createdAt, confirmedAt) : createdAt;
  const age = now - newest;
  return age >= 0 && age <= WELCOME_ACCOUNT_WINDOW_MS;
}

/** Only a new account can trigger its own one-time welcome, and only while signed in as itself. */
export function welcomeEmailPlan(
  account: WelcomeAccount,
  now = Date.now(),
): WelcomeEmailPlan | null {
  if (!account.email || !welcomeDue(account, now)) return null;

  const metadata =
    typeof account.user_metadata === "object" && account.user_metadata !== null
      ? (account.user_metadata as Record<string, unknown>)
      : {};
  const rawName = metadata["display_name"];
  const name = typeof rawName === "string" && rawName.trim() ? rawName.trim().slice(0, 60) : null;

  return {
    to: account.email,
    name,
    idempotencyKey: `welcome-${account.id}`,
  };
}
