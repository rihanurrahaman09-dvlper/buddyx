import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
} from "firebase/firestore";
import { getFirebaseAuth, getFirebaseDb } from "./firebase";
import {
  assertWithinDocumentBudget,
  capWorkspaceVersions,
  chunkArray,
  createDocumentId,
  deriveMemoryFields,
  FIRESTORE_COLLECTION_PATHS as P,
  FIRESTORE_LIMITS,
  flashcardInputSchema,
  folderInputSchema,
  libraryItemInputSchema,
  memoryInputSchema,
  messageInputSchema,
  normalizeFolderId,
  normalizeFolderName,
  plannerTaskInputSchema,
  reminderInputSchema,
  topicInputSchema,
  type ChatMessageRole,
  type FlashcardRecord,
  type FolderRecord,
  type LibraryItemKind,
  type LibraryItemRecord,
  type LibraryStorageType,
  type MemoryRecord,
  type MessageRecord,
  type PlannerTaskRecord,
  type ReminderRecurrence,
  type ReminderRecord,
  type TopicRecord,
  type WorkspaceSettingsRecord,
} from "./firestore-types";
import {
  defaultSettings,
  mergeWorkspaceSettings,
  settingsSchema,
  type PartialWorkspaceSettings,
  type WorkspaceSettings,
} from "./workspace";

/**
 * Browser-side typed Firestore repository layer for Stage 3A.
 * Every operation verifies that the active Firebase Auth UID matches `uid`
 * and scopes all paths strictly under `/users/{uid}/...`.
 *
 * NOTE: Feature routes/components are NOT wired to this module yet (Stage 3B–3E).
 */

function assertOwnedUid(uid: string): void {
  if (!uid || typeof uid !== "string") {
    throw new Error("A valid Firebase user ID is required.");
  }
  if (typeof window === "undefined") {
    throw new Error("Browser Firestore repositories can only run on the client.");
  }
  const activeUid = getFirebaseAuth().currentUser?.uid;
  if (!activeUid || activeUid !== uid) {
    throw new Error("Unauthorized Firestore access: signed-in user does not match owner UID.");
  }
}

function userCollection(uid: string, subcollection: string) {
  return collection(getFirebaseDb(), P.users, uid, subcollection);
}

function userDoc(uid: string, subcollection: string, docId: string) {
  return doc(getFirebaseDb(), P.users, uid, subcollection, docId);
}

function toIso(value: unknown, fallback = new Date().toISOString()): string {
  if (typeof value === "string" && value.length > 0) return value;
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as Timestamp).toDate === "function"
  ) {
    try {
      return (value as Timestamp).toDate().toISOString();
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function toTimestamp(isoString: string): Timestamp {
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) {
    throw new Error(`Invalid timestamp value: "${isoString}"`);
  }
  return Timestamp.fromMillis(ms);
}

async function commitBatchedDeletes(uid: string, subcollection: string, docIds: string[]) {
  if (docIds.length === 0) return;
  const db = getFirebaseDb();
  for (const chunk of chunkArray(docIds, FIRESTORE_LIMITS.maxWriteBatchOps)) {
    const batch = writeBatch(db);
    for (const id of chunk) {
      batch.delete(userDoc(uid, subcollection, id));
    }
    await batch.commit();
  }
}

// ---------------------------------------------------------------------------
// Workspace Settings (`/users/{uid}/workspace/settings`)
// ---------------------------------------------------------------------------

export async function getWorkspaceSettings(uid: string): Promise<WorkspaceSettingsRecord> {
  assertOwnedUid(uid);
  const snap = await getDoc(userDoc(uid, P.workspace, P.workspaceSettingsDocId));
  if (!snap.exists()) {
    return {
      settings: defaultSettings,
      versions: [],
      updatedAt: new Date().toISOString(),
    };
  }
  const data = snap.data() as DocumentData;
  const settings = settingsSchema.parse(data["settings"] ?? defaultSettings);
  const rawVersions = Array.isArray(data["versions"]) ? data["versions"] : [];
  const versions: WorkspaceSettings[] = [];
  for (const entry of rawVersions.slice(-FIRESTORE_LIMITS.maxWorkspaceVersions)) {
    const parsed = settingsSchema.safeParse(entry);
    if (parsed.success) versions.push(parsed.data);
  }
  return {
    settings,
    versions,
    updatedAt: toIso(data["updatedAt"]),
  };
}

export async function saveWorkspaceSettings(
  uid: string,
  patch: PartialWorkspaceSettings,
): Promise<WorkspaceSettings> {
  assertOwnedUid(uid);
  const currentRecord = await getWorkspaceSettings(uid);
  const nextSettings = mergeWorkspaceSettings(currentRecord.settings, patch);
  const nextVersions = capWorkspaceVersions(
    currentRecord.versions,
    currentRecord.settings,
    FIRESTORE_LIMITS.maxWorkspaceVersions,
    nextSettings,
  );
  assertWithinDocumentBudget(
    { settings: nextSettings, versions: nextVersions },
    FIRESTORE_LIMITS.maxWorkspaceSettingsBytes,
    "Workspace settings",
  );
  await setDoc(userDoc(uid, P.workspace, P.workspaceSettingsDocId), {
    uid,
    settings: nextSettings,
    versions: nextVersions,
    updatedAt: serverTimestamp(),
  });
  return nextSettings;
}

export async function undoWorkspaceSettings(uid: string): Promise<WorkspaceSettings> {
  assertOwnedUid(uid);
  const currentRecord = await getWorkspaceSettings(uid);
  const previous = currentRecord.versions.at(-1);
  if (!previous) return currentRecord.settings;
  const remaining = currentRecord.versions.slice(0, -1);
  assertWithinDocumentBudget(
    { settings: previous, versions: remaining },
    FIRESTORE_LIMITS.maxWorkspaceSettingsBytes,
    "Workspace settings",
  );
  await setDoc(userDoc(uid, P.workspace, P.workspaceSettingsDocId), {
    uid,
    settings: previous,
    versions: remaining,
    updatedAt: serverTimestamp(),
  });
  return previous;
}

// ---------------------------------------------------------------------------
// Topics & Messages (`/users/{uid}/topics`, `/users/{uid}/messages`)
// ---------------------------------------------------------------------------

function mapTopic(uid: string, id: string, data: DocumentData): TopicRecord {
  const now = new Date().toISOString();
  return {
    id,
    uid,
    title: typeof data["title"] === "string" ? data["title"] : "Untitled",
    createdAt: toIso(data["createdAt"], now),
    updatedAt: toIso(data["updatedAt"], now),
  };
}

function mapMessage(uid: string, id: string, data: DocumentData): MessageRecord {
  const role: ChatMessageRole =
    data["role"] === "user" || data["role"] === "assistant" || data["role"] === "system"
      ? data["role"]
      : "user";
  return {
    id,
    uid,
    topicId: typeof data["topicId"] === "string" ? data["topicId"] : "",
    role,
    content: typeof data["content"] === "string" ? data["content"] : "",
    createdAt: toIso(data["createdAt"]),
  };
}

export async function listTopics(uid: string, maxItems = 100): Promise<TopicRecord[]> {
  assertOwnedUid(uid);
  const q = query(userCollection(uid, P.topics), orderBy("updatedAt", "desc"), limit(maxItems));
  const snap = await getDocs(q);
  return snap.docs.map((d) => mapTopic(uid, d.id, d.data()));
}

export async function createTopic(uid: string, title: string): Promise<TopicRecord> {
  assertOwnedUid(uid);
  const validated = topicInputSchema.parse({ title });
  const id = createDocumentId();
  const nowIso = new Date().toISOString();
  await setDoc(userDoc(uid, P.topics, id), {
    uid,
    title: validated.title,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return { id, uid, title: validated.title, createdAt: nowIso, updatedAt: nowIso };
}

export async function listMessagesByTopic(
  uid: string,
  topicId: string,
  maxItems = 500,
): Promise<MessageRecord[]> {
  assertOwnedUid(uid);
  const q = query(
    userCollection(uid, P.messages),
    where("topicId", "==", topicId),
    orderBy("createdAt", "asc"),
    limit(maxItems),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => mapMessage(uid, d.id, d.data()));
}

export async function listRecentMessages(
  uid: string,
  options: { sinceIso?: string; topicId?: string; maxItems?: number } = {},
): Promise<MessageRecord[]> {
  assertOwnedUid(uid);
  const constraints: QueryConstraint[] = [];
  if (options.topicId) constraints.push(where("topicId", "==", options.topicId));
  if (options.sinceIso) constraints.push(where("createdAt", ">=", toTimestamp(options.sinceIso)));
  constraints.push(orderBy("createdAt", "desc"));
  constraints.push(limit(options.maxItems ?? 35));
  const snap = await getDocs(query(userCollection(uid, P.messages), ...constraints));
  return snap.docs.map((d) => mapMessage(uid, d.id, d.data()));
}

export async function createMessage(
  uid: string,
  input: { topicId: string; role: ChatMessageRole; content: string },
): Promise<MessageRecord> {
  assertOwnedUid(uid);
  const validated = messageInputSchema.parse(input);
  assertWithinDocumentBudget(validated, FIRESTORE_LIMITS.maxDocumentBytes, "Chat message");
  const id = createDocumentId();
  const nowIso = new Date().toISOString();
  const batch = writeBatch(getFirebaseDb());
  batch.set(userDoc(uid, P.messages, id), {
    uid,
    topicId: validated.topicId,
    role: validated.role,
    content: validated.content,
    createdAt: serverTimestamp(),
  });
  batch.update(userDoc(uid, P.topics, validated.topicId), {
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
  return { id, uid, ...validated, createdAt: nowIso };
}

export async function deleteMessage(uid: string, messageId: string): Promise<void> {
  assertOwnedUid(uid);
  await deleteDoc(userDoc(uid, P.messages, messageId));
}

export async function deleteMessagesBatch(uid: string, messageIds: string[]): Promise<void> {
  assertOwnedUid(uid);
  await commitBatchedDeletes(uid, P.messages, messageIds);
}

export async function deleteTopicAndMessages(uid: string, topicId: string): Promise<void> {
  assertOwnedUid(uid);
  const snap = await getDocs(
    query(userCollection(uid, P.messages), where("topicId", "==", topicId)),
  );
  const messageIds = snap.docs.map((d) => d.id);
  await commitBatchedDeletes(uid, P.messages, messageIds);
  await deleteDoc(userDoc(uid, P.topics, topicId));
}

// ---------------------------------------------------------------------------
// Memories (`/users/{uid}/memories`)
// ---------------------------------------------------------------------------

function mapMemory(uid: string, id: string, data: DocumentData): MemoryRecord {
  const content = typeof data["content"] === "string" ? data["content"] : "";
  return {
    id,
    uid,
    content,
    tag: typeof data["tag"] === "string" ? data["tag"] : deriveMemoryFields(content).tag,
    contentLower:
      typeof data["contentLower"] === "string" ? data["contentLower"] : content.toLowerCase(),
    createdAt: toIso(data["createdAt"]),
  };
}

export async function listMemories(uid: string, maxItems = 200): Promise<MemoryRecord[]> {
  assertOwnedUid(uid);
  const snap = await getDocs(
    query(userCollection(uid, P.memories), orderBy("createdAt", "desc"), limit(maxItems)),
  );
  return snap.docs.map((d) => mapMemory(uid, d.id, d.data()));
}

export async function addMemory(uid: string, rawContent: string): Promise<MemoryRecord> {
  assertOwnedUid(uid);
  const validated = memoryInputSchema.parse({ content: rawContent });
  const derived = deriveMemoryFields(validated.content);
  const id = createDocumentId();
  const nowIso = new Date().toISOString();
  await setDoc(userDoc(uid, P.memories, id), {
    uid,
    ...derived,
    createdAt: serverTimestamp(),
  });
  return { id, uid, ...derived, createdAt: nowIso };
}

export async function deleteMemory(uid: string, memoryId: string): Promise<void> {
  assertOwnedUid(uid);
  await deleteDoc(userDoc(uid, P.memories, memoryId));
}

// ---------------------------------------------------------------------------
// Reminders & Alarms (`/users/{uid}/reminders`)
// ---------------------------------------------------------------------------

function mapReminder(uid: string, id: string, data: DocumentData): ReminderRecord {
  const recurrence: ReminderRecurrence =
    data["recurrence"] === "daily" || data["recurrence"] === "weekly" ? data["recurrence"] : "once";
  return {
    id,
    uid,
    title: typeof data["title"] === "string" ? data["title"] : "",
    dueAt: toIso(data["dueAt"]),
    done: Boolean(data["done"]),
    recurrence,
    createdAt: toIso(data["createdAt"]),
  };
}

export async function listActiveReminders(uid: string, maxItems = 100): Promise<ReminderRecord[]> {
  assertOwnedUid(uid);
  const snap = await getDocs(
    query(
      userCollection(uid, P.reminders),
      where("done", "==", false),
      orderBy("dueAt", "asc"),
      limit(maxItems),
    ),
  );
  return snap.docs.map((d) => mapReminder(uid, d.id, d.data()));
}

export async function createReminder(
  uid: string,
  input: { title: string; dueAt: string; recurrence?: ReminderRecurrence; done?: boolean },
): Promise<ReminderRecord> {
  assertOwnedUid(uid);
  const validated = reminderInputSchema.parse(input);
  const id = createDocumentId();
  const dueIso = new Date(validated.dueAt).toISOString();
  const nowIso = new Date().toISOString();
  await setDoc(userDoc(uid, P.reminders, id), {
    uid,
    title: validated.title,
    dueAt: toTimestamp(dueIso),
    done: validated.done,
    recurrence: validated.recurrence,
    createdAt: serverTimestamp(),
  });
  return {
    id,
    uid,
    title: validated.title,
    dueAt: dueIso,
    done: validated.done,
    recurrence: validated.recurrence,
    createdAt: nowIso,
  };
}

export async function updateReminder(
  uid: string,
  reminderId: string,
  patch: { title?: string; dueAt?: string; done?: boolean; recurrence?: ReminderRecurrence },
): Promise<void> {
  assertOwnedUid(uid);
  const update: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    update["title"] = patch.title.trim().slice(0, FIRESTORE_LIMITS.maxReminderTitleChars);
  }
  if (patch.dueAt !== undefined) update["dueAt"] = toTimestamp(patch.dueAt);
  if (patch.done !== undefined) update["done"] = patch.done;
  if (patch.recurrence !== undefined) update["recurrence"] = patch.recurrence;
  if (Object.keys(update).length === 0) return;
  await updateDoc(userDoc(uid, P.reminders, reminderId), update);
}

/**
 * Transactional compare-and-swap claim so multiple open browser tabs cannot
 * trigger the same alarm twice.
 */
export async function claimReminder(
  uid: string,
  reminderId: string,
  expectedDueAtIso: string,
  nextDueAtIso: string | null,
): Promise<boolean> {
  assertOwnedUid(uid);
  const db = getFirebaseDb();
  const ref = userDoc(uid, P.reminders, reminderId);
  const expectedMs = Date.parse(expectedDueAtIso);
  if (!Number.isFinite(expectedMs)) return false;

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return false;
    const data = snap.data() as DocumentData;
    if (data["done"] === true) return false;
    const currentMs = Date.parse(toIso(data["dueAt"], ""));
    if (!Number.isFinite(currentMs) || currentMs !== expectedMs) return false;

    if (nextDueAtIso) {
      tx.update(ref, { dueAt: toTimestamp(nextDueAtIso) });
    } else {
      tx.update(ref, { done: true });
    }
    return true;
  });
}

export async function deleteReminder(uid: string, reminderId: string): Promise<void> {
  assertOwnedUid(uid);
  await deleteDoc(userDoc(uid, P.reminders, reminderId));
}

// ---------------------------------------------------------------------------
// Planner Tasks (`/users/{uid}/plannerTasks`)
// ---------------------------------------------------------------------------

function mapPlannerTask(uid: string, id: string, data: DocumentData): PlannerTaskRecord {
  return {
    id,
    uid,
    title: typeof data["title"] === "string" ? data["title"] : "",
    day: typeof data["day"] === "string" ? data["day"] : "",
    done: Boolean(data["done"]),
    createdAt: toIso(data["createdAt"]),
  };
}

export async function listPlannerTasksByDay(
  uid: string,
  day: string,
): Promise<PlannerTaskRecord[]> {
  assertOwnedUid(uid);
  const snap = await getDocs(
    query(
      userCollection(uid, P.plannerTasks),
      where("day", "==", day),
      orderBy("createdAt", "asc"),
    ),
  );
  return snap.docs.map((d) => mapPlannerTask(uid, d.id, d.data()));
}

export async function listRecentPlannerTasks(
  uid: string,
  maxItems = 50,
): Promise<PlannerTaskRecord[]> {
  assertOwnedUid(uid);
  const snap = await getDocs(
    query(userCollection(uid, P.plannerTasks), orderBy("createdAt", "desc"), limit(maxItems)),
  );
  return snap.docs.map((d) => mapPlannerTask(uid, d.id, d.data()));
}

export async function createPlannerTask(
  uid: string,
  input: { title: string; day: string; done?: boolean },
): Promise<PlannerTaskRecord> {
  assertOwnedUid(uid);
  const validated = plannerTaskInputSchema.parse(input);
  const id = createDocumentId();
  const nowIso = new Date().toISOString();
  await setDoc(userDoc(uid, P.plannerTasks, id), {
    uid,
    title: validated.title,
    day: validated.day,
    done: validated.done,
    createdAt: serverTimestamp(),
  });
  return { id, uid, ...validated, createdAt: nowIso };
}

export async function updatePlannerTask(
  uid: string,
  taskId: string,
  patch: { title?: string; day?: string; done?: boolean },
): Promise<void> {
  assertOwnedUid(uid);
  const update: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    update["title"] = patch.title.trim().slice(0, FIRESTORE_LIMITS.maxTaskTitleChars);
  }
  if (patch.day !== undefined) update["day"] = patch.day;
  if (patch.done !== undefined) update["done"] = patch.done;
  if (Object.keys(update).length === 0) return;
  await updateDoc(userDoc(uid, P.plannerTasks, taskId), update);
}

export async function deletePlannerTask(uid: string, taskId: string): Promise<void> {
  assertOwnedUid(uid);
  await deleteDoc(userDoc(uid, P.plannerTasks, taskId));
}

// ---------------------------------------------------------------------------
// Flashcards (`/users/{uid}/flashcards`)
// ---------------------------------------------------------------------------

function mapFlashcard(uid: string, id: string, data: DocumentData): FlashcardRecord {
  return {
    id,
    uid,
    subject: typeof data["subject"] === "string" ? data["subject"] : "General",
    question: typeof data["question"] === "string" ? data["question"] : "",
    answer: typeof data["answer"] === "string" ? data["answer"] : "",
    createdAt: toIso(data["createdAt"]),
  };
}

export async function listFlashcards(uid: string, maxItems = 250): Promise<FlashcardRecord[]> {
  assertOwnedUid(uid);
  const snap = await getDocs(
    query(userCollection(uid, P.flashcards), orderBy("createdAt", "asc"), limit(maxItems)),
  );
  return snap.docs.map((d) => mapFlashcard(uid, d.id, d.data()));
}

export async function createFlashcardsBatch(
  uid: string,
  cards: Array<{ subject: string; question: string; answer: string }>,
): Promise<FlashcardRecord[]> {
  assertOwnedUid(uid);
  const validated = cards.map((card) => flashcardInputSchema.parse(card));
  const db = getFirebaseDb();
  const nowIso = new Date().toISOString();
  const created: FlashcardRecord[] = [];
  for (const chunk of chunkArray(validated, FIRESTORE_LIMITS.maxWriteBatchOps)) {
    const batch = writeBatch(db);
    for (const card of chunk) {
      const id = createDocumentId();
      batch.set(userDoc(uid, P.flashcards, id), {
        uid,
        ...card,
        createdAt: serverTimestamp(),
      });
      created.push({ id, uid, ...card, createdAt: nowIso });
    }
    await batch.commit();
  }
  return created;
}

export async function deleteFlashcard(uid: string, cardId: string): Promise<void> {
  assertOwnedUid(uid);
  await deleteDoc(userDoc(uid, P.flashcards, cardId));
}

// ---------------------------------------------------------------------------
// Folders & Library Items (`/users/{uid}/folders`, `/users/{uid}/libraryItems`)
// ---------------------------------------------------------------------------

function mapFolder(uid: string, id: string, data: DocumentData): FolderRecord {
  const name = typeof data["name"] === "string" ? data["name"] : "Folder";
  return {
    id,
    uid,
    name,
    nameLower:
      typeof data["nameLower"] === "string" ? data["nameLower"] : normalizeFolderName(name),
    createdAt: toIso(data["createdAt"]),
  };
}

function mapLibraryItem(uid: string, id: string, data: DocumentData): LibraryItemRecord {
  const kind: LibraryItemKind =
    data["kind"] === "image" ||
    data["kind"] === "note" ||
    data["kind"] === "video" ||
    data["kind"] === "music" ||
    data["kind"] === "link"
      ? data["kind"]
      : "note";
  const storageType: LibraryStorageType =
    data["storageType"] === "text" ||
    data["storageType"] === "link" ||
    data["storageType"] === "local-cache"
      ? data["storageType"]
      : data["url"]
        ? "link"
        : "text";
  return {
    id,
    uid,
    folderId: typeof data["folderId"] === "string" ? data["folderId"] : null,
    title: typeof data["title"] === "string" ? data["title"] : "",
    kind,
    content: typeof data["content"] === "string" ? data["content"] : "",
    url: typeof data["url"] === "string" ? data["url"] : "",
    storageType,
    localBlobId: typeof data["localBlobId"] === "string" ? data["localBlobId"] : null,
    mimeType: typeof data["mimeType"] === "string" ? data["mimeType"] : null,
    byteSize: typeof data["byteSize"] === "number" ? data["byteSize"] : null,
    createdAt: toIso(data["createdAt"]),
  };
}

export async function listFolders(uid: string): Promise<FolderRecord[]> {
  assertOwnedUid(uid);
  const snap = await getDocs(query(userCollection(uid, P.folders), orderBy("name", "asc")));
  return snap.docs.map((d) => mapFolder(uid, d.id, d.data()));
}

export async function getFolder(uid: string, folderId: string): Promise<FolderRecord | null> {
  assertOwnedUid(uid);
  const snap = await getDoc(userDoc(uid, P.folders, folderId));
  return snap.exists() ? mapFolder(uid, snap.id, snap.data()) : null;
}

/**
 * Creates or returns an existing folder using a deterministic normalized ID
 * so unique folder names per user are enforced atomically without SQL UNIQUE constraints.
 */
export async function createOrGetFolder(uid: string, rawName: string): Promise<FolderRecord> {
  assertOwnedUid(uid);
  const validated = folderInputSchema.parse({ name: rawName });
  const id = normalizeFolderId(validated.name);
  const nameLower = normalizeFolderName(validated.name);
  const ref = userDoc(uid, P.folders, id);
  const nowIso = new Date().toISOString();

  return runTransaction(getFirebaseDb(), async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists()) {
      return mapFolder(uid, snap.id, snap.data());
    }
    tx.set(ref, {
      uid,
      name: validated.name,
      nameLower,
      createdAt: serverTimestamp(),
    });
    return { id, uid, name: validated.name, nameLower, createdAt: nowIso };
  });
}

export async function listLibraryItems(
  uid: string,
  options: { folderId?: string; maxItems?: number } = {},
): Promise<LibraryItemRecord[]> {
  assertOwnedUid(uid);
  const constraints: QueryConstraint[] = [];
  if (options.folderId) constraints.push(where("folderId", "==", options.folderId));
  constraints.push(orderBy("createdAt", "desc"));
  constraints.push(limit(options.maxItems ?? 200));
  const snap = await getDocs(query(userCollection(uid, P.libraryItems), ...constraints));
  return snap.docs.map((d) => mapLibraryItem(uid, d.id, d.data()));
}

export async function saveLibraryItemMetadata(
  uid: string,
  input: {
    folderId: string | null;
    title: string;
    kind: LibraryItemKind;
    content: string;
    url: string;
    storageType: LibraryStorageType;
    localBlobId: string | null;
    mimeType: string | null;
    byteSize: number | null;
  },
): Promise<LibraryItemRecord> {
  assertOwnedUid(uid);
  const validated = libraryItemInputSchema.parse(input);
  assertWithinDocumentBudget(validated, FIRESTORE_LIMITS.maxDocumentBytes, "Library item");
  const id = createDocumentId();
  const nowIso = new Date().toISOString();
  await setDoc(userDoc(uid, P.libraryItems, id), {
    uid,
    ...validated,
    createdAt: serverTimestamp(),
  });
  return { id, uid, ...validated, createdAt: nowIso };
}

export async function deleteLibraryItem(uid: string, itemId: string): Promise<void> {
  assertOwnedUid(uid);
  await deleteDoc(userDoc(uid, P.libraryItems, itemId));
}

export async function deleteFolderAndItems(uid: string, folderId: string): Promise<string[]> {
  assertOwnedUid(uid);
  const snap = await getDocs(
    query(userCollection(uid, P.libraryItems), where("folderId", "==", folderId)),
  );
  const localBlobIds: string[] = [];
  const itemIds: string[] = [];
  for (const d of snap.docs) {
    itemIds.push(d.id);
    const blobId = d.data()["localBlobId"];
    if (typeof blobId === "string" && blobId.length > 0) {
      localBlobIds.push(blobId);
    }
  }
  await commitBatchedDeletes(uid, P.libraryItems, itemIds);
  await deleteDoc(userDoc(uid, P.folders, folderId));
  return localBlobIds;
}
