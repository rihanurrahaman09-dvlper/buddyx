import { waitForFirebaseAuth } from "./firebase-auth";
import {
  addMemory,
  claimReminder,
  createOrGetFolder,
  createPlannerTask,
  createReminder,
  deleteFlashcard,
  deleteFolderAndItems,
  deleteLibraryItem,
  deleteMemory,
  deleteMessage,
  deleteMessagesBatch,
  deletePlannerTask,
  deleteReminder,
  deleteTopicAndMessages,
  getFolder,
  getWorkspaceSettings,
  listActiveReminders,
  listFlashcards,
  listFolders,
  listLibraryItems,
  listMemories,
  listMessagesByTopic,
  listPlannerTasksByDay,
  listRecentMessages,
  listRecentPlannerTasks,
  listTopics,
  saveLibraryItemMetadata,
  saveWorkspaceSettings,
  updatePlannerTask,
  updateReminder,
} from "./firestore-data";
import {
  LOCAL_ONLY_STORAGE_NOTICE,
  localLibraryStorage,
  prepareLocalBinaryLibraryItem,
  prepareTextOrLinkLibraryItem,
} from "./library-storage";
import {
  type LibraryItemKind,
  type LibraryItemRecord,
  type ReminderRecurrence,
} from "./firestore-types";
import { type PartialWorkspaceSettings, type WorkspaceSettings } from "./workspace";

/**
 * High-level browser-side Firestore client helpers that automatically resolve
 * the authenticated Firebase user and return normalized records matching the
 * existing UI components and query caches.
 */

export async function requireSignedInUid(): Promise<string> {
  const user = await waitForFirebaseAuth();
  if (!user) throw new Error("Please sign in to access your workspace.");
  return user.uid;
}

export async function fetchWorkspaceSettings(): Promise<WorkspaceSettings> {
  const uid = await requireSignedInUid();
  const record = await getWorkspaceSettings(uid);
  return record.settings;
}

export async function persistWorkspaceSettings(
  patch: PartialWorkspaceSettings,
): Promise<WorkspaceSettings> {
  const uid = await requireSignedInUid();
  return saveWorkspaceSettings(uid, patch);
}

export type ClientTopicRow = { id: string; title: string; updated_at: string };
export type ClientMessageRow = {
  id: string;
  topic_id: string;
  role: string;
  content: string;
  created_at: string;
};
export type ClientMemoryRow = { id: string; content: string; tag: string; created_at: string };
export type ClientReminderRow = {
  id: string;
  title: string;
  due_at: string;
  done: boolean;
  recurrence: ReminderRecurrence;
  created_at: string;
};
export type ClientPlannerTaskRow = {
  id: string;
  title: string;
  day: string;
  done: boolean;
  created_at: string;
};
export type ClientFlashcardRow = {
  id: string;
  subject: string;
  question: string;
  answer: string;
  created_at: string;
};
export type ClientFolderRow = { id: string; name: string; created_at: string };
export type ClientLibraryItemRow = {
  id: string;
  title: string;
  kind: LibraryItemKind;
  content: string;
  url: string;
  folder_id: string | null;
  storage_type: "text" | "link" | "local-cache";
  local_blob_id: string | null;
  mime_type: string | null;
  byte_size: number | null;
  created_at: string;
};

function mapLibraryRow(r: LibraryItemRecord): ClientLibraryItemRow {
  return {
    id: r.id,
    title: r.title,
    kind: r.kind,
    content: r.content,
    url: r.url,
    folder_id: r.folderId,
    storage_type: r.storageType,
    local_blob_id: r.localBlobId,
    mime_type: r.mimeType,
    byte_size: r.byteSize,
    created_at: r.createdAt,
  };
}

export async function fetchTopics(maxItems = 100): Promise<ClientTopicRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listTopics(uid, maxItems);
  return rows.map((t) => ({ id: t.id, title: t.title, updated_at: t.updatedAt }));
}

export async function fetchMessagesByTopic(topicId: string): Promise<ClientMessageRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listMessagesByTopic(uid, topicId);
  return rows.map((m) => ({
    id: m.id,
    topic_id: m.topicId,
    role: m.role,
    content: m.content,
    created_at: m.createdAt,
  }));
}

export async function fetchRecentMessages(
  options: {
    sinceIso?: string;
    topicId?: string;
    maxItems?: number;
  } = {},
): Promise<ClientMessageRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listRecentMessages(uid, options);
  return rows.map((m) => ({
    id: m.id,
    topic_id: m.topicId,
    role: m.role,
    content: m.content,
    created_at: m.createdAt,
  }));
}

export async function removeMessage(messageId: string): Promise<void> {
  const uid = await requireSignedInUid();
  await deleteMessage(uid, messageId);
}

export async function removeMessagesBatch(messageIds: string[]): Promise<void> {
  const uid = await requireSignedInUid();
  await deleteMessagesBatch(uid, messageIds);
}

export async function removeTopic(topicId: string): Promise<void> {
  const uid = await requireSignedInUid();
  await deleteTopicAndMessages(uid, topicId);
}

export async function fetchMemories(): Promise<ClientMemoryRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listMemories(uid);
  return rows.map((m) => ({ id: m.id, content: m.content, tag: m.tag, created_at: m.createdAt }));
}

export async function createMemory(content: string): Promise<ClientMemoryRow> {
  const uid = await requireSignedInUid();
  const m = await addMemory(uid, content);
  return { id: m.id, content: m.content, tag: m.tag, created_at: m.createdAt };
}

export async function removeMemory(memoryId: string): Promise<void> {
  const uid = await requireSignedInUid();
  await deleteMemory(uid, memoryId);
}

export async function fetchActiveReminders(): Promise<ClientReminderRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listActiveReminders(uid);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    due_at: r.dueAt,
    done: r.done,
    recurrence: r.recurrence,
    created_at: r.createdAt,
  }));
}

export async function addReminder(input: {
  title: string;
  due_at: string;
  recurrence?: ReminderRecurrence;
}): Promise<ClientReminderRow> {
  const uid = await requireSignedInUid();
  const r = await createReminder(uid, {
    title: input.title,
    dueAt: input.due_at,
    recurrence: input.recurrence ?? "once",
  });
  return {
    id: r.id,
    title: r.title,
    due_at: r.dueAt,
    done: r.done,
    recurrence: r.recurrence,
    created_at: r.createdAt,
  };
}

export async function patchReminder(
  reminderId: string,
  patch: { title?: string; due_at?: string; done?: boolean; recurrence?: ReminderRecurrence },
): Promise<void> {
  const uid = await requireSignedInUid();
  await updateReminder(uid, reminderId, {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.due_at !== undefined ? { dueAt: patch.due_at } : {}),
    ...(patch.done !== undefined ? { done: patch.done } : {}),
    ...(patch.recurrence !== undefined ? { recurrence: patch.recurrence } : {}),
  });
}

export async function claimActiveReminder(
  reminderId: string,
  expectedDueAtIso: string,
  nextDueAtIso: string | null,
): Promise<boolean> {
  const uid = await requireSignedInUid();
  return claimReminder(uid, reminderId, expectedDueAtIso, nextDueAtIso);
}

export async function removeReminder(reminderId: string): Promise<void> {
  const uid = await requireSignedInUid();
  await deleteReminder(uid, reminderId);
}

export async function fetchPlannerTasksByDay(day: string): Promise<ClientPlannerTaskRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listPlannerTasksByDay(uid, day);
  return rows.map((t) => ({
    id: t.id,
    title: t.title,
    day: t.day,
    done: t.done,
    created_at: t.createdAt,
  }));
}

export async function fetchRecentPlannerTasks(maxItems = 40): Promise<ClientPlannerTaskRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listRecentPlannerTasks(uid, maxItems);
  return rows.map((t) => ({
    id: t.id,
    title: t.title,
    day: t.day,
    done: t.done,
    created_at: t.createdAt,
  }));
}

export async function addPlannerTask(input: {
  title: string;
  day: string;
  done?: boolean;
}): Promise<ClientPlannerTaskRow> {
  const uid = await requireSignedInUid();
  const t = await createPlannerTask(uid, input);
  return { id: t.id, title: t.title, day: t.day, done: t.done, created_at: t.createdAt };
}

export async function patchPlannerTask(
  taskId: string,
  patch: { title?: string; day?: string; done?: boolean },
): Promise<void> {
  const uid = await requireSignedInUid();
  await updatePlannerTask(uid, taskId, patch);
}

export async function removePlannerTask(taskId: string): Promise<void> {
  const uid = await requireSignedInUid();
  await deletePlannerTask(uid, taskId);
}

export async function fetchFlashcards(maxItems = 250): Promise<ClientFlashcardRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listFlashcards(uid, maxItems);
  return rows.map((c) => ({
    id: c.id,
    subject: c.subject,
    question: c.question,
    answer: c.answer,
    created_at: c.createdAt,
  }));
}

export async function removeFlashcard(cardId: string): Promise<void> {
  const uid = await requireSignedInUid();
  await deleteFlashcard(uid, cardId);
}

export async function fetchFolders(): Promise<ClientFolderRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listFolders(uid);
  return rows.map((f) => ({ id: f.id, name: f.name, created_at: f.createdAt }));
}

export async function fetchFolder(folderId: string): Promise<ClientFolderRow | null> {
  const uid = await requireSignedInUid();
  const f = await getFolder(uid, folderId);
  return f ? { id: f.id, name: f.name, created_at: f.createdAt } : null;
}

export async function ensureFolder(name: string): Promise<ClientFolderRow> {
  const uid = await requireSignedInUid();
  const f = await createOrGetFolder(uid, name);
  return { id: f.id, name: f.name, created_at: f.createdAt };
}

export async function fetchLibraryItems(folderId?: string): Promise<ClientLibraryItemRow[]> {
  const uid = await requireSignedInUid();
  const rows = await listLibraryItems(uid, folderId ? { folderId } : {});
  return rows.map(mapLibraryRow);
}

export async function saveLocalOrTextFileToLibrary(
  file: File,
  folderName: string,
): Promise<{ item: ClientLibraryItemRow; localOnly: boolean; notice: string | null }> {
  const uid = await requireSignedInUid();
  const folder = await createOrGetFolder(uid, folderName.trim() || "Uploads");
  const isText =
    file.type.startsWith("text/") || /\.(txt|md|csv|json|ts|tsx|js|py|html)$/i.test(file.name);

  if (isText) {
    const raw = await file.text();
    const prepared = prepareTextOrLinkLibraryItem({
      title: file.name,
      folderId: folder.id,
      kind: "note",
      content: raw.slice(0, 90_000),
      url: "",
    });
    const saved = await saveLibraryItemMetadata(uid, prepared);
    return { item: mapLibraryRow(saved), localOnly: false, notice: null };
  }

  const isImage = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
  const isAudio = file.type.startsWith("audio/");
  const isVideo = file.type.startsWith("video/");
  const kind: LibraryItemKind = isImage ? "image" : isAudio ? "music" : isVideo ? "video" : "note";
  const prepared = await prepareLocalBinaryLibraryItem(uid, {
    file,
    title: file.name,
    folderId: folder.id,
    kind,
    content: `Local file (${file.type || "binary"}, ${Math.round(file.size / 1024)} KB) — ${LOCAL_ONLY_STORAGE_NOTICE}`,
  });
  const saved = await saveLibraryItemMetadata(uid, prepared);
  return { item: mapLibraryRow(saved), localOnly: true, notice: LOCAL_ONLY_STORAGE_NOTICE };
}

export async function removeLibraryItemWithBlob(
  itemId: string,
  localBlobId?: string | null,
): Promise<void> {
  const uid = await requireSignedInUid();
  await deleteLibraryItem(uid, itemId);
  if (localBlobId) {
    await localLibraryStorage.deleteBlob(uid, localBlobId).catch(() => {});
  }
}

export async function removeFolderWithBlobs(folderId: string): Promise<void> {
  const uid = await requireSignedInUid();
  const blobIds = await deleteFolderAndItems(uid, folderId);
  await Promise.all(
    blobIds.map((blobId) => localLibraryStorage.deleteBlob(uid, blobId).catch(() => {})),
  );
}

export async function resolveLocalLibraryBlobUrl(blobId: string): Promise<string | null> {
  const uid = await requireSignedInUid();
  return localLibraryStorage.createObjectUrl(uid, blobId);
}

export { LOCAL_ONLY_STORAGE_NOTICE };
