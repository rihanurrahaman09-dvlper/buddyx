import { supabase } from "@/integrations/supabase/client";
import type {
  ElectronVisionBridge,
  EncryptedFaceEnvelope,
  EncryptedSceneEnvelope,
  SerializedEmbeddingRecord,
  SerializedPersonProfile,
  SerializedSceneSnapshot,
  VisionEncryptedStorageStatus,
} from "../../../electron/vision/visionTypes";
import { VISION_STORAGE_SCHEMA_VERSION } from "../../../electron/vision/visionTypes";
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

declare global {
  interface Window {
    visionBridge?: ElectronVisionBridge;
  }
}

export function getElectronVisionBridge(): ElectronVisionBridge | null {
  if (typeof window === "undefined") return null;
  const candidate = window.visionBridge;
  if (!candidate || candidate.isElectronVision !== true) return null;
  return candidate;
}

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function serializeEmbedding(record: FaceEmbeddingRecord): SerializedEmbeddingRecord {
  return {
    id: record.id,
    personId: record.personId,
    vector: Array.from(record.vector),
    modelId: record.modelId,
    modelVersion: record.modelVersion,
    angle: record.angle,
    qualityScore: record.qualityScore,
    createdAt: record.createdAt,
  };
}

function deserializeEmbedding(record: SerializedEmbeddingRecord): FaceEmbeddingRecord {
  return {
    id: record.id,
    personId: record.personId,
    vector: l2Normalize(Float32Array.from(record.vector)),
    modelId: record.modelId,
    modelVersion: record.modelVersion,
    angle: record.angle,
    qualityScore: record.qualityScore,
    createdAt: record.createdAt,
  };
}

function serializePerson(profile: PersonProfile): SerializedPersonProfile {
  return {
    personId: profile.personId,
    userId: profile.userId,
    name: profile.name,
    relationship: profile.relationship,
    isOwner: profile.isOwner,
    genderHint: profile.genderHint,
    embeddings: profile.embeddings.map(serializeEmbedding),
    embeddingCount: profile.embeddings.length,
    modelId: profile.modelId,
    modelVersion: profile.modelVersion,
    enrolledAt: profile.enrolledAt,
    consentAt: profile.consentAt,
    updatedAt: profile.updatedAt,
  };
}

function deserializePerson(profile: SerializedPersonProfile): PersonProfile {
  const embeddings = profile.embeddings.map(deserializeEmbedding);
  return {
    personId: profile.personId,
    userId: profile.userId,
    name: profile.name,
    relationship: profile.relationship,
    isOwner: profile.isOwner,
    genderHint: profile.genderHint,
    embeddings,
    embeddingCount: embeddings.length,
    modelId: profile.modelId,
    modelVersion: profile.modelVersion,
    enrolledAt: profile.enrolledAt,
    consentAt: profile.consentAt,
    updatedAt: profile.updatedAt,
  };
}

function serializeSnapshot(s: SceneSnapshot): SerializedSceneSnapshot {
  return {
    sceneId: s.sceneId,
    userId: s.userId,
    timestamp: s.timestamp,
    presentRecognizedPersonIds: [...s.presentRecognizedPersonIds],
    presentRecognizedNames: [...s.presentRecognizedNames],
    presentUnknownTrackIds: [...s.presentUnknownTrackIds],
    backgroundSignature: s.backgroundSignature
      ? {
          cols: s.backgroundSignature.cols,
          rows: s.backgroundSignature.rows,
          cells: [...s.backgroundSignature.cells],
          hash: s.backgroundSignature.hash,
        }
      : null,
    metadata: { ...s.metadata },
  };
}

function deserializeSnapshot(s: SerializedSceneSnapshot): SceneSnapshot {
  return {
    sceneId: s.sceneId,
    userId: s.userId,
    timestamp: s.timestamp,
    presentRecognizedPersonIds: [...s.presentRecognizedPersonIds],
    presentRecognizedNames: [...s.presentRecognizedNames],
    presentUnknownTrackIds: [...s.presentUnknownTrackIds],
    backgroundSignature: s.backgroundSignature
      ? {
          cols: s.backgroundSignature.cols,
          rows: s.backgroundSignature.rows,
          cells: [...s.backgroundSignature.cells],
          hash: s.backgroundSignature.hash,
        }
      : null,
    metadata: { ...s.metadata },
  };
}

export interface ElectronFaceStorageAdapterOptions {
  /** Optional explicit bridge override (defaults to `window.visionBridge`). */
  bridge?: ElectronVisionBridge | null;
  /** Optional session user resolver for testing (defaults to existing Supabase session). */
  resolveAuthenticatedUserId?: () => Promise<string | null>;
}

const NOT_CONNECTED_MESSAGE =
  "Electron main-process safeStorage bridge is not connected in this build. No Electron encryption is active.";

/**
 * Production Electron storage adapter wired to the narrow `window.visionBridge` preload API.
 *
 * SECURITY GUARANTEES:
 * - Reuses the existing authenticated Supabase session (`userId` ownership check).
 * - Encrypts all biometric templates and scene snapshots via Electron `safeStorage`
 *   in the Main Process; never writes plaintext embeddings or uses `localStorage`.
 * - Never fakes encryption: if `safeStorage` is unavailable (or Linux `basic_text`),
 *   persistence refuses to write and reports `persistentEncryptionActive: false`.
 * - Supports full per-user deletion via `purgeFaceData(userId)`.
 */
export class ElectronFaceStorageAdapter implements FaceStorageAdapter {
  private readonly bridge: ElectronVisionBridge | null;
  private readonly resolveUserId: () => Promise<string | null>;
  private cachedStatus: FaceStorageStatus;

  constructor(options?: ElectronFaceStorageAdapterOptions | ElectronVisionBridge | null) {
    if (options && "isElectronVision" in options) {
      this.bridge = options;
      this.resolveUserId = this.defaultResolveUserId;
    } else if (options === null) {
      this.bridge = null;
      this.resolveUserId = this.defaultResolveUserId;
    } else {
      this.bridge = options?.bridge !== undefined ? options.bridge : getElectronVisionBridge();
      this.resolveUserId = options?.resolveAuthenticatedUserId ?? this.defaultResolveUserId;
    }

    this.cachedStatus = this.bridge
      ? {
          storageMode: "electron-safe-storage",
          persistentEncryptionActive: false,
          summary: "Checking Electron safeStorage encryption availability...",
        }
      : {
          storageMode: "unavailable",
          persistentEncryptionActive: false,
          summary: NOT_CONNECTED_MESSAGE,
        };
  }

  private async defaultResolveUserId(): Promise<string | null> {
    try {
      const { data } = await supabase.auth.getSession();
      return data.session?.user?.id ?? null;
    } catch {
      return null;
    }
  }

  private requireBridge(): ElectronVisionBridge {
    if (!this.bridge) {
      throw new Error(NOT_CONNECTED_MESSAGE);
    }
    return this.bridge;
  }

  private async assertAuthorizedUser(expectedUserId: string): Promise<void> {
    if (!expectedUserId) {
      throw new Error("Authenticated user ID is required for biometric storage access.");
    }
    const activeUserId = await this.resolveUserId();
    if (!activeUserId || activeUserId !== expectedUserId) {
      throw new Error("Unauthorized biometric storage access: session user mismatch.");
    }
  }

  getStorageStatus(): FaceStorageStatus {
    return this.cachedStatus;
  }

  /** Refreshes live OS keychain/DPAPI/libsecret encryption status from the Electron Main Process. */
  async refreshStorageStatus(): Promise<FaceStorageStatus> {
    if (!this.bridge) {
      this.cachedStatus = {
        storageMode: "unavailable",
        persistentEncryptionActive: false,
        summary: NOT_CONNECTED_MESSAGE,
      };
      return this.cachedStatus;
    }

    try {
      const status: VisionEncryptedStorageStatus = await this.bridge.getVisionStorageStatus();
      this.cachedStatus = status.encryptionAvailable
        ? {
            storageMode: "electron-safe-storage",
            persistentEncryptionActive: true,
            summary: status.summary,
          }
        : {
            storageMode: "unavailable",
            persistentEncryptionActive: false,
            summary: status.summary,
          };
    } catch {
      this.cachedStatus = {
        storageMode: "unavailable",
        persistentEncryptionActive: false,
        summary: "Could not verify Electron safeStorage status. Biometric persistence is disabled.",
      };
    }
    return this.cachedStatus;
  }

  private async readPeopleInternal(userId: string): Promise<PersonProfile[]> {
    const bridge = this.requireBridge();
    const res = await bridge.readEncryptedFaceData(userId);
    if (!res.ok) {
      throw new Error(res.error);
    }
    if (!res.data) return [];
    if (res.data.userId !== userId) {
      throw new Error("Stored biometric record failed user ownership verification.");
    }
    return res.data.people.map(deserializePerson);
  }

  private async writePeopleInternal(userId: string, people: PersonProfile[]): Promise<void> {
    const bridge = this.requireBridge();
    const available = await bridge.isEncryptionAvailable();
    if (!available) {
      await this.refreshStorageStatus();
      throw new Error(
        this.cachedStatus.summary ||
          "OS encryption is unavailable; refusing to save biometric data in plaintext.",
      );
    }
    const envelope: EncryptedFaceEnvelope = {
      schemaVersion: VISION_STORAGE_SCHEMA_VERSION,
      userId,
      modelId: VISION_CONFIG.embeddingModel.id,
      modelVersion: VISION_CONFIG.embeddingModel.version,
      updatedAt: new Date().toISOString(),
      people: people.map(serializePerson),
    };
    const res = await bridge.saveEncryptedFaceData(userId, envelope);
    if (!res.ok) {
      throw new Error(res.error);
    }
  }

  async enrollPerson(input: EnrollPersonInput): Promise<PersonProfile> {
    this.requireBridge();
    await this.assertAuthorizedUser(input.userId);
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error("Person name is required for enrollment.");
    }
    if (input.embeddings.length === 0) {
      throw new Error("At least one valid face embedding is required for enrollment.");
    }

    const existing = await this.readPeopleInternal(input.userId);
    const now = new Date().toISOString();
    const existingOwner = input.isOwner ? existing.find((p) => p.isOwner) : undefined;
    const personId = existingOwner?.personId ?? createId("person");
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

    const next = existingOwner
      ? existing.map((p) => (p.personId === existingOwner.personId ? profile : p))
      : [...existing, profile];

    await this.writePeopleInternal(input.userId, next);
    return profile;
  }

  async getEnrolledPeople(userId: string): Promise<PersonProfile[]> {
    this.requireBridge();
    await this.assertAuthorizedUser(userId);
    return this.readPeopleInternal(userId);
  }

  async getOwnerProfile(userId: string): Promise<PersonProfile | null> {
    this.requireBridge();
    await this.assertAuthorizedUser(userId);
    const people = await this.readPeopleInternal(userId);
    return people.find((p) => p.isOwner) ?? null;
  }

  async saveEmbedding(input: SaveEmbeddingInput): Promise<FaceEmbeddingRecord> {
    this.requireBridge();
    await this.assertAuthorizedUser(input.userId);
    const people = await this.readPeopleInternal(input.userId);
    const target = people.find((p) => p.personId === input.personId);
    if (!target) {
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
    const nextEmbeddings = (() => {
      if (input.replaceEmbeddingId) {
        const idx = target.embeddings.findIndex((e) => e.id === input.replaceEmbeddingId);
        if (idx >= 0) {
          const copy = [...target.embeddings];
          copy[idx] = record;
          return copy;
        }
      }
      return [...target.embeddings, record];
    })();
    const updated: PersonProfile = {
      ...target,
      embeddings: nextEmbeddings,
      embeddingCount: nextEmbeddings.length,
      updatedAt: now,
    };
    await this.writePeopleInternal(
      input.userId,
      people.map((p) => (p.personId === target.personId ? updated : p)),
    );
    return record;
  }

  async updatePerson(input: UpdatePersonInput): Promise<PersonProfile | null> {
    this.requireBridge();
    await this.assertAuthorizedUser(input.userId);
    const people = await this.readPeopleInternal(input.userId);
    const target = people.find((p) => p.personId === input.personId);
    if (!target) return null;

    const updated: PersonProfile = {
      ...target,
      name: typeof input.name === "string" && input.name.trim() ? input.name.trim() : target.name,
      relationship:
        typeof input.relationship === "string"
          ? input.relationship.trim() || target.relationship
          : target.relationship,
      genderHint: input.genderHint !== undefined ? input.genderHint : target.genderHint,
      updatedAt: new Date().toISOString(),
    };
    await this.writePeopleInternal(
      input.userId,
      people.map((p) => (p.personId === target.personId ? updated : p)),
    );
    return updated;
  }

  async deletePerson(userId: string, personId: string): Promise<boolean> {
    const bridge = this.requireBridge();
    await this.assertAuthorizedUser(userId);
    const res = await bridge.deleteEncryptedFaceData(userId, personId);
    if (!res.ok) {
      throw new Error(res.error);
    }
    return res.data.deleted;
  }

  async purgeFaceData(userId: string): Promise<void> {
    const bridge = this.requireBridge();
    await this.assertAuthorizedUser(userId);
    const res = await bridge.clearVisionData(userId);
    if (!res.ok) {
      throw new Error(res.error);
    }
  }

  async saveSceneSnapshot(snapshot: SceneSnapshot): Promise<void> {
    const bridge = this.requireBridge();
    await this.assertAuthorizedUser(snapshot.userId);
    const available = await bridge.isEncryptionAvailable();
    if (!available) return;

    const readRes = await bridge.readEncryptedSceneData(snapshot.userId);
    const existing = readRes.ok && readRes.data ? readRes.data.snapshots : [];
    const max = VISION_CONFIG.scene.maxSnapshots;
    const next = [...existing, serializeSnapshot(snapshot)];
    const trimmed = next.length > max ? next.slice(next.length - max) : next;

    const envelope: EncryptedSceneEnvelope = {
      schemaVersion: VISION_STORAGE_SCHEMA_VERSION,
      userId: snapshot.userId,
      updatedAt: new Date().toISOString(),
      snapshots: trimmed,
    };
    const saveRes = await bridge.saveEncryptedSceneData(snapshot.userId, envelope);
    if (!saveRes.ok) {
      throw new Error(saveRes.error);
    }
  }

  async getPreviousSceneSnapshot(userId: string): Promise<SceneSnapshot | null> {
    const snapshots = await this.getSceneSnapshots(userId);
    return snapshots.length > 0 ? snapshots[snapshots.length - 1]! : null;
  }

  async getSceneSnapshots(userId: string): Promise<SceneSnapshot[]> {
    const bridge = this.requireBridge();
    await this.assertAuthorizedUser(userId);
    const res = await bridge.readEncryptedSceneData(userId);
    if (!res.ok) {
      throw new Error(res.error);
    }
    if (!res.data) return [];
    return res.data.snapshots.map(deserializeSnapshot);
  }

  async purgeSceneSnapshots(userId: string): Promise<void> {
    const bridge = this.requireBridge();
    await this.assertAuthorizedUser(userId);
    const available = await bridge.isEncryptionAvailable();
    if (!available) return;
    const envelope: EncryptedSceneEnvelope = {
      schemaVersion: VISION_STORAGE_SCHEMA_VERSION,
      userId,
      updatedAt: new Date().toISOString(),
      snapshots: [],
    };
    const res = await bridge.saveEncryptedSceneData(userId, envelope);
    if (!res.ok) {
      throw new Error(res.error);
    }
  }
}
