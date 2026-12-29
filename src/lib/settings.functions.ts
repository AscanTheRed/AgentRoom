import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

function safeGetRequest(): Request | undefined {
  try {
    return getRequest();
  } catch {
    return undefined;
  }
}

export const getPublicUrlSetting = createServerFn({ method: "GET" }).handler(async () => {
  const { getPublicUrl } = await import("./settings.server");
  return getPublicUrl();
});

export const savePublicUrlSetting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ publicUrl: z.string().max(300) }))
  .handler(async ({ data, context }) => {
    const request = safeGetRequest();
    const { assertOwnerLocalRequest } = await import("./tailscale.server");
    await assertOwnerLocalRequest(context.userId, request);
    const { setPublicUrl } = await import("./settings.server");
    return setPublicUrl(data.publicUrl);
  });
