/**
 * Shared structural types for the secure Electron Vision integration.
 *
 * Uses structural interfaces so these
 * modules type-check cleanly in both the web workspace and any Electron desktop wrapper
 * running with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
 */

export const VISION_STORAGE_SCHEMA_VERSION = 1 as const;

export const VISION_IPC_CHANNELS = {
  isEncryptionAvailable: "vision:is-encryption-available",
  getStorageStatus: "vision:get-storage-status",
  saveEncryptedFaceData: "vision:save-encrypted-face-data",
  readEncryptedFaceData: "vision:read-encrypted-face-data",
  deleteEncryptedFaceData: "vision:delete-encrypted-face-data",
  saveEncryptedSceneData: "vision:save-encrypted-scene-data",
  readEncryptedSceneData: "vision:read-encrypted-scene-data",
  clearVisionData: "vision:clear-vision-data",
  getModelAssetStatus: "vision:get-model-asset-status",
} as const;

export type VisionPlatformProtection =
  | "macos-keychain"
  | "windows-dpapi"
  | "linux-secret-service"
  | "basic-plaintext-blocked"
  | "unavailable";

export interface VisionEncryptedStorageStatus {
  encryptionAvailable: boolean;
  persistentEncryptionActive: boolean;
  platform: string;
  platformProtection: VisionPlatformProtection;
  schemaVersion: number;
  summary: string;
  storageScopedToUser: true;
}

export interface SerializedEmbeddingRecord {
  id: string;
  personId: string;
  /** Standard JSON-serializable numeric array (re-hydrated to Float32Array in renderer). */
  vector: number[];
  modelId: string;
  modelVersion: string;
  angle: "straight" | "left" | "right" | "lighting" | "single";
  qualityScore: number;
  createdAt: string;
}

export interface SerializedPersonProfile {
  personId: string;
  userId: string;
  name: string;
  relationship: string;
  isOwner: boolean;
  genderHint: "unspecified" | "female" | "male" | "non_binary";
  embeddings: SerializedEmbeddingRecord[];
  embeddingCount: number;
  modelId: string;
  modelVersion: string;
  enrolledAt: string;
  consentAt: string;
  updatedAt: string;
}

export interface SerializedBackgroundSignature {
  cols: number;
  rows: number;
  cells: number[];
  hash: string;
}

export interface SerializedSceneSnapshot {
  sceneId: string;
  userId: string;
  timestamp: string;
  presentRecognizedPersonIds: string[];
  presentRecognizedNames: string[];
  presentUnknownTrackIds: string[];
  backgroundSignature: SerializedBackgroundSignature | null;
  metadata: {
    totalFaces: number;
    ownerPresent: boolean;
    summary: string;
  };
}

export interface EncryptedFaceEnvelope {
  schemaVersion: number;
  userId: string;
  modelId: string;
  modelVersion: string;
  updatedAt: string;
  people: SerializedPersonProfile[];
}

export interface EncryptedSceneEnvelope {
  schemaVersion: number;
  userId: string;
  updatedAt: string;
  snapshots: SerializedSceneSnapshot[];
}

export type VisionIpcErrorCode =
  | "UNAUTHORIZED_SENDER"
  | "INVALID_ARGUMENT"
  | "ENCRYPTION_UNAVAILABLE"
  | "CORRUPTED_DATA"
  | "DECRYPTION_FAILED"
  | "USER_SCOPE_MISMATCH"
  | "IO_ERROR";

export type VisionIpcResult<T> =
  { ok: true; data: T } | { ok: false; code: VisionIpcErrorCode; error: string };

export interface VisionModelAssetCheck {
  id: string;
  relativePath: string;
  required: boolean;
  present: boolean;
  sizeBytes: number;
}

export interface VisionModelAssetStatus {
  offlineReady: boolean;
  detectorWasmReady: boolean;
  detectorModelReady: boolean;
  landmarkerModelReady: boolean;
  embedderWasmReady: boolean;
  embedderModelReady: boolean;
  /** Optional safe base URL (e.g., custom `vision-asset://local/` protocol) when packaged assets are ready. */
  assetBaseUrl: string | null;
  checks: VisionModelAssetCheck[];
  summary: string;
}

/**
 * Narrow, typed preload API exposed to the renderer as `window.visionBridge`.
 * Exposes NO raw `ipcRenderer`, NO generic channel invocation, NO Node/fs APIs,
 * NO arbitrary file paths, and NO encryption keys.
 */
export interface ElectronVisionBridge {
  readonly isElectronVision: true;
  isEncryptionAvailable: () => Promise<boolean>;
  getVisionStorageStatus: () => Promise<VisionEncryptedStorageStatus>;
  saveEncryptedFaceData: (
    userId: string,
    payload: EncryptedFaceEnvelope,
  ) => Promise<VisionIpcResult<{ savedCount: number }>>;
  readEncryptedFaceData: (userId: string) => Promise<VisionIpcResult<EncryptedFaceEnvelope | null>>;
  deleteEncryptedFaceData: (
    userId: string,
    personId: string,
  ) => Promise<VisionIpcResult<{ deleted: boolean }>>;
  saveEncryptedSceneData: (
    userId: string,
    payload: EncryptedSceneEnvelope,
  ) => Promise<VisionIpcResult<{ savedCount: number }>>;
  readEncryptedSceneData: (
    userId: string,
  ) => Promise<VisionIpcResult<EncryptedSceneEnvelope | null>>;
  clearVisionData: (userId: string) => Promise<VisionIpcResult<{ cleared: true }>>;
  getModelAssetStatus?: () => Promise<VisionModelAssetStatus>;
}

export type VisionIpcSenderLike = {
  id?: number;
  getURL?: () => string;
};

export type VisionIpcMainInvokeEventLike = {
  sender?: VisionIpcSenderLike;
  senderFrame?: { url?: string } | null;
};

export type VisionIpcMainLike = {
  handle: (
    channel: string,
    listener: (
      event: VisionIpcMainInvokeEventLike,
      ...args: unknown[]
    ) => Promise<unknown> | unknown,
  ) => void;
  removeHandler?: (channel: string) => void;
};

export type VisionIpcRendererLike = {
  invoke: <T = unknown>(channel: string, ...args: unknown[]) => Promise<T>;
};

export type VisionContextBridgeLike = {
  exposeInMainWorld: (apiKey: string, api: unknown) => void;
};

export type VisionSafeStorageLike = {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Uint8Array;
  decryptString: (encrypted: Uint8Array) => string;
  getSelectedStorageBackend?: () => string;
};

export type VisionAppLike = {
  getPath: (name: "userData") => string;
};

export type VisionHostWindowLike = {
  webContents?: {
    id?: number;
    getURL?: () => string;
  };
};
