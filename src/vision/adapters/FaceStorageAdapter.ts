import type {
  BiometricConsentRecord,
  EnrollmentAngle,
  FaceEmbeddingRecord,
  GenderHint,
  PersonProfile,
} from "../types/person.types";
import type { SceneSnapshot } from "../types/scene.types";

export interface EnrollPersonInput {
  userId: string;
  name: string;
  relationship: string;
  isOwner: boolean;
  genderHint?: GenderHint;
  consent: BiometricConsentRecord;
  embeddings: Array<{
    vector: Float32Array;
    modelId: string;
    modelVersion: string;
    angle: EnrollmentAngle | "single";
    qualityScore: number;
  }>;
}

export interface UpdatePersonInput {
  userId: string;
  personId: string;
  name?: string;
  relationship?: string;
  genderHint?: GenderHint;
}

export interface SaveEmbeddingInput {
  userId: string;
  personId: string;
  vector: Float32Array;
  modelId: string;
  modelVersion: string;
  angle: EnrollmentAngle | "single";
  qualityScore: number;
  /** Optional existing adaptive embedding ID to replace when gallery is at capacity. */
  replaceEmbeddingId?: string;
}

export interface FaceStorageStatus {
  storageMode:
    | "memory-only-fail-closed"
    | "encrypted-indexeddb"
    | "server-encrypted"
    | "electron-safe-storage"
    | "unavailable";
  persistentEncryptionActive: boolean;
  summary: string;
}

/**
 * Storage contract isolating biometric template persistence from vision hooks and UI.
 * All operations MUST be scoped strictly to the authenticated `userId`.
 */
export interface FaceStorageAdapter {
  getStorageStatus(): FaceStorageStatus;
  enrollPerson(input: EnrollPersonInput): Promise<PersonProfile>;
  getEnrolledPeople(userId: string): Promise<PersonProfile[]>;
  getOwnerProfile(userId: string): Promise<PersonProfile | null>;
  saveEmbedding(input: SaveEmbeddingInput): Promise<FaceEmbeddingRecord>;
  updatePerson(input: UpdatePersonInput): Promise<PersonProfile | null>;
  deletePerson(userId: string, personId: string): Promise<boolean>;
  /** Purges ONLY the given user's biometric templates, caches, and scene snapshots. */
  purgeFaceData(userId: string): Promise<void>;
  saveSceneSnapshot(snapshot: SceneSnapshot): Promise<void>;
  getPreviousSceneSnapshot(userId: string): Promise<SceneSnapshot | null>;
  getSceneSnapshots(userId: string): Promise<SceneSnapshot[]>;
  purgeSceneSnapshots(userId: string): Promise<void>;
}
