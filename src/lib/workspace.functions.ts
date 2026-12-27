import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  defaultSettings,
  mergeWorkspaceSettings,
  partialSettingsSchema,
  safeMediaUrl,
  settingsSchema,
  snapshotVersions,
} from "./workspace";

export const changeWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value) =>
    z
      .object({ settings: partialSettingsSchema.optional(), undo: z.boolean().default(false) })
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const { data: row, error: readError } = await db
      .from("workspace_settings")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (readError) throw readError;
    const current = settingsSchema.parse(row?.settings ?? defaultSettings);
    const parsed = z.array(settingsSchema).safeParse(row?.versions ?? []);
    const versions = parsed.success ? parsed.data : [];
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
    const { error } = await db
      .from("workspace_settings")
      .upsert({ user_id: context.userId, settings, versions: history });
    if (error) throw error;
    return settings;
  });

export const saveLibraryItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value) =>
    z
      .object({
        title: z.string().min(1).max(300),
        folder: z.string().trim().min(1).max(100),
        kind: z.enum(["image", "note", "video", "music", "link"]),
        content: z.string().max(100000).default(""),
        url: z
          .string()
          .max(5_000_000)
          .refine((s) => s === "" || Boolean(safeMediaUrl(s)), "Invalid media URL")
          .default(""),
      })
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    const { data: folder, error: folderError } = await context.supabase
      .from("folders")
      .upsert({ user_id: context.userId, name: data.folder }, { onConflict: "user_id,name" })
      .select("id")
      .single();
    if (folderError) throw folderError;

    const insertRow = async (rowKind: "image" | "note" | "video" | "music" | "link") =>
      context.supabase
        .from("library_items")
        .insert({
          user_id: context.userId,
          folder_id: folder.id,
          title: data.title,
          kind: rowKind,
          content: data.content,
          url: data.url,
        })
        .select()
        .single();

    let { data: item, error } = await insertRow(data.kind);
    if (
      error &&
      data.kind === "image" &&
      (error.code === "23514" || /check/i.test(error.message ?? ""))
    ) {
      ({ data: item, error } = await insertRow("note"));
    }
    if (error) throw error;
    return item;
  });
