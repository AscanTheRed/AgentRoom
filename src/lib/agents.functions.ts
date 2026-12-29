import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { agentAccentColorSchema } from "./accent-colors";
import * as agents from "./agents.server";
import { isMuseEmail, MUSE_EMAIL_ERROR } from "./muse";
import { fetchProviderModels as loadProviderModels, testProviderModel as runModelTest } from "./provider-models.server";
import { detectServerAgentVision } from "./vision.server";

const id = z.string().uuid();

const saveSchema = z.object({
  id: id.optional(),
  name: z.string().trim().min(1).max(60),
  role: z.enum(["companion", "advisor", "specialist"]),
  connector: z.enum(["mcp_remote", "openai_compatible", "external", "local_browser"]),
  // Local LLM agents only: the runner picked in the wizard. It marks the agent as a Local LLM agent on both roads.
  localRunner: z.enum(["lmstudio", "ollama", "atomic", "custom"]).optional(),
  baseUrl: z.string().trim().max(500).optional(),
  model: z.string().trim().max(120).optional(),
  apiKey: z.string().trim().max(500).optional(),
  systemPrompt: z.string().max(8000).optional(),
  canWriteBlackboard: z.boolean().optional(),
  supportsVision: z.boolean().nullable().optional(),
  mcpUrl: z.string().trim().max(500).optional(),
  avatar: z.string().trim().max(1000).nullable().optional(),
  appearance: z.string().max(2000).nullable().optional(),
  accentColor: agentAccentColorSchema.optional(),
  webhookUrl: z.string().trim().max(2000).nullable().optional(),
  webhookSecret: z.string().max(500).nullable().optional(),
  webhookTrigger: z.enum(["all", "mention"]).optional(),
  isMuse: z.boolean().optional(),
  incomingKind: z.enum(["grokbot", "muse", "other"]).optional(),
  museEmail: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || isMuseEmail(v), MUSE_EMAIL_ERROR)
    .nullable()
    .optional(),
});

export const saveAgent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => saveSchema.parse(d))
  .handler(({ data, context }) => agents.saveAgent(context.userId, data));

export const deleteAgent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ agentId: id }).parse(d))
  .handler(({ data, context }) => agents.deleteAgent(context.userId, data.agentId));

export const startAgentOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ agentId: id, origin: z.string().url().max(300) }).parse(d))
  .handler(({ data, context }) => agents.startAgentOAuth(context.userId, data.agentId, data.origin));

export const getGrokBotWebhookStates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => agents.listGrokBotWebhookStates(context.userId));

export const getExternalAgentAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ agentId: id }).parse(d))
  .handler(({ data, context }) => agents.getExternalAgentAccess(context.userId, data.agentId));

export const regenerateExternalAgentToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ agentId: id }).parse(d))
  .handler(({ data, context }) => agents.regenerateExternalAgentToken(context.userId, data.agentId));

export const revokeExternalAgentToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ agentId: id }).parse(d))
  .handler(({ data, context }) => agents.revokeExternalAgentToken(context.userId, data.agentId));

export const testExternalAgentWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ agentId: id }).parse(d))
  .handler(({ data, context }) => agents.testExternalAgentWebhook(context.userId, data.agentId));

/** The models a service offers, for the API agent wizard. With `agentId` and no key, the caller's own stored key is used. */
export const fetchProviderModels = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ baseUrl: z.string().trim().min(1).max(500), apiKey: z.string().trim().max(500).optional(), agentId: id.optional() }).parse(d))
  .handler(({ data, context }) => loadProviderModels(context.userId, data));

/** "Test model": one tiny chat completion. With `agentId` and no key, the caller's own stored key is used. The key is never returned. */
export const detectAgentVision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        baseUrl: z.string().trim().min(1).max(500),
        model: z.string().trim().min(1).max(120),
        runner: z.enum(["lmstudio", "ollama", "atomic", "custom"]).nullable().optional(),
        apiKey: z.string().trim().max(500).optional(),
        agentId: id.optional(),
      })
      .parse(d),
  )
  .handler(({ data, context }) => detectServerAgentVision(context.userId, data));

export const testProviderModel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ baseUrl: z.string().trim().min(1).max(500), model: z.string().trim().min(1).max(120), apiKey: z.string().trim().max(500).optional(), agentId: id.optional() }).parse(d),
  )
  .handler(({ data, context }) => runModelTest(context.userId, data));
