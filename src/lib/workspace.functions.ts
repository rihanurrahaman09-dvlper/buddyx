import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/integrations/firebase/auth-middleware";
import { FIRESTORE_LIMITS, isInlineDataUrl } from "./firestore-types";
import {
  mergeWorkspaceSettings,
  partialSettingsSchema,
  safeMediaUrl,
  snapshotVersions,
} from "./workspace";

export const changeWorkspace = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((value) =>
    z
      .object({ settings: partialSettingsSchema.optional(), undo: z.boolean().default(false) })
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    const { settings: current, versions } = await context.repo.getWorkspaceSettingsDoc();
    let settings = current;
    let history = versions;
    if (data.undo) {
      const last = versions.at(-1);
      if (last) {
        settings = last;
        history = versions.slice(0, -1);
      }
    } else {
      settings = mergeWorkspaceSettings(current, data.settings ?? {});
      history = snapshotVersions(versions, current);
    }
    await context.repo.saveWorkspaceSettingsDoc(settings, history);
    return settings;
  });

export const saveLibraryItem = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((value) =>
    z
      .object({
        title: z.string().min(1).max(FIRESTORE_LIMITS.maxLibraryTitleChars),
        folder: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxFolderNameChars),
        kind: z.enum(["image", "note", "video", "music", "link"]),
        content: z.string().max(FIRESTORE_LIMITS.maxLibraryContentChars).default(""),
        url: z
          .string()
          .max(FIRESTORE_LIMITS.maxLibraryUrlChars)
          .refine((s) => {
            if (s === "") return true;
            if (isInlineDataUrl(s)) return false;
            const checked = safeMediaUrl(s);
            return Boolean(checked && /^https:\/\//i.test(checked));
          }, "Only HTTPS URLs are saved to Firestore (binary files stay in device-local IndexedDB).")
          .default(""),
      })
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    const folder = await context.repo.upsertFolder(data.folder);
    return context.repo.createLibraryItem({
      folderId: folder.id,
      title: data.title,
      kind: data.kind,
      content: data.content,
      url: data.url,
    });
  });
