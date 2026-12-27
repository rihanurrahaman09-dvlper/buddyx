import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyVisionModelAssets } from "./visionModelAssets";
import { isTrustedVisionOrigin } from "./visionPermissions";
import {
  VISION_IPC_CHANNELS,
  VISION_STORAGE_SCHEMA_VERSION,
  type EncryptedFaceEnvelope,
  type EncryptedSceneEnvelope,
  type SerializedEmbeddingRecord,
  type SerializedPersonProfile,
  type SerializedSceneSnapshot,
  type VisionAppLike,
  type VisionEncryptedStorageStatus,
  type VisionHostWindowLike,
  type VisionIpcMainInvokeEventLike,
  type VisionIpcMainLike,
  type VisionIpcResult,
  type VisionModelAssetStatus,
  type VisionPlatformProtection,
  type VisionSafeStorageLike,
} from "./visionTypes";

const MAX_USER_ID_LEN = 128;
const MAX_PERSON_ID_LEN = 128;
const MAX_PEOPLE_PER_USER = 100;
const MAX_EMBEDDINGS_PER_PERSON = 12;
const MAX_VECTOR_DIM = 1024;
const MAX_SNAPSHOTS_PER_USER = 40;
const MAX_SERIALIZED_BYTES = 2 * 1024 * 1024; // 2 MiB hard ceiling per user record.

const SAFE_ID_REGEX = /^[a-zA-Z0-9._:-]+$/;

function hashUserIdForDirectory(userId: string): string {
  // Never place raw user emails or untrusted characters in filesystem paths.
  return crypto.createHash("sha256").update(`vision-user:${userId}`).digest("hex").slice(0, 32);
}

function detectPlatformProtection(
  safeStorage: VisionSafeStorageLike,
  platform: string,
): { available: boolean; protection: VisionPlatformProtection; summary: string } {
  let rawAvailable = false;
  try {
    rawAvailable = Boolean(safeStorage.isEncryptionAvailable());
  } catch {
    rawAvailable = false;
  }

  if (!rawAvailable) {
    return {
      available: false,
      protection: "unavailable",
      summary:
        "OS keychain encryption is unavailable on this device. Biometric persistence is disabled (never downgraded to plaintext). Non-persistent detection may still run with explicit consent.",
    };
  }

  if (platform === "darwin") {
    return {
      available: true,
      protection: "macos-keychain",
      summary: "Encrypted local storage active using Electron safeStorage (macOS Keychain).",
    };
  }

  if (platform === "win32") {
    return {
      available: true,
      protection: "windows-dpapi",
      summary:
        "Encrypted local storage active using Electron safeStorage (Windows DPAPI, tied to OS user account).",
    };
  }

  if (platform === "linux") {
    const backend = safeStorage.getSelectedStorageBackend?.() ?? "unknown";
    // Linux 'basic_text' uses a hardcoded default password and is NOT strong OS encryption.
    if (backend === "basic_text") {
      return {
        available: false,
        protection: "basic-plaintext-blocked",
        summary:
          "Linux safeStorage selected 'basic_text' (weak hardcoded key). Biometric persistence is blocked rather than downgraded. Configure GNOME Keyring / KWallet (libsecret) to enable encrypted storage.",
      };
    }
    return {
      available: true,
      protection: "linux-secret-service",
      summary: `Encrypted local storage active using Electron safeStorage (Linux backend: ${backend}).`,
    };
  }

  return {
    available: false,
    protection: "unavailable",
    summary: `Unsupported platform (${platform}) for verified safeStorage encryption. Biometric persistence is disabled.`,
  };
}

function validateId(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  if (trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\")) return null;
  if (!SAFE_ID_REGEX.test(trimmed)) return null;
  return trimmed;
}

function validateEmbedding(raw: unknown): SerializedEmbeddingRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  const id = validateId(e["id"], 128);
  const personId = validateId(e["personId"], 128);
  if (!id || !personId) return null;
  if (
    !Array.isArray(e["vector"]) ||
    e["vector"].length === 0 ||
    e["vector"].length > MAX_VECTOR_DIM
  ) {
    return null;
  }
  const vector: number[] = [];
  for (const val of e["vector"]) {
    if (typeof val !== "number" || !Number.isFinite(val)) return null;
    vector.push(val);
  }
  const modelId =
    typeof e["modelId"] === "string" && e["modelId"].trim()
      ? e["modelId"].trim().slice(0, 64)
      : null;
  const modelVersion =
    typeof e["modelVersion"] === "string" && e["modelVersion"].trim()
      ? e["modelVersion"].trim().slice(0, 32)
      : null;
  const angleRaw = e["angle"];
  const angle =
    angleRaw === "straight" ||
    angleRaw === "left" ||
    angleRaw === "right" ||
    angleRaw === "lighting" ||
    angleRaw === "single"
      ? angleRaw
      : "single";
  const qualityScore =
    typeof e["qualityScore"] === "number" && Number.isFinite(e["qualityScore"])
      ? e["qualityScore"]
      : 0;
  const createdAt =
    typeof e["createdAt"] === "string" ? e["createdAt"].slice(0, 64) : new Date().toISOString();
  if (!modelId || !modelVersion) return null;
  return { id, personId, vector, modelId, modelVersion, angle, qualityScore, createdAt };
}

function validatePersonProfile(
  raw: unknown,
  expectedUserId: string,
): SerializedPersonProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const personId = validateId(p["personId"], MAX_PERSON_ID_LEN);
  const userId = validateId(p["userId"], MAX_USER_ID_LEN);
  if (!personId || userId !== expectedUserId) return null;
  if (typeof p["name"] !== "string" || !p["name"].trim() || p["name"].length > 80) return null;
  if (typeof p["relationship"] !== "string" || p["relationship"].length > 80) return null;
  if (typeof p["isOwner"] !== "boolean") return null;
  const genderHintRaw = p["genderHint"];
  const genderHint =
    genderHintRaw === "female" ||
    genderHintRaw === "male" ||
    genderHintRaw === "non_binary" ||
    genderHintRaw === "unspecified"
      ? genderHintRaw
      : "unspecified";
  if (
    !Array.isArray(p["embeddings"]) ||
    p["embeddings"].length === 0 ||
    p["embeddings"].length > MAX_EMBEDDINGS_PER_PERSON
  ) {
    return null;
  }
  const embeddings: SerializedEmbeddingRecord[] = [];
  for (const rawEmb of p["embeddings"]) {
    const emb = validateEmbedding(rawEmb);
    if (!emb || emb.personId !== personId) return null;
    embeddings.push(emb);
  }
  const modelId =
    typeof p["modelId"] === "string" && p["modelId"].trim()
      ? p["modelId"].trim().slice(0, 64)
      : null;
  const modelVersion =
    typeof p["modelVersion"] === "string" && p["modelVersion"].trim()
      ? p["modelVersion"].trim().slice(0, 32)
      : null;
  if (!modelId || !modelVersion) return null;
  return {
    personId,
    userId: expectedUserId,
    name: p["name"].trim(),
    relationship: p["relationship"].trim(),
    isOwner: p["isOwner"],
    genderHint,
    embeddings,
    embeddingCount: embeddings.length,
    modelId,
    modelVersion,
    enrolledAt:
      typeof p["enrolledAt"] === "string" ? p["enrolledAt"].slice(0, 64) : new Date().toISOString(),
    consentAt:
      typeof p["consentAt"] === "string" ? p["consentAt"].slice(0, 64) : new Date().toISOString(),
    updatedAt:
      typeof p["updatedAt"] === "string" ? p["updatedAt"].slice(0, 64) : new Date().toISOString(),
  };
}

function validateFaceEnvelope(raw: unknown, expectedUserId: string): EncryptedFaceEnvelope | null {
  if (!raw || typeof raw !== "object") return null;
  const env = raw as Record<string, unknown>;
  if (env["userId"] !== expectedUserId) return null;
  if (!Array.isArray(env["people"]) || env["people"].length > MAX_PEOPLE_PER_USER) return null;
  const people: SerializedPersonProfile[] = [];
  for (const item of env["people"]) {
    const person = validatePersonProfile(item, expectedUserId);
    if (!person) return null;
    people.push(person);
  }
  const modelId = typeof env["modelId"] === "string" ? env["modelId"].trim().slice(0, 64) : "";
  const modelVersion =
    typeof env["modelVersion"] === "string" ? env["modelVersion"].trim().slice(0, 32) : "";
  return {
    schemaVersion: VISION_STORAGE_SCHEMA_VERSION,
    userId: expectedUserId,
    modelId,
    modelVersion,
    updatedAt:
      typeof env["updatedAt"] === "string"
        ? env["updatedAt"].slice(0, 64)
        : new Date().toISOString(),
    people,
  };
}

function validateSceneSnapshot(
  raw: unknown,
  expectedUserId: string,
): SerializedSceneSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  if (s["userId"] !== expectedUserId) return null;
  if (typeof s["sceneId"] !== "string" || s["sceneId"].length > 64) return null;
  if (typeof s["timestamp"] !== "string" || s["timestamp"].length > 64) return null;
  if (
    !Array.isArray(s["presentRecognizedPersonIds"]) ||
    !Array.isArray(s["presentRecognizedNames"]) ||
    !Array.isArray(s["presentUnknownTrackIds"])
  ) {
    return null;
  }
  let bg: SerializedSceneSnapshot["backgroundSignature"] = null;
  if (s["backgroundSignature"] && typeof s["backgroundSignature"] === "object") {
    const rawBg = s["backgroundSignature"] as Record<string, unknown>;
    if (
      typeof rawBg["cols"] === "number" &&
      typeof rawBg["rows"] === "number" &&
      Array.isArray(rawBg["cells"]) &&
      rawBg["cells"].length <= 256 &&
      rawBg["cells"].every((c) => typeof c === "number" && Number.isFinite(c)) &&
      typeof rawBg["hash"] === "string"
    ) {
      bg = {
        cols: rawBg["cols"],
        rows: rawBg["rows"],
        cells: rawBg["cells"] as number[],
        hash: rawBg["hash"].slice(0, 32),
      };
    }
  }
  const meta = (s["metadata"] && typeof s["metadata"] === "object" ? s["metadata"] : {}) as Record<
    string,
    unknown
  >;
  return {
    sceneId: s["sceneId"],
    userId: expectedUserId,
    timestamp: s["timestamp"],
    presentRecognizedPersonIds: s["presentRecognizedPersonIds"]
      .filter((x): x is string => typeof x === "string")
      .slice(0, 32),
    presentRecognizedNames: s["presentRecognizedNames"]
      .filter((x): x is string => typeof x === "string")
      .slice(0, 32),
    presentUnknownTrackIds: s["presentUnknownTrackIds"]
      .filter((x): x is string => typeof x === "string")
      .slice(0, 32),
    backgroundSignature: bg,
    metadata: {
      totalFaces: typeof meta["totalFaces"] === "number" ? meta["totalFaces"] : 0,
      ownerPresent: Boolean(meta["ownerPresent"]),
      summary: typeof meta["summary"] === "string" ? meta["summary"].slice(0, 300) : "",
    },
  };
}

function validateSceneEnvelope(
  raw: unknown,
  expectedUserId: string,
): EncryptedSceneEnvelope | null {
  if (!raw || typeof raw !== "object") return null;
  const env = raw as Record<string, unknown>;
  if (env["userId"] !== expectedUserId) return null;
  if (!Array.isArray(env["snapshots"]) || env["snapshots"].length > MAX_SNAPSHOTS_PER_USER)
    return null;
  const snapshots: SerializedSceneSnapshot[] = [];
  for (const item of env["snapshots"]) {
    const snap = validateSceneSnapshot(item, expectedUserId);
    if (!snap) return null;
    snapshots.push(snap);
  }
  return {
    schemaVersion: VISION_STORAGE_SCHEMA_VERSION,
    userId: expectedUserId,
    updatedAt:
      typeof env["updatedAt"] === "string"
        ? env["updatedAt"].slice(0, 64)
        : new Date().toISOString(),
    snapshots,
  };
}

export interface RegisterVisionIpcParams {
  ipcMain: VisionIpcMainLike;
  safeStorage: VisionSafeStorageLike;
  app: VisionAppLike;
  hostWindow: VisionHostWindowLike;
  trustedOrigins: readonly string[];
  platform?: string;
  assetsDirectory?: string;
  assetBaseUrl?: string | null;
}

/**
 * Registers isolated, sender-validated, `safeStorage`-encrypted Vision IPC handlers
 * in the Electron Main Process.
 *
 * SECURITY GUARANTEES:
 * - Restricts every call to `hostWindow.webContents` and `trustedOrigins`.
 * - Rejects arbitrary file paths, invalid IDs, and oversized payloads.
 * - Never writes plaintext biometric embeddings or falls back to fake encryption keys.
 * - Never archives raw photos or videos.
 * - Scopes encrypted storage directories strictly per hashed `userId`.
 */
export function registerVisionIpc(params: RegisterVisionIpcParams): { dispose: () => void } {
  const { ipcMain, safeStorage, app, hostWindow, trustedOrigins } = params;
  const platform = params.platform ?? process.platform;
  const storeRoot = path.resolve(path.join(app.getPath("userData"), "vision-store"));

  const getStatus = (): VisionEncryptedStorageStatus => {
    const info = detectPlatformProtection(safeStorage, platform);
    return {
      encryptionAvailable: info.available,
      persistentEncryptionActive: info.available,
      platform,
      platformProtection: info.protection,
      schemaVersion: VISION_STORAGE_SCHEMA_VERSION,
      summary: info.summary,
      storageScopedToUser: true,
    };
  };

  const assertAuthorizedSender = (event: VisionIpcMainInvokeEventLike): boolean => {
    const expectedId = hostWindow.webContents?.id;
    const senderId = event.sender?.id;
    if (expectedId !== undefined && senderId !== expectedId) {
      return false;
    }
    const senderUrl = event.senderFrame?.url ?? event.sender?.getURL?.();
    if (!isTrustedVisionOrigin(senderUrl, trustedOrigins)) {
      return false;
    }
    return true;
  };

  const getUserFilePath = (userId: string, filename: "faces.enc" | "scenes.enc"): string => {
    const dir = path.resolve(storeRoot, hashUserIdForDirectory(userId));
    if (!dir.startsWith(storeRoot + path.sep)) {
      throw new Error("Resolved vision storage path escaped store root.");
    }
    return path.join(dir, filename);
  };

  const writeEncryptedJson = (filePath: string, payload: unknown): VisionIpcResult<null> => {
    const status = getStatus();
    if (!status.encryptionAvailable) {
      return {
        ok: false,
        code: "ENCRYPTION_UNAVAILABLE",
        error: status.summary,
      };
    }
    const serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, "utf8") > MAX_SERIALIZED_BYTES) {
      return {
        ok: false,
        code: "INVALID_ARGUMENT",
        error: "Encrypted payload exceeds maximum allowed size.",
      };
    }

    try {
      const encrypted = Buffer.from(safeStorage.encryptString(serialized));
      const dir = path.dirname(filePath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmpPath = `${filePath}.tmp`;
      fs.writeFileSync(tmpPath, encrypted, { mode: 0o600 });
      fs.renameSync(tmpPath, filePath);
      return { ok: true, data: null };
    } catch (err) {
      return {
        ok: false,
        code: "IO_ERROR",
        error: err instanceof Error ? err.message : "Failed to write encrypted vision record.",
      };
    }
  };

  const readEncryptedJson = (filePath: string): VisionIpcResult<unknown | null> => {
    if (!fs.existsSync(filePath)) {
      return { ok: true, data: null };
    }
    const status = getStatus();
    if (!status.encryptionAvailable) {
      return {
        ok: false,
        code: "ENCRYPTION_UNAVAILABLE",
        error: status.summary,
      };
    }
    try {
      const rawBytes = fs.readFileSync(filePath);
      if (rawBytes.length === 0) {
        return { ok: false, code: "CORRUPTED_DATA", error: "Encrypted vision file is empty." };
      }
      const decrypted = safeStorage.decryptString(rawBytes);
      try {
        return { ok: true, data: JSON.parse(decrypted) as unknown };
      } catch {
        return {
          ok: false,
          code: "CORRUPTED_DATA",
          error: "Decrypted vision record is malformed JSON.",
        };
      }
    } catch {
      return {
        ok: false,
        code: "DECRYPTION_FAILED",
        error: "Stored vision record could not be decrypted on this device.",
      };
    }
  };

  ipcMain.handle(VISION_IPC_CHANNELS.isEncryptionAvailable, (event) => {
    if (!assertAuthorizedSender(event)) return false;
    return getStatus().encryptionAvailable;
  });

  ipcMain.handle(VISION_IPC_CHANNELS.getStorageStatus, (event) => {
    if (!assertAuthorizedSender(event)) {
      return {
        encryptionAvailable: false,
        persistentEncryptionActive: false,
        platform,
        platformProtection: "unavailable" as const,
        schemaVersion: VISION_STORAGE_SCHEMA_VERSION,
        summary: "Unauthorized IPC sender rejected.",
        storageScopedToUser: true as const,
      };
    }
    return getStatus();
  });

  ipcMain.handle(
    VISION_IPC_CHANNELS.saveEncryptedFaceData,
    (event, userIdRaw, payloadRaw): VisionIpcResult<{ savedCount: number }> => {
      if (!assertAuthorizedSender(event)) {
        return { ok: false, code: "UNAUTHORIZED_SENDER", error: "Unauthorized IPC sender." };
      }
      const userId = validateId(userIdRaw, MAX_USER_ID_LEN);
      if (!userId) {
        return { ok: false, code: "INVALID_ARGUMENT", error: "Invalid user identifier." };
      }
      const envelope = validateFaceEnvelope(payloadRaw, userId);
      if (!envelope) {
        return {
          ok: false,
          code: "INVALID_ARGUMENT",
          error: "Invalid or cross-user face enrollment payload.",
        };
      }
      const writeRes = writeEncryptedJson(getUserFilePath(userId, "faces.enc"), envelope);
      if (!writeRes.ok) return writeRes;
      return { ok: true, data: { savedCount: envelope.people.length } };
    },
  );

  ipcMain.handle(
    VISION_IPC_CHANNELS.readEncryptedFaceData,
    (event, userIdRaw): VisionIpcResult<EncryptedFaceEnvelope | null> => {
      if (!assertAuthorizedSender(event)) {
        return { ok: false, code: "UNAUTHORIZED_SENDER", error: "Unauthorized IPC sender." };
      }
      const userId = validateId(userIdRaw, MAX_USER_ID_LEN);
      if (!userId) {
        return { ok: false, code: "INVALID_ARGUMENT", error: "Invalid user identifier." };
      }
      const readRes = readEncryptedJson(getUserFilePath(userId, "faces.enc"));
      if (!readRes.ok) return readRes;
      if (readRes.data === null) return { ok: true, data: null };
      const validated = validateFaceEnvelope(readRes.data, userId);
      if (!validated) {
        return {
          ok: false,
          code: "CORRUPTED_DATA",
          error: "Stored face envelope failed schema or ownership validation.",
        };
      }
      return { ok: true, data: validated };
    },
  );

  ipcMain.handle(
    VISION_IPC_CHANNELS.deleteEncryptedFaceData,
    (event, userIdRaw, personIdRaw): VisionIpcResult<{ deleted: boolean }> => {
      if (!assertAuthorizedSender(event)) {
        return { ok: false, code: "UNAUTHORIZED_SENDER", error: "Unauthorized IPC sender." };
      }
      const userId = validateId(userIdRaw, MAX_USER_ID_LEN);
      const personId = validateId(personIdRaw, MAX_PERSON_ID_LEN);
      if (!userId || !personId) {
        return { ok: false, code: "INVALID_ARGUMENT", error: "Invalid user or person identifier." };
      }
      const filePath = getUserFilePath(userId, "faces.enc");
      const readRes = readEncryptedJson(filePath);
      if (!readRes.ok) return readRes;
      if (readRes.data === null) return { ok: true, data: { deleted: false } };
      const validated = validateFaceEnvelope(readRes.data, userId);
      if (!validated) {
        return {
          ok: false,
          code: "CORRUPTED_DATA",
          error: "Stored face envelope failed validation.",
        };
      }
      const remaining = validated.people.filter((p) => p.personId !== personId);
      const deleted = remaining.length < validated.people.length;
      if (!deleted) return { ok: true, data: { deleted: false } };

      const writeRes = writeEncryptedJson(filePath, {
        ...validated,
        updatedAt: new Date().toISOString(),
        people: remaining,
      });
      if (!writeRes.ok) return writeRes;
      return { ok: true, data: { deleted: true } };
    },
  );

  ipcMain.handle(
    VISION_IPC_CHANNELS.saveEncryptedSceneData,
    (event, userIdRaw, payloadRaw): VisionIpcResult<{ savedCount: number }> => {
      if (!assertAuthorizedSender(event)) {
        return { ok: false, code: "UNAUTHORIZED_SENDER", error: "Unauthorized IPC sender." };
      }
      const userId = validateId(userIdRaw, MAX_USER_ID_LEN);
      if (!userId) {
        return { ok: false, code: "INVALID_ARGUMENT", error: "Invalid user identifier." };
      }
      const envelope = validateSceneEnvelope(payloadRaw, userId);
      if (!envelope) {
        return {
          ok: false,
          code: "INVALID_ARGUMENT",
          error: "Invalid or cross-user scene snapshot payload.",
        };
      }
      const writeRes = writeEncryptedJson(getUserFilePath(userId, "scenes.enc"), envelope);
      if (!writeRes.ok) return writeRes;
      return { ok: true, data: { savedCount: envelope.snapshots.length } };
    },
  );

  ipcMain.handle(
    VISION_IPC_CHANNELS.readEncryptedSceneData,
    (event, userIdRaw): VisionIpcResult<EncryptedSceneEnvelope | null> => {
      if (!assertAuthorizedSender(event)) {
        return { ok: false, code: "UNAUTHORIZED_SENDER", error: "Unauthorized IPC sender." };
      }
      const userId = validateId(userIdRaw, MAX_USER_ID_LEN);
      if (!userId) {
        return { ok: false, code: "INVALID_ARGUMENT", error: "Invalid user identifier." };
      }
      const readRes = readEncryptedJson(getUserFilePath(userId, "scenes.enc"));
      if (!readRes.ok) return readRes;
      if (readRes.data === null) return { ok: true, data: null };
      const validated = validateSceneEnvelope(readRes.data, userId);
      if (!validated) {
        return {
          ok: false,
          code: "CORRUPTED_DATA",
          error: "Stored scene envelope failed schema or ownership validation.",
        };
      }
      return { ok: true, data: validated };
    },
  );

  ipcMain.handle(
    VISION_IPC_CHANNELS.clearVisionData,
    (event, userIdRaw): VisionIpcResult<{ cleared: true }> => {
      if (!assertAuthorizedSender(event)) {
        return { ok: false, code: "UNAUTHORIZED_SENDER", error: "Unauthorized IPC sender." };
      }
      const userId = validateId(userIdRaw, MAX_USER_ID_LEN);
      if (!userId) {
        return { ok: false, code: "INVALID_ARGUMENT", error: "Invalid user identifier." };
      }
      try {
        const userDir = path.resolve(storeRoot, hashUserIdForDirectory(userId));
        if (!userDir.startsWith(storeRoot + path.sep)) {
          return { ok: false, code: "INVALID_ARGUMENT", error: "Invalid storage directory." };
        }
        if (fs.existsSync(userDir)) {
          fs.rmSync(userDir, { recursive: true, force: true });
        }
        return { ok: true, data: { cleared: true } };
      } catch (err) {
        return {
          ok: false,
          code: "IO_ERROR",
          error: err instanceof Error ? err.message : "Failed to purge user vision data.",
        };
      }
    },
  );

  ipcMain.handle(VISION_IPC_CHANNELS.getModelAssetStatus, (event): VisionModelAssetStatus => {
    if (!assertAuthorizedSender(event)) {
      return {
        offlineReady: false,
        detectorWasmReady: false,
        detectorModelReady: false,
        landmarkerModelReady: false,
        embedderWasmReady: false,
        embedderModelReady: false,
        assetBaseUrl: null,
        checks: [],
        summary: "Unauthorized IPC sender rejected.",
      };
    }
    if (!params.assetsDirectory) {
      return {
        offlineReady: false,
        detectorWasmReady: false,
        detectorModelReady: false,
        landmarkerModelReady: false,
        embedderWasmReady: false,
        embedderModelReady: false,
        assetBaseUrl: null,
        checks: [],
        summary: "No packaged offline vision asset directory configured.",
      };
    }
    return verifyVisionModelAssets(params.assetsDirectory, {
      assetBaseUrl: params.assetBaseUrl ?? null,
    });
  });

  return {
    dispose: () => {
      for (const channel of Object.values(VISION_IPC_CHANNELS)) {
        try {
          ipcMain.removeHandler?.(channel);
        } catch {
          // ignore cleanup errors
        }
      }
    },
  };
}
