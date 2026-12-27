import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const getPublicUrlSetting = createServerFn({ method: "GET" }).handler(async () => {
  const { getPublicUrl } = await import("./settings.server");
  return getPublicUrl();
});

export const savePublicUrlSetting = createServerFn({ method: "POST" })
  .inputValidator(z.object({ publicUrl: z.string().max(300) }))
  .handler(async ({ data }) => {
    const { setPublicUrl } = await import("./settings.server");
    return setPublicUrl(data.publicUrl);
  });
