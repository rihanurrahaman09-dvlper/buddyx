import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/integrations/firebase/auth-middleware";
import { semanticSearchWorkspace } from "./embeddings.server";

export const smartSearchWorkspace = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) =>
    z
      .object({
        query: z.string().max(1000).default(""),
        attachment: z
          .object({
            name: z.string().min(1).max(200),
            mimeType: z.string().min(1).max(120),
            dataBase64: z.string().max(6_000_000).optional(),
            textContent: z.string().max(60_000).optional(),
          })
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const result = await semanticSearchWorkspace(context.supabase, context.userId, {
      query: data.query,
      ...(data.attachment ? { attachment: data.attachment } : {}),
    });
    return result;
  });
