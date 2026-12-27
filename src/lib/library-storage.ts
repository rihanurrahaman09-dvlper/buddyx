import {
  createDocumentId,
  FIRESTORE_LIMITS,
  isInlineDataUrl,
  libraryItemInputSchema,
  type LibraryItemKind,
  type LibraryStorageType,
} from "./firestore-types";
import { safeMediaUrl } from "./workspace";

/**
 * Spark-free (no billing upgrade) Library Storage Adapter.
 * - Text notes (<= 90 KB) and HTTPS external links are stored in Firestore metadata docs.
 * - Binary files are stored strictly in browser IndexedDB on this device only.
 * - Inline base64 data URLs are NEVER written to Firestore.
 * - Firebase Storage remains disabled unless explicitly approved with Blaze billing.
 */

export const LOCAL_ONLY_STORAGE_NOTICE =
  "Stored locally on this device only (IndexedDB). Binary files do not sync across devices.";

export const INDEXED_DB_NAME = "buddyx-local-library-v1";
export const INDEXED_DB_STORE = "blobs";
const INDEXED_DB_VERSION = 1;

export interface LocalBinaryRecord {
  id: string;
  uid: string;
  fileName: string;
  mimeType: string;
  size: number;
  blob: Blob;
  createdAt: string;
}

export interface PreparedLibraryItem {
  title: string;
  folderId: string | null;
  kind: LibraryItemKind;
  content: string;
  url: string;
  storageType: LibraryStorageType;
  localBlobId: string | null;
  mimeType: string | null;
  byteSize: number | null;
  syncNotice: string | null;
}

export interface LibraryBinaryStorage {
  readonly kind: "indexeddb" | "disabled";
  readonly syncsAcrossDevices: boolean;
  readonly notice: string;
  saveBlob(
    uid: string,
    file: Blob,
    fileName: string,
    mimeType?: string,
  ): Promise<LocalBinaryRecord>;
  getBlob(uid: string, blobId: string): Promise<LocalBinaryRecord | null>;
  deleteBlob(uid: string, blobId: string): Promise<void>;
  listBlobIds(uid: string): Promise<string[]>;
  createObjectUrl(uid: string, blobId: string): Promise<string | null>;
}

function isIndexedDbAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function assertValidUid(uid: string): void {
  if (!uid || typeof uid !== "string" || uid.trim().length === 0) {
    throw new Error("A signed-in Firebase user ID is required for local library storage.");
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    throw new Error("Local file storage (IndexedDB) is unavailable in this environment.");
  }
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(INDEXED_DB_NAME, INDEXED_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(INDEXED_DB_STORE)) {
        const store = db.createObjectStore(INDEXED_DB_STORE, { keyPath: "id" });
        store.createIndex("by_uid", "uid", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open local IndexedDB library store."));
  });
}

function runTx<T>(
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(INDEXED_DB_STORE, mode);
        const store = tx.objectStore(INDEXED_DB_STORE);
        const req = executor(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB operation failed."));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("IndexedDB transaction failed."));
        };
      }),
  );
}

export class IndexedDbLibraryStorage implements LibraryBinaryStorage {
  readonly kind = "indexeddb" as const;
  readonly syncsAcrossDevices = false;
  readonly notice = LOCAL_ONLY_STORAGE_NOTICE;

  async saveBlob(
    uid: string,
    file: Blob,
    fileName: string,
    mimeType?: string,
  ): Promise<LocalBinaryRecord> {
    assertValidUid(uid);
    if (file.size > FIRESTORE_LIMITS.maxLocalBinaryBytes) {
      const maxMb = Math.round(FIRESTORE_LIMITS.maxLocalBinaryBytes / (1024 * 1024));
      throw new Error(
        `File exceeds the ${maxMb} MB local storage limit. Use an HTTPS link for larger media.`,
      );
    }
    const record: LocalBinaryRecord = {
      id: createDocumentId(),
      uid,
      fileName: fileName.trim().slice(0, FIRESTORE_LIMITS.maxLibraryTitleChars) || "untitled",
      mimeType: (mimeType || file.type || "application/octet-stream").slice(0, 120),
      size: file.size,
      blob: file,
      createdAt: new Date().toISOString(),
    };
    await runTx("readwrite", (store) => store.put(record));
    return record;
  }

  async getBlob(uid: string, blobId: string): Promise<LocalBinaryRecord | null> {
    assertValidUid(uid);
    const result = (await runTx("readonly", (store) => store.get(blobId))) as
      LocalBinaryRecord | undefined;
    // Enforce per-user isolation even in local device storage.
    if (!result || result.uid !== uid) return null;
    return result;
  }

  async deleteBlob(uid: string, blobId: string): Promise<void> {
    assertValidUid(uid);
    const existing = await this.getBlob(uid, blobId);
    if (!existing) return;
    await runTx("readwrite", (store) => store.delete(blobId));
  }

  async listBlobIds(uid: string): Promise<string[]> {
    assertValidUid(uid);
    const records = (await runTx("readonly", (store) => {
      const index = store.index("by_uid");
      return index.getAll(uid);
    })) as LocalBinaryRecord[];
    return records.map((r) => r.id);
  }

  async createObjectUrl(uid: string, blobId: string): Promise<string | null> {
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
    const record = await this.getBlob(uid, blobId);
    if (!record) return null;
    return URL.createObjectURL(record.blob);
  }
}

export const localLibraryStorage: LibraryBinaryStorage = new IndexedDbLibraryStorage();

/**
 * Validates and prepares metadata before saving to Firestore under `/users/{uid}/libraryItems`.
 * Explicitly rejects inline `data:` base64 payloads so Firestore's 1 MiB limit can never be breached.
 */
export function prepareTextOrLinkLibraryItem(input: {
  title: string;
  folderId?: string | null;
  kind: LibraryItemKind;
  content?: string;
  url?: string;
}): PreparedLibraryItem {
  const url = (input.url ?? "").trim();
  const content = input.content ?? "";

  if (url && isInlineDataUrl(url)) {
    throw new Error(
      "Binary/base64 files cannot be stored in Firestore. Save them with localLibraryStorage (IndexedDB) or use an HTTPS link.",
    );
  }
  if (url) {
    const safe = safeMediaUrl(url);
    if (!safe || !/^https:\/\//i.test(safe)) {
      throw new Error("Only valid HTTPS links can be saved to Firestore library items.");
    }
  }

  const storageType: LibraryStorageType = url ? "link" : "text";
  const validated = libraryItemInputSchema.parse({
    folderId: input.folderId ?? null,
    title: input.title,
    kind: input.kind,
    content: content.slice(0, FIRESTORE_LIMITS.maxLibraryContentChars),
    url,
    storageType,
    localBlobId: null,
    mimeType: null,
    byteSize: null,
  });

  return {
    ...validated,
    syncNotice: null,
  };
}

/**
 * Stores a binary file in IndexedDB (device-local only) and returns the compact metadata
 * object safe for saving into Firestore `/users/{uid}/libraryItems`.
 */
export async function prepareLocalBinaryLibraryItem(
  uid: string,
  input: {
    file: Blob;
    title: string;
    folderId?: string | null;
    kind: LibraryItemKind;
    content?: string;
    storage?: LibraryBinaryStorage;
  },
): Promise<PreparedLibraryItem> {
  const adapter = input.storage ?? localLibraryStorage;
  const saved = await adapter.saveBlob(uid, input.file, input.title, input.file.type);
  const validated = libraryItemInputSchema.parse({
    folderId: input.folderId ?? null,
    title: input.title,
    kind: input.kind,
    content: (input.content ?? "").slice(0, FIRESTORE_LIMITS.maxLibraryContentChars),
    url: "",
    storageType: "local-cache",
    localBlobId: saved.id,
    mimeType: saved.mimeType,
    byteSize: saved.size,
  });

  return {
    ...validated,
    syncNotice: adapter.notice,
  };
}
