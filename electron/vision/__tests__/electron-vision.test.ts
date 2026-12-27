import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVisionPreloadBridge } from "../visionPreload";
import { registerVisionIpc } from "../visionIpc";
import {
  getVisionContentSecurityPolicy,
  installVisionCameraPermissions,
} from "../visionPermissions";
import { verifyVisionModelAssets } from "../visionModelAssets";
import { ElectronFaceStorageAdapter } from "@/vision/adapters/ElectronFaceStorageAdapter";
import { createBiometricConsent } from "@/vision/privacy/biometricConsent";
import type {
  ElectronVisionBridge,
  VisionIpcMainInvokeEventLike,
  VisionSafeStorageLike,
} from "../visionTypes";

function makeMockSafeStorage(opts: {
  available: boolean;
  backend?: string;
  keySeed?: string;
}): VisionSafeStorageLike {
  const key = crypto
    .createHash("sha256")
    .update(opts.keySeed ?? "test-os-keychain-secret")
    .digest();

  return {
    isEncryptionAvailable: () => opts.available,
    getSelectedStorageBackend: () => opts.backend ?? "gnome_libsecret",
    encryptString: (plainText: string) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, encrypted]);
    },
    decryptString: (payload: Uint8Array) => {
      const buf = Buffer.from(payload);
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const encrypted = buf.subarray(28);
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
    },
  };
}

function createMockIpcHarness(opts: {
  userDataDir: string;
  safeStorage: VisionSafeStorageLike;
  platform?: string;
  trustedOrigins?: string[];
  assetsDirectory?: string;
  assetBaseUrl?: string | null;
}) {
  const handlers = new Map<
    string,
    (event: VisionIpcMainInvokeEventLike, ...args: unknown[]) => unknown
  >();
  let exposedKey: string | null = null;
  let exposedApi: unknown = null;

  const ipcMain = {
    handle: (
      channel: string,
      listener: (event: VisionIpcMainInvokeEventLike, ...args: unknown[]) => unknown,
    ) => {
      handlers.set(channel, listener);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  };

  let activeEvent: VisionIpcMainInvokeEventLike = {
    sender: { id: 101, getURL: () => "https://app.buddyx.local/vision" },
    senderFrame: { url: "https://app.buddyx.local/vision" },
  };

  const ipc = registerVisionIpc({
    ipcMain,
    safeStorage: opts.safeStorage,
    app: { getPath: () => opts.userDataDir },
    hostWindow: { webContents: { id: 101, getURL: () => "https://app.buddyx.local/vision" } },
    trustedOrigins: opts.trustedOrigins ?? ["https://app.buddyx.local"],
    platform: opts.platform ?? "darwin",
    ...(opts.assetsDirectory ? { assetsDirectory: opts.assetsDirectory } : {}),
    ...(opts.assetBaseUrl !== undefined ? { assetBaseUrl: opts.assetBaseUrl } : {}),
  });

  const bridge = createVisionPreloadBridge(
    {
      exposeInMainWorld: (key, api) => {
        exposedKey = key;
        exposedApi = api;
      },
    },
    {
      invoke: async <T = unknown>(channel: string, ...args: unknown[]): Promise<T> => {
        const handler = handlers.get(channel);
        if (!handler) throw new Error(`No handler for ${channel}`);
        return (await handler(activeEvent, ...args)) as T;
      },
    },
  );

  return {
    bridge,
    exposedKey,
    exposedApi,
    handlers,
    setSender: (next: VisionIpcMainInvokeEventLike) => {
      activeEvent = next;
    },
    dispose: ipc.dispose,
  };
}

function unitVec(axis: number): Float32Array {
  const v = new Float32Array(128);
  v[axis] = 0.876543;
  v[axis + 1] = 0.481322;
  return v;
}

describe("Electron Vision secure IPC, safeStorage, permissions & offline assets", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "buddyx-vision-electron-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("exposes ONLY approved frozen methods on window.visionBridge (no raw IPC, Node, fs, or secrets)", () => {
    const harness = createMockIpcHarness({
      userDataDir: tmpDir,
      safeStorage: makeMockSafeStorage({ available: true }),
    });

    expect(harness.exposedKey).toBe("visionBridge");
    const keys = Object.keys(harness.exposedApi as Record<string, unknown>).sort();
    expect(keys).toEqual(
      [
        "clearVisionData",
        "deleteEncryptedFaceData",
        "getModelAssetStatus",
        "getVisionStorageStatus",
        "isElectronVision",
        "isEncryptionAvailable",
        "readEncryptedFaceData",
        "readEncryptedSceneData",
        "saveEncryptedFaceData",
        "saveEncryptedSceneData",
      ].sort(),
    );
    expect(Object.isFrozen(harness.exposedApi)).toBe(true);
    expect("ipcRenderer" in (harness.exposedApi as object)).toBe(false);
    expect("invoke" in (harness.exposedApi as object)).toBe(false);
    expect("fs" in (harness.exposedApi as object)).toBe(false);
    harness.dispose();
  });

  it("encrypts embeddings on disk (no plaintext), isolates users, deletes single person, and purges cleanly", async () => {
    let activeUser: string | null = "user-rihan";
    const harness = createMockIpcHarness({
      userDataDir: tmpDir,
      safeStorage: makeMockSafeStorage({ available: true }),
      platform: "darwin",
    });

    const adapter = new ElectronFaceStorageAdapter({
      bridge: harness.bridge,
      resolveAuthenticatedUserId: async () => activeUser,
    });

    const status = await adapter.refreshStorageStatus();
    expect(status.storageMode).toBe("electron-safe-storage");
    expect(status.persistentEncryptionActive).toBe(true);

    // Enroll Rihan and Apu
    await adapter.enrollPerson({
      userId: "user-rihan",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      consent: createBiometricConsent("owner_enrollment", "Rihan"),
      embeddings: [
        {
          vector: unitVec(0),
          modelId: "opencv-sface-2021dec",
          modelVersion: "1.0.0",
          angle: "straight",
          qualityScore: 120,
        },
      ],
    });
    const apu = await adapter.enrollPerson({
      userId: "user-rihan",
      name: "Apu",
      relationship: "Friend",
      isOwner: false,
      consent: createBiometricConsent("person_enrollment", "Apu"),
      embeddings: [
        {
          vector: unitVec(4),
          modelId: "opencv-sface-2021dec",
          modelVersion: "1.0.0",
          angle: "single",
          qualityScore: 110,
        },
      ],
    });

    // Save scene snapshot encrypted too
    await adapter.saveSceneSnapshot({
      sceneId: "Scene 001",
      userId: "user-rihan",
      timestamp: "2026-12-18T10:00:00.000Z",
      presentRecognizedPersonIds: [apu.personId],
      presentRecognizedNames: ["Apu"],
      presentUnknownTrackIds: [],
      backgroundSignature: { cols: 4, rows: 3, cells: new Array(12).fill(0.5), hash: "abcd1234" },
      metadata: { totalFaces: 1, ownerPresent: false, summary: "Baseline scene: Apu." },
    });

    // Verify raw disk bytes NEVER contain plaintext names or float values!
    const storeRoot = path.join(tmpDir, "vision-store");
    const userDirs = fs.readdirSync(storeRoot);
    expect(userDirs).toHaveLength(1);
    // Directory name is hashed, never raw userId
    expect(userDirs[0]).not.toContain("rihan");

    const facesDisk = fs.readFileSync(path.join(storeRoot, userDirs[0]!, "faces.enc"));
    const facesDiskText = facesDisk.toString("utf8");
    expect(facesDiskText).not.toContain("Rihan");
    expect(facesDiskText).not.toContain("Apu");
    expect(facesDiskText).not.toContain("0.876543");

    const scenesDiskText = fs
      .readFileSync(path.join(storeRoot, userDirs[0]!, "scenes.enc"))
      .toString("utf8");
    expect(scenesDiskText).not.toContain("Apu");

    // Round-trip decryption returns L2-normalized Float32Array vectors
    const people = await adapter.getEnrolledPeople("user-rihan");
    expect(people).toHaveLength(2);
    expect(people[0]!.embeddings[0]!.vector).toBeInstanceOf(Float32Array);
    expect(await adapter.getOwnerProfile("user-rihan")).toMatchObject({ name: "Rihan" });
    expect((await adapter.getPreviousSceneSnapshot("user-rihan"))?.sceneId).toBe("Scene 001");

    // Delete single person
    expect(await adapter.deletePerson("user-rihan", apu.personId)).toBe(true);
    expect(await adapter.getEnrolledPeople("user-rihan")).toHaveLength(1);

    // Enroll a second user and verify strict isolation
    activeUser = "user-other";
    await adapter.enrollPerson({
      userId: "user-other",
      name: "SecondUser",
      relationship: "Owner",
      isOwner: true,
      consent: createBiometricConsent("owner_enrollment", "SecondUser"),
      embeddings: [
        {
          vector: unitVec(10),
          modelId: "opencv-sface-2021dec",
          modelVersion: "1.0.0",
          angle: "straight",
          qualityScore: 100,
        },
      ],
    });
    expect(await adapter.getEnrolledPeople("user-other")).toHaveLength(1);
    await expect(adapter.getEnrolledPeople("user-rihan")).rejects.toThrow(/Unauthorized/i);

    // Purge user-other leaves user-rihan intact
    await adapter.purgeFaceData("user-other");
    expect(await adapter.getEnrolledPeople("user-other")).toHaveLength(0);
    activeUser = "user-rihan";
    expect(await adapter.getEnrolledPeople("user-rihan")).toHaveLength(1);
    harness.dispose();
  });

  it("rejects untrusted senders, path traversal IDs, and cross-user payloads", async () => {
    const harness = createMockIpcHarness({
      userDataDir: tmpDir,
      safeStorage: makeMockSafeStorage({ available: true }),
    });

    // Untrusted origin
    harness.setSender({
      sender: { id: 101, getURL: () => "https://evil.example.com" },
      senderFrame: { url: "https://evil.example.com" },
    });
    expect(await harness.bridge.isEncryptionAvailable()).toBe(false);
    const evilRead = await harness.bridge.readEncryptedFaceData("user-1");
    expect(evilRead.ok).toBe(false);
    if (!evilRead.ok) expect(evilRead.code).toBe("UNAUTHORIZED_SENDER");

    // Wrong webContents ID
    harness.setSender({
      sender: { id: 999, getURL: () => "https://app.buddyx.local/vision" },
      senderFrame: { url: "https://app.buddyx.local/vision" },
    });
    const wrongTab = await harness.bridge.clearVisionData("user-1");
    expect(wrongTab.ok).toBe(false);
    if (!wrongTab.ok) expect(wrongTab.code).toBe("UNAUTHORIZED_SENDER");

    // Trusted sender but path traversal attempt
    harness.setSender({
      sender: { id: 101, getURL: () => "https://app.buddyx.local/vision" },
      senderFrame: { url: "https://app.buddyx.local/vision" },
    });
    const traversal = await harness.bridge.readEncryptedFaceData("../../etc/passwd");
    expect(traversal.ok).toBe(false);
    if (!traversal.ok) expect(traversal.code).toBe("INVALID_ARGUMENT");
    harness.dispose();
  });

  it("handles corrupted/tampered encrypted files safely without crashing or leaking plaintext", async () => {
    const harness = createMockIpcHarness({
      userDataDir: tmpDir,
      safeStorage: makeMockSafeStorage({ available: true }),
    });
    const hash = crypto
      .createHash("sha256")
      .update("vision-user:user-corrupt")
      .digest("hex")
      .slice(0, 32);
    const dir = path.join(tmpDir, "vision-store", hash);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "faces.enc"), Buffer.from("not-valid-ciphertext-data"));

    const res = await harness.bridge.readEncryptedFaceData("user-corrupt");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("DECRYPTION_FAILED");
    harness.dispose();
  });

  it("refuses plaintext persistence when safeStorage is unavailable or Linux basic_text is active", async () => {
    const unavailableHarness = createMockIpcHarness({
      userDataDir: tmpDir,
      safeStorage: makeMockSafeStorage({ available: false }),
      platform: "linux",
    });
    const status1 = await unavailableHarness.bridge.getVisionStorageStatus();
    expect(status1.encryptionAvailable).toBe(false);
    expect(status1.platformProtection).toBe("unavailable");
    unavailableHarness.dispose();

    const basicTextHarness = createMockIpcHarness({
      userDataDir: tmpDir,
      safeStorage: makeMockSafeStorage({ available: true, backend: "basic_text" }),
      platform: "linux",
    });
    const adapter = new ElectronFaceStorageAdapter({
      bridge: basicTextHarness.bridge,
      resolveAuthenticatedUserId: async () => "user-linux",
    });
    const status2 = await adapter.refreshStorageStatus();
    expect(status2.persistentEncryptionActive).toBe(false);
    await expect(
      adapter.enrollPerson({
        userId: "user-linux",
        name: "Rihan",
        relationship: "Owner",
        isOwner: true,
        consent: createBiometricConsent("owner_enrollment", "Rihan"),
        embeddings: [
          {
            vector: unitVec(0),
            modelId: "opencv-sface-2021dec",
            modelVersion: "1.0.0",
            angle: "straight",
            qualityScore: 100,
          },
        ],
      }),
    ).rejects.toThrow(/basic_text|encryption/i);
    basicTextHarness.dispose();
  });

  it("grants video-only camera permission strictly for trusted origins and blocks audio/external sites", () => {
    let reqHandler:
      | ((
          wc: unknown,
          perm: string,
          cb: (granted: boolean) => void,
          details?: { mediaTypes?: readonly string[]; requestingUrl?: string },
        ) => void)
      | null = null;
    let checkHandler:
      | ((
          wc: unknown,
          perm: string,
          origin: string,
          details?: { mediaTypes?: readonly string[]; requestingUrl?: string },
        ) => boolean)
      | null = null;

    const perms = installVisionCameraPermissions({
      session: {
        setPermissionRequestHandler: (h) => {
          reqHandler = h;
        },
        setPermissionCheckHandler: (h) => {
          checkHandler = h;
        },
      },
      trustedOrigins: ["https://app.buddyx.local"],
      fallbackPermissionRequestHandler: (_wc, perm, cb) => cb(perm === "notifications"),
      fallbackPermissionCheckHandler: (_wc, perm) => perm === "notifications",
    });

    const ask = (perm: string, url: string, mediaTypes?: string[]) => {
      let granted = false;
      reqHandler?.({}, perm, (v) => (granted = v), {
        requestingUrl: url,
        ...(mediaTypes ? { mediaTypes } : {}),
      });
      return granted;
    };

    expect(ask("media", "https://app.buddyx.local/vision", ["video"])).toBe(true);
    expect(ask("media", "https://app.buddyx.local/vision", ["video", "audio"])).toBe(false);
    expect(ask("media", "https://app.buddyx.local/vision", ["audio"])).toBe(false);
    expect(ask("media", "https://evil.example.com", ["video"])).toBe(false);
    // Unrelated permission preserved via fallback handler
    expect(ask("notifications", "https://app.buddyx.local/chat")).toBe(true);

    expect(checkHandler?.({}, "media", "https://app.buddyx.local", { mediaTypes: ["video"] })).toBe(
      true,
    );
    expect(checkHandler?.({}, "media", "https://evil.example.com", { mediaTypes: ["video"] })).toBe(
      false,
    );

    const csp = getVisionContentSecurityPolicy({
      supabaseOrigin: "https://xyz.supabase.co",
      assetScheme: "vision-asset",
      allowExternalModelFallback: false,
    });
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain("vision-asset:");
    expect(csp).not.toContain("huggingface.co");
    expect(csp).not.toContain("'unsafe-inline'");
    perms.dispose();
  });

  it("verifies packaged offline model assets cleanly and fails gracefully when missing", () => {
    const emptyStatus = verifyVisionModelAssets(tmpDir, { assetBaseUrl: "vision-asset://local/" });
    expect(emptyStatus.offlineReady).toBe(false);
    expect(emptyStatus.assetBaseUrl).toBeNull();

    // Populate dummy files meeting minimum sizes
    const write = (rel: string, size: number) => {
      const full = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, Buffer.alloc(size, 1));
    };
    write("wasm/vision_wasm_internal.js", 12_000);
    write("wasm/vision_wasm_internal.wasm", 1_100_000);
    write("models/blaze_face_short_range.tflite", 120_000);
    write("onnx/ort-wasm-simd-threaded.mjs", 6_000);
    write("onnx/ort-wasm-simd-threaded.wasm", 1_100_000);
    write("models/face_recognition_sface_2021dec.onnx", 1_100_000);

    const readyStatus = verifyVisionModelAssets(tmpDir, {
      assetBaseUrl: "vision-asset://local/",
    });
    expect(readyStatus.offlineReady).toBe(true);
    expect(readyStatus.assetBaseUrl).toBe("vision-asset://local/");
    expect(readyStatus.landmarkerModelReady).toBe(false); // optional
  });
});

// Keep type import verified
export type _CheckBridge = ElectronVisionBridge;
