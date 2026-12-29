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

export const getTailscaleStatusFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const request = safeGetRequest();
    const { assertOwnerLocalRequest, detectListeningPort, getTailscaleStatus } = await import("./tailscale.server");
    await assertOwnerLocalRequest(context.userId, request);
    const port = detectListeningPort(request);
    return getTailscaleStatus({ port });
  });

export const startTailscaleLoginFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const request = safeGetRequest();
    const { assertOwnerLocalRequest, startTailscaleLogin } = await import("./tailscale.server");
    await assertOwnerLocalRequest(context.userId, request);
    return startTailscaleLogin();
  });

export const startTailscaleServeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const request = safeGetRequest();
    const { assertOwnerLocalRequest, detectListeningPort, startTailscaleServe } = await import("./tailscale.server");
    await assertOwnerLocalRequest(context.userId, request);
    const port = detectListeningPort(request);
    return startTailscaleServe({ port });
  });

export const verifyTailscaleAddressFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ url: z.string().trim().min(1).max(300) }))
  .handler(async ({ data, context }) => {
    const request = safeGetRequest();
    const { assertOwnerLocalRequest, verifyTailscaleAddress } = await import("./tailscale.server");
    await assertOwnerLocalRequest(context.userId, request);
    return verifyTailscaleAddress({ url: data.url });
  });
