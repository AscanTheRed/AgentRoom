import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Sends the signed-in caller's own one-time welcome email. Takes no input: nobody can name another account. */
export const sendWelcomeEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { sendWelcomeEmailForUser } = await import("./welcome.server");
    await sendWelcomeEmailForUser(context.userId);
  });
