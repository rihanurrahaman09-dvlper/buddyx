import { supabase } from "@/integrations/supabase/client";
import { VISION_CONFIG } from "../config/vision.config";
import type { FaceEmbeddingRecord, PersonProfile } from "../types/person.types";
import type { SceneSnapshot } from "../types/scene.types";
import { l2Normalize } from "../utils/cosineSimilarity";
import type {
  EnrollPersonInput,
  FaceStorageAdapter,
  FaceStorageStatus,
  SaveEmbeddingInput,
  UpdatePersonInput,
} from "./FaceStorageAdapter";

const DB_NAME = "buddyx-vision-encrypted-vault";
const DB_VERSION = 1;
const STORE_KEYS = "keys";
const STORE_VAULT = "vault";

interface SerializedEmbeddingRecord extends Omit<FaceEmbeddingRecord, "vector"> {
  vector: number[];
}

interface SerializedPersonProfile extends Omit<PersonProfile, "embeddings"> {
  embeddings: SerializedEmbeddingRecord[];
}

interface EncryptedRecord {
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
}

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function cloneEmbedding(record: FaceEmbeddingRecord): FaceEmbeddingRecord {
  return {
    ...record,
    vector: new Float32Array(record.vector),
  };
}

function clonePerson(profile: PersonProfile): PersonProfile {
  return {
    ...profile,
    embeddings: profile.embeddings.map(cloneEmbedding),
  };
}

function canUseEncryptedIndexedDb(): boolean {
  return (
    typeof indexedDB !== "undefined" &&
    indexedDB !== null &&
    typeof crypto !== "undefined" &&
    Boolean(crypto.subtle) &&
    typeof TextEncoder !== "undefined" &&
    typeof TextDecoder !== "undefined"
  );
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function serializePeople(people: readonly PersonProfile[]): SerializedPersonProfile[] {
  return people.map((p) => ({
    ...p,
    embeddings: p.embeddings.map((e) => ({
      ...e,
      vector: Array.from(e.vector),
    })),
  }));
}

function deserializePeople(raw: unknown): PersonProfile[] {
  if (!Array.isArray(raw)) return [];
  const result: PersonProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const p = item as Partial<SerializedPersonProfile>;
    if (
      typeof p.personId !== "string" ||
      typeof p.userId !== "string" ||
      typeof p.name !== "string"
    ) {
      continue;
    }
    const rawEmbs = Array.isArray(p.embeddings) ? p.embeddings : [];
    const embeddings: FaceEmbeddingRecord[] = [];
    for (const e of rawEmbs) {
      if (!e || typeof e !== "object" || !Array.isArray(e.vector) || e.vector.length === 0)
        continue;
      embeddings.push({
        id: String(e.id ?? createId("emb")),
        personId: p.personId,
        vector: l2Normalize(new Float32Array(e.vector)),
        modelId: String(e.modelId ?? ""),
        modelVersion: String(e.modelVersion ?? ""),
        angle: (e.angle ?? "single") as FaceEmbeddingRecord["angle"],
        qualityScore: typeof e.qualityScore === "number" ? e.qualityScore : 0,
        createdAt: String(e.createdAt ?? new Date().toISOString()),
      });
    }
    if (embeddings.length === 0) continue;
    result.push({
      personId: p.personId,
      userId: p.userId,
      name: p.name,
      relationship:
        typeof p.relationship === "string" ? p.relationship : p.isOwner ? "Owner" : "Known",
      isOwner: Boolean(p.isOwner),
      genderHint: (p.genderHint ?? "unspecified") as PersonProfile["genderHint"],
      embeddings,
      embeddingCount: embeddings.length,
      modelId: String(p.modelId ?? embeddings[0]!.modelId),
      modelVersion: String(p.modelVersion ?? embeddings[0]!.modelVersion),
      enrolledAt: String(p.enrolledAt ?? new Date().toISOString()),
      consentAt: String(p.consentAt ?? new Date().toISOString()),
      updatedAt: String(p.updatedAt ?? new Date().toISOString()),
    });
  }
  return result;
}

function openVaultDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KEYS)) {
        db.createObjectStore(STORE_KEYS);
      }
      if (!db.objectStoreNames.contains(STORE_VAULT)) {
        db.createObjectStore(STORE_VAULT);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed."));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed."));
  });
}

function idbPut(db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed."));
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed."));
  });
}

export interface WebFaceStorageOptions {
  /**
   * Optional session resolver for testing.
   * Defaults to reading the existing authenticated Supabase session without modifying auth state.
   */
  resolveAuthenticatedUserId?: () => Promise<string | null>;
  /** Set false to force volatile in-memory mode (useful for isolated tests). */
  enablePersistentEncryption?: boolean;
  /** Optional IndexedDB database name override for isolated testing. */
  dbName?: string;
}

/**
 * Web storage adapter for biometric templates and scene metadata.
 *
 * SECURITY & PERSISTENCE DESIGN:
 * - Reuses the existing authenticated Supabase session (`supabase.auth.getSession()`).
 * - NEVER writes plaintext biometric embeddings or names to localStorage/sessionStorage.
 * - When Web Crypto + IndexedDB are available, encrypts each user's vault with a
 *   non-extractable AES-GCM-256 `CryptoKey` stored separately inside IndexedDB, so
 *   enrolled profiles survive browser refreshes without exposing raw vectors.
 * - Keys and vault records are scoped by SHA-256(userId) with AAD bound to userId.
 * - If IndexedDB/Web Crypto are unavailable, fails closed to volatile session memory.
 */
export class WebFaceStorageAdapter implements FaceStorageAdapter {
  private readonly peopleByUser = new Map<string, Map<string, PersonProfile>>();
  private readonly scenesByUser = new Map<string, SceneSnapshot[]>();
  private readonly hydrationPromises = new Map<string, Promise<void>>();
  private readonly keyPromises = new Map<string, Promise<CryptoKey>>();
  private readonly resolveUserId: () => Promise<string | null>;
  private readonly persistenceEnabled: boolean;
  private readonly dbName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private lastPersistenceError: string | null = null;

  constructor(options: WebFaceStorageOptions = {}) {
    this.resolveUserId =
      options.resolveAuthenticatedUserId ??
      (async () => {
        try {
          const { data } = await supabase.auth.getSession();
          return data.session?.user?.id ?? null;
        } catch {
          return null;
        }
      });
    this.persistenceEnabled =
      (options.enablePersistentEncryption ?? true) && canUseEncryptedIndexedDb();
    this.dbName = options.dbName ?? DB_NAME;
  }

  private async getDb(): Promise<IDBDatabase | null> {
    if (!this.persistenceEnabled) return null;
    if (!this.dbPromise) {
      this.dbPromise = openVaultDb(this.dbName);
    }
    try {
      return await this.dbPromise;
    } catch {
      this.dbPromise = null;
      return null;
    }
  }

  private async getOrCreateUserKey(db: IDBDatabase, userHash: string): Promise<CryptoKey> {
    const existingPromise = this.keyPromises.get(userHash);
    if (existingPromise) return existingPromise;

    const promise = (async () => {
      const existing = await idbGet<CryptoKey>(db, STORE_KEYS, userHash);
      if (existing) return existing;
      // Non-extractable AES-GCM-256 key: raw key bytes can never be read out by JS.
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ]);
      await idbPut(db, STORE_KEYS, userHash, key);
      return key;
    })().finally(() => {
      this.keyPromises.delete(userHash);
    });

    this.keyPromises.set(userHash, promise);
    return promise;
  }

  private async writeEncryptedRecord(
    userId: string,
    kind: "faces" | "scenes",
    payload: unknown,
  ): Promise<void> {
    if (!this.persistenceEnabled) return;
    const db = await this.getDb();
    if (!db) {
      const msg = "Encrypted browser storage (IndexedDB) could not be opened on this device.";
      this.lastPersistenceError = msg;
      if (kind === "faces") throw new Error(msg);
      return;
    }
    try {
      const userHash = await sha256Hex(`vision-user:${userId}`);
      const key = await this.getOrCreateUserKey(db, userHash);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(JSON.stringify(payload));
      const aad = new TextEncoder().encode(`${kind}:${userId}`);
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: aad },
        key,
        encoded,
      );
      encoded.fill(0);
      const record: EncryptedRecord = { iv, ciphertext };
      await idbPut(db, STORE_VAULT, `${userHash}:${kind}`, record);
      this.lastPersistenceError = null;
    } catch (err) {
      // Never fall back to plaintext storage on error — surface the failure truthfully.
      const msg =
        err instanceof Error
          ? `Could not save encrypted face data: ${err.message}`
          : "Could not save encrypted face data in this browser.";
      this.lastPersistenceError = msg;
      if (kind === "faces") throw new Error(msg);
    }
  }

  private async readEncryptedRecord(
    userId: string,
    kind: "faces" | "scenes",
  ): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
    const db = await this.getDb();
    if (!db) {
      return {
        ok: false,
        error: "Encrypted browser storage (IndexedDB) could not be opened.",
      };
    }
    try {
      const userHash = await sha256Hex(`vision-user:${userId}`);
      const record = await idbGet<EncryptedRecord>(db, STORE_VAULT, `${userHash}:${kind}`);
      if (!record?.iv || !record?.ciphertext) return { ok: true, data: null };
      const key = await idbGet<CryptoKey>(db, STORE_KEYS, userHash);
      if (!key) return { ok: true, data: null };
      const aad = new TextEncoder().encode(`${kind}:${userId}`);
      const decrypted = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: record.iv as BufferSource, additionalData: aad },
        key,
        record.ciphertext,
      );
      const jsonText = new TextDecoder().decode(decrypted);
      return { ok: true, data: JSON.parse(jsonText) as unknown };
    } catch (err) {
      // Tampered or undecryptable data fails closed cleanly, with diagnostic notice.
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Saved encrypted face data could not be read in this browser.",
      };
    }
  }

  private async hydrateUserIfNeeded(userId: string): Promise<void> {
    if (!this.persistenceEnabled) return;
    const existingPromise = this.hydrationPromises.get(userId);
    if (existingPromise) {
      await existingPromise;
      return;
    }

    let transientFailure = false;
    const promise = (async () => {
      const [facesRes, scenesRes] = await Promise.all([
        this.readEncryptedRecord(userId, "faces"),
        this.readEncryptedRecord(userId, "scenes"),
      ]);

      if (!facesRes.ok) {
        transientFailure = true;
        this.lastPersistenceError = facesRes.error;
      } else {
        this.lastPersistenceError = null;
        if (facesRes.data) {
          const restored = deserializePeople(facesRes.data);
          if (restored.length > 0) {
            const map = this.getUserPeopleMap(userId);
            for (const p of restored) {
              if (!map.has(p.personId)) {
                map.set(p.personId, p);
              }
            }
          }
        }
      }

      if (scenesRes.ok && Array.isArray(scenesRes.data) && !this.scenesByUser.has(userId)) {
        const max = VISION_CONFIG.scene.maxSnapshots;
        const trimmed = (scenesRes.data as SceneSnapshot[]).slice(-max);
        this.scenesByUser.set(userId, trimmed);
      }
    })();

    this.hydrationPromises.set(userId, promise);
    try {
      await promise;
      if (transientFailure && this.lastPersistenceError) {
        throw new Error(this.lastPersistenceError);
      }
    } finally {
      // Never permanently cache a failed read so subsequent refreshes/retries recover.
      if (transientFailure) {
        this.hydrationPromises.delete(userId);
      }
    }
  }

  private async persistFaces(userId: string): Promise<void> {
    const map = this.peopleByUser.get(userId);
    const list = map ? [...map.values()] : [];
    if (list.length === 0) {
      const db = await this.getDb();
      if (db) {
        try {
          const userHash = await sha256Hex(`vision-user:${userId}`);
          await idbDelete(db, STORE_VAULT, `${userHash}:faces`);
        } catch {
          // ignore
        }
      }
      return;
    }
    await this.writeEncryptedRecord(userId, "faces", serializePeople(list));
  }

  private async persistScenes(userId: string): Promise<void> {
    const list = this.scenesByUser.get(userId) ?? [];
    if (list.length === 0) {
      const db = await this.getDb();
      if (db) {
        try {
          const userHash = await sha256Hex(`vision-user:${userId}`);
          await idbDelete(db, STORE_VAULT, `${userHash}:scenes`);
        } catch {
          // ignore
        }
      }
      return;
    }
    await this.writeEncryptedRecord(userId, "scenes", list);
  }

  private async assertAuthorizedUser(expectedUserId: string): Promise<void> {
    if (!expectedUserId) {
      throw new Error("Authenticated user ID is required for biometric storage access.");
    }
    let activeUserId = await this.resolveUserId();
    // Handle transient preview-auth broker latency once before rejecting.
    if (!activeUserId) {
      await new Promise((r) => setTimeout(r, 200));
      activeUserId = await this.resolveUserId();
    }
    if (!activeUserId || activeUserId !== expectedUserId) {
      throw new Error("Unauthorized biometric storage access: session user mismatch.");
    }
  }

  private getUserPeopleMap(userId: string): Map<string, PersonProfile> {
    let map = this.peopleByUser.get(userId);
    if (!map) {
      map = new Map<string, PersonProfile>();
      this.peopleByUser.set(userId, map);
    }
    return map;
  }

  getStorageStatus(): FaceStorageStatus {
    if (this.lastPersistenceError) {
      return {
        storageMode: "unavailable",
        persistentEncryptionActive: false,
        summary: this.lastPersistenceError,
      };
    }
    if (this.persistenceEnabled) {
      return {
        storageMode: "encrypted-indexeddb",
        persistentEncryptionActive: true,
        summary:
          "Saved securely on this device (AES-GCM-256 encrypted IndexedDB with a non-extractable key). Profiles stay saved after refresh; nothing is stored in localStorage.",
      };
    }
    return {
      storageMode: "memory-only-fail-closed",
      persistentEncryptionActive: false,
      summary:
        "Session memory only (fail-closed): encrypted browser storage is unavailable here, and biometric templates are never written to localStorage.",
    };
  }

  async enrollPerson(input: EnrollPersonInput): Promise<PersonProfile> {
    await this.assertAuthorizedUser(input.userId);
    await this.hydrateUserIfNeeded(input.userId);

    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error("Person name is required for enrollment.");
    }
    if (input.embeddings.length === 0) {
      throw new Error("At least one valid face embedding is required for enrollment.");
    }

    const userMap = this.getUserPeopleMap(input.userId);
    const now = new Date().toISOString();

    // If re-enrolling owner, replace existing owner record for this user cleanly.
    let existingOwnerId: string | null = null;
    if (input.isOwner) {
      for (const [id, profile] of userMap.entries()) {
        if (profile.isOwner) {
          existingOwnerId = id;
          break;
        }
      }
    }

    const personId = existingOwnerId ?? createId("person");
    const primaryModel = input.embeddings[0]!;
    const embeddings: FaceEmbeddingRecord[] = input.embeddings.map((item) => ({
      id: createId("emb"),
      personId,
      vector: l2Normalize(item.vector),
      modelId: item.modelId,
      modelVersion: item.modelVersion,
      angle: item.angle,
      qualityScore: item.qualityScore,
      createdAt: now,
    }));

    const profile: PersonProfile = {
      personId,
      userId: input.userId,
      name: trimmedName,
      relationship: input.relationship.trim() || (input.isOwner ? "Owner" : "Known Person"),
      isOwner: input.isOwner,
      genderHint: input.genderHint ?? "unspecified",
      embeddings,
      embeddingCount: embeddings.length,
      modelId: primaryModel.modelId,
      modelVersion: primaryModel.modelVersion,
      enrolledAt: now,
      consentAt: input.consent.grantedAt,
      updatedAt: now,
    };

    const previous = userMap.get(personId);
    userMap.set(personId, profile);
    try {
      await this.persistFaces(input.userId);
    } catch (err) {
      if (previous) {
        userMap.set(personId, previous);
      } else {
        userMap.delete(personId);
      }
      throw err;
    }
    return clonePerson(profile);
  }

  async getEnrolledPeople(userId: string): Promise<PersonProfile[]> {
    await this.assertAuthorizedUser(userId);
    await this.hydrateUserIfNeeded(userId);
    const userMap = this.peopleByUser.get(userId);
    if (!userMap) return [];
    return [...userMap.values()].map(clonePerson);
  }

  async getOwnerProfile(userId: string): Promise<PersonProfile | null> {
    await this.assertAuthorizedUser(userId);
    await this.hydrateUserIfNeeded(userId);
    const userMap = this.peopleByUser.get(userId);
    if (!userMap) return null;
    for (const profile of userMap.values()) {
      if (profile.isOwner) return clonePerson(profile);
    }
    return null;
  }

  async saveEmbedding(input: SaveEmbeddingInput): Promise<FaceEmbeddingRecord> {
    await this.assertAuthorizedUser(input.userId);
    await this.hydrateUserIfNeeded(input.userId);
    const userMap = this.getUserPeopleMap(input.userId);
    const person = userMap.get(input.personId);
    if (!person) {
      throw new Error("Cannot save embedding: enrolled person not found for this user.");
    }
    const now = new Date().toISOString();
    const record: FaceEmbeddingRecord = {
      id: createId("emb"),
      personId: input.personId,
      vector: l2Normalize(input.vector),
      modelId: input.modelId,
      modelVersion: input.modelVersion,
      angle: input.angle,
      qualityScore: input.qualityScore,
      createdAt: now,
    };
    const prevEmbeddings = person.embeddings.map(cloneEmbedding);
    const prevUpdatedAt = person.updatedAt;
    if (input.replaceEmbeddingId) {
      const replaceIdx = person.embeddings.findIndex((e) => e.id === input.replaceEmbeddingId);
      if (replaceIdx >= 0) {
        const old = person.embeddings[replaceIdx];
        old?.vector.fill(0);
        person.embeddings[replaceIdx] = record;
      } else {
        person.embeddings.push(record);
      }
    } else {
      person.embeddings.push(record);
    }
    person.embeddingCount = person.embeddings.length;
    person.updatedAt = now;
    try {
      await this.persistFaces(input.userId);
    } catch (err) {
      person.embeddings = prevEmbeddings;
      person.embeddingCount = prevEmbeddings.length;
      person.updatedAt = prevUpdatedAt;
      throw err;
    }
    return cloneEmbedding(record);
  }

  async updatePerson(input: UpdatePersonInput): Promise<PersonProfile | null> {
    await this.assertAuthorizedUser(input.userId);
    await this.hydrateUserIfNeeded(input.userId);
    const userMap = this.peopleByUser.get(input.userId);
    const person = userMap?.get(input.personId);
    if (!person) return null;

    if (typeof input.name === "string" && input.name.trim()) {
      person.name = input.name.trim();
    }
    if (typeof input.relationship === "string") {
      person.relationship = input.relationship.trim() || person.relationship;
    }
    if (input.genderHint !== undefined) {
      person.genderHint = input.genderHint;
    }
    person.updatedAt = new Date().toISOString();
    await this.persistFaces(input.userId);
    return clonePerson(person);
  }

  async deletePerson(userId: string, personId: string): Promise<boolean> {
    await this.assertAuthorizedUser(userId);
    await this.hydrateUserIfNeeded(userId);
    const userMap = this.peopleByUser.get(userId);
    if (!userMap) return false;
    const target = userMap.get(personId);
    if (!target) return false;
    // Zero out raw float buffers before releasing references.
    for (const emb of target.embeddings) {
      emb.vector.fill(0);
    }
    const deleted = userMap.delete(personId);
    await this.persistFaces(userId);
    return deleted;
  }

  async purgeFaceData(userId: string): Promise<void> {
    await this.assertAuthorizedUser(userId);
    const userMap = this.peopleByUser.get(userId);
    if (userMap) {
      for (const person of userMap.values()) {
        for (const emb of person.embeddings) {
          emb.vector.fill(0);
        }
      }
      userMap.clear();
      this.peopleByUser.delete(userId);
    }
    this.scenesByUser.delete(userId);
    this.hydrationPromises.delete(userId);

    const db = await this.getDb();
    if (db) {
      try {
        const userHash = await sha256Hex(`vision-user:${userId}`);
        await Promise.all([
          idbDelete(db, STORE_VAULT, `${userHash}:faces`),
          idbDelete(db, STORE_VAULT, `${userHash}:scenes`),
          idbDelete(db, STORE_KEYS, userHash),
        ]);
      } catch {
        // ignore IndexedDB delete errors after clearing memory
      }
    }
  }

  async saveSceneSnapshot(snapshot: SceneSnapshot): Promise<void> {
    await this.assertAuthorizedUser(snapshot.userId);
    await this.hydrateUserIfNeeded(snapshot.userId);
    const list = this.scenesByUser.get(snapshot.userId) ?? [];
    list.push({
      ...snapshot,
      presentRecognizedPersonIds: [...snapshot.presentRecognizedPersonIds],
      presentRecognizedNames: [...snapshot.presentRecognizedNames],
      presentUnknownTrackIds: [...snapshot.presentUnknownTrackIds],
      backgroundSignature: snapshot.backgroundSignature
        ? {
            ...snapshot.backgroundSignature,
            cells: [...snapshot.backgroundSignature.cells],
          }
        : null,
      metadata: { ...snapshot.metadata },
    });
    const max = VISION_CONFIG.scene.maxSnapshots;
    const trimmed = list.length > max ? list.slice(list.length - max) : list;
    this.scenesByUser.set(snapshot.userId, trimmed);
    await this.persistScenes(snapshot.userId);
  }

  async getPreviousSceneSnapshot(userId: string): Promise<SceneSnapshot | null> {
    await this.assertAuthorizedUser(userId);
    await this.hydrateUserIfNeeded(userId);
    const list = this.scenesByUser.get(userId);
    if (!list || list.length === 0) return null;
    const last = list[list.length - 1];
    return last ? { ...last } : null;
  }

  async getSceneSnapshots(userId: string): Promise<SceneSnapshot[]> {
    await this.assertAuthorizedUser(userId);
    await this.hydrateUserIfNeeded(userId);
    return (this.scenesByUser.get(userId) ?? []).map((s) => ({ ...s }));
  }

  async purgeSceneSnapshots(userId: string): Promise<void> {
    await this.assertAuthorizedUser(userId);
    this.scenesByUser.delete(userId);
    await this.persistScenes(userId);
  }
}
