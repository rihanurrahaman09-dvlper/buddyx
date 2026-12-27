import { z } from "zod";
import {
  defaultSettings,
  parseTaggedMemory,
  safeMediaUrl,
  settingsSchema,
  type WorkspaceSettings,
} from "./workspace";

/**
 * Shared Stage 3A Firestore types, limits, and validation schemas.
 * Every user's data is isolated under `/users/{uid}/...` in Cloud Firestore.
 */

export const FIRESTORE_COLLECTION_PATHS = {
  users: "users",
  workspace: "workspace",
  workspaceSettingsDocId: "settings",
  topics: "topics",
  messages: "messages",
  memories: "memories",
  reminders: "reminders",
  plannerTasks: "plannerTasks",
  flashcards: "flashcards",
  folders: "folders",
  libraryItems: "libraryItems",
} as const;

export const FIRESTORE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

export const FIRESTORE_LIMITS = {
  // Keep every serialized document comfortably under Firestore's hard 1 MiB limit.
  maxDocumentBytes: 750_000,
  maxWorkspaceVersions: 10,
  maxWorkspaceSettingsBytes: 400_000,
  maxTopicTitleChars: 200,
  maxMessageContentChars: 40_000,
  maxMemoryContentChars: 8_000,
  maxReminderTitleChars: 300,
  maxTaskTitleChars: 300,
  maxFlashcardSubjectChars: 100,
  maxFlashcardQuestionChars: 1_000,
  maxFlashcardAnswerChars: 2_000,
  maxFolderNameChars: 100,
  maxLibraryTitleChars: 300,
  maxLibraryContentChars: 90_000,
  maxLibraryUrlChars: 2_048,
  maxLocalBinaryBytes: 25 * 1024 * 1024, // 25 MB IndexedDB local-only cap
  maxWriteBatchOps: 500,
} as const;

export type LibraryItemKind = "image" | "note" | "video" | "music" | "link";
export type LibraryStorageType = "text" | "link" | "local-cache";
export type ReminderRecurrence = "once" | "daily" | "weekly";
export type ChatMessageRole = "user" | "assistant" | "system";

export const firestoreIdSchema = z
  .string()
  .trim()
  .regex(FIRESTORE_ID_REGEX, "Invalid Firestore document ID");

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD date");

export const reminderRecurrenceSchema = z.enum(["once", "daily", "weekly"]);
export const chatMessageRoleSchema = z.enum(["user", "assistant", "system"]);
export const libraryItemKindSchema = z.enum(["image", "note", "video", "music", "link"]);
export const libraryStorageTypeSchema = z.enum(["text", "link", "local-cache"]);

export function isInlineDataUrl(value: string): boolean {
  return /^\s*data:/i.test(value);
}

export function estimateUtf8Bytes(value: unknown): number {
  const json = typeof value === "string" ? value : JSON.stringify(value);
  return new TextEncoder().encode(json).length;
}

export function assertWithinDocumentBudget(
  value: unknown,
  maxBytes: number = FIRESTORE_LIMITS.maxDocumentBytes,
  label = "Firestore document",
): void {
  const bytes = estimateUtf8Bytes(value);
  if (bytes > maxBytes) {
    throw new Error(
      `${label} exceeds safe size limit (${bytes.toLocaleString()} bytes > ${maxBytes.toLocaleString()} bytes).`,
    );
  }
}

export function safeHttpsUrlSchema(maxLen = FIRESTORE_LIMITS.maxLibraryUrlChars) {
  return z
    .string()
    .max(maxLen)
    .refine((value) => {
      if (value === "") return true;
      if (isInlineDataUrl(value)) return false;
      const checked = safeMediaUrl(value);
      return Boolean(checked && /^https:\/\//i.test(checked));
    }, "Only HTTPS URLs are allowed in Firestore (inline data URLs are not stored in Firestore).");
}

export const workspaceSettingsDocSchema = z.object({
  settings: settingsSchema.default(defaultSettings),
  versions: z.array(settingsSchema).max(FIRESTORE_LIMITS.maxWorkspaceVersions).default([]),
  updatedAt: z.string(),
});

export function capWorkspaceVersions(
  versions: readonly WorkspaceSettings[],
  previous: WorkspaceSettings,
  maxVersions: number = FIRESTORE_LIMITS.maxWorkspaceVersions,
  currentSettings: WorkspaceSettings = previous,
): WorkspaceSettings[] {
  const next = [...versions, previous].slice(-maxVersions);
  while (
    next.length > 0 &&
    estimateUtf8Bytes({ settings: currentSettings, versions: next }) >
      FIRESTORE_LIMITS.maxWorkspaceSettingsBytes
  ) {
    next.shift();
  }
  return next;
}

export const topicInputSchema = z.object({
  title: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxTopicTitleChars),
});

export const messageInputSchema = z.object({
  topicId: firestoreIdSchema,
  role: chatMessageRoleSchema,
  content: z.string().min(1).max(FIRESTORE_LIMITS.maxMessageContentChars),
});

export const memoryInputSchema = z.object({
  content: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxMemoryContentChars),
});

export const reminderInputSchema = z.object({
  title: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxReminderTitleChars),
  dueAt: z.string().refine((s) => Number.isFinite(Date.parse(s)), "Invalid reminder dueAt date"),
  recurrence: reminderRecurrenceSchema.default("once"),
  done: z.boolean().default(false),
});

export const plannerTaskInputSchema = z.object({
  title: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxTaskTitleChars),
  day: isoDateSchema,
  done: z.boolean().default(false),
});

export const flashcardInputSchema = z.object({
  subject: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxFlashcardSubjectChars),
  question: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxFlashcardQuestionChars),
  answer: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxFlashcardAnswerChars),
});

export const folderInputSchema = z.object({
  name: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxFolderNameChars),
});

export const libraryItemInputSchema = z
  .object({
    folderId: firestoreIdSchema.nullable().default(null),
    title: z.string().trim().min(1).max(FIRESTORE_LIMITS.maxLibraryTitleChars),
    kind: libraryItemKindSchema,
    content: z.string().max(FIRESTORE_LIMITS.maxLibraryContentChars).default(""),
    url: safeHttpsUrlSchema().default(""),
    storageType: libraryStorageTypeSchema.default("text"),
    localBlobId: z.string().regex(FIRESTORE_ID_REGEX).nullable().default(null),
    mimeType: z.string().max(120).nullable().default(null),
    byteSize: z
      .number()
      .int()
      .min(0)
      .max(FIRESTORE_LIMITS.maxLocalBinaryBytes)
      .nullable()
      .default(null),
  })
  .superRefine((item, ctx) => {
    if (item.storageType === "text") {
      if (item.url !== "") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "url must be empty when storageType is text.",
          path: ["url"],
        });
      }
      if (item.localBlobId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "localBlobId must be null when storageType is text.",
          path: ["localBlobId"],
        });
      }
    }
    if (item.storageType === "link") {
      if (!item.url) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "An HTTPS URL is required when storageType is link.",
          path: ["url"],
        });
      }
      if (item.localBlobId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "localBlobId must be null when storageType is link.",
          path: ["localBlobId"],
        });
      }
    }
    if (item.storageType === "local-cache") {
      if (item.url !== "") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "url must be empty when storageType is local-cache.",
          path: ["url"],
        });
      }
      if (!item.localBlobId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "localBlobId is required when storageType is local-cache.",
          path: ["localBlobId"],
        });
      }
      if (item.byteSize === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "byteSize is required when storageType is local-cache.",
          path: ["byteSize"],
        });
      }
    }
  });

/**
 * Generates a deterministic, URL-safe, Firestore-safe folder document ID from the folder name
 * so unique folder names per user are enforced without SQL UNIQUE constraints.
 */
export function normalizeFolderName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function normalizeFolderId(name: string): string {
  const normalized = normalizeFolderName(name);
  // FNV-1a 32-bit hash combined with sanitized slug prevents collisions while remaining readable.
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, "0");
  const slug = normalized
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug ? `f_${slug}_${hex}` : `f_${hex}`;
}

export function deriveMemoryFields(content: string): {
  content: string;
  tag: string;
  contentLower: string;
} {
  const trimmed = content.trim().slice(0, FIRESTORE_LIMITS.maxMemoryContentChars);
  const parsed = parseTaggedMemory(trimmed);
  return {
    content: trimmed,
    tag: parsed.tag || "GENERAL",
    contentLower: trimmed.toLowerCase(),
  };
}

export function createDocumentId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `doc_${Date.now().toString(36)}_${rand}`;
}

export function chunkArray<T>(
  items: readonly T[],
  size: number = FIRESTORE_LIMITS.maxWriteBatchOps,
): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export interface WorkspaceSettingsRecord {
  settings: WorkspaceSettings;
  versions: WorkspaceSettings[];
  updatedAt: string;
}

export interface TopicRecord {
  id: string;
  uid: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  uid: string;
  topicId: string;
  role: ChatMessageRole;
  content: string;
  createdAt: string;
}

export interface MemoryRecord {
  id: string;
  uid: string;
  content: string;
  tag: string;
  contentLower: string;
  createdAt: string;
}

export interface ReminderRecord {
  id: string;
  uid: string;
  title: string;
  dueAt: string;
  done: boolean;
  recurrence: ReminderRecurrence;
  createdAt: string;
}

export interface PlannerTaskRecord {
  id: string;
  uid: string;
  title: string;
  day: string;
  done: boolean;
  createdAt: string;
}

export interface FlashcardRecord {
  id: string;
  uid: string;
  subject: string;
  question: string;
  answer: string;
  createdAt: string;
}

export interface FolderRecord {
  id: string;
  uid: string;
  name: string;
  nameLower: string;
  createdAt: string;
}

export interface LibraryItemRecord {
  id: string;
  uid: string;
  folderId: string | null;
  title: string;
  kind: LibraryItemKind;
  content: string;
  url: string;
  storageType: LibraryStorageType;
  localBlobId: string | null;
  mimeType: string | null;
  byteSize: number | null;
  createdAt: string;
}
