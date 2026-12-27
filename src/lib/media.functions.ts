import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { resolvePlayableMedia } from "./media-search.server";

export const searchNextMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        query: z.string().min(1).max(300),
        media: z.enum(["video", "music"]),
        excludeUrls: z.array(z.string().max(500)).max(20).default([]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const url = await resolvePlayableMedia(data.query, "", data.excludeUrls, data.media);
    return { url };
  });
