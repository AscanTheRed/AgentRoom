/** Boolean-only summary of a Grok Bot agent's saved webhook settings. Never contains the secret. */
export interface GrokBotWebhookState {
  has_webhook: boolean;
  has_secret: boolean;
  token_revoked: boolean;
}

export function grokBotDisplayStatus(
  status: string,
  state: GrokBotWebhookState | null | undefined,
): string {
  if (!state) return status;
  if (state.token_revoked) return status !== "connected" ? status : "needs_auth";
  if (status !== "connected") return status;
  if (!state.has_webhook && !state.has_secret) return "missing_webhook_and_secret";
  if (!state.has_webhook) return "missing_webhook";
  if (!state.has_secret) return "missing_secret";
  return status;
}

export function agentDisplayStatus(agent: {
  status: string;
  connector?: string;
  grokbot_webhook?: GrokBotWebhookState | null | undefined;
}): string {
  if (agent.connector !== undefined && agent.connector !== "external") return agent.status;
  return grokBotDisplayStatus(agent.status, agent.grokbot_webhook);
}
