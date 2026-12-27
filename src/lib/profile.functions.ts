import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { accentColorSchema } from "./accent-colors";
import * as profile from "./profile.server";

export const saveProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ displayName: z.string().trim().min(1).max(60), avatar: z.string().trim().max(1000).nullable(), accentColor: accentColorSchema.optional() }).parse(d),
  )
  .handler(({ data, context }) => profile.saveProfile(context.userId, data));

/** Records that the signed-in person approved the one-time Beta & Non-Profit notice. */
export const acceptBetaDisclaimer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => profile.acceptBetaDisclaimer(context.userId));
