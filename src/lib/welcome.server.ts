import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import { welcomeEmailPlan } from "./welcome";

export async function sendWelcomeEmailForUser(userId: string): Promise<void> {
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
  if (error) throw error;

  if (!data.user) return;
  const plan = welcomeEmailPlan(data.user);
  if (!plan) return;

  await sendTemplateEmail("welcome", plan.to, {
    templateData: { name: plan.name },
    idempotencyKey: plan.idempotencyKey,
  });
}
