# Electron Desktop Integration for the AI Vision System (`electron/vision/`)

Secure, modular Electron desktop integration that reuses the **existing website Vision Engine** under `src/vision/` without duplicating detection, tracking, embedding, matching, liveness, scene memory, or PrivacyGate logic.

## Important Repository Architecture Note

This repository does **not** bundle an Electron binary, `electron-builder` installer config, `main.ts`, or `preload.ts`. All modules under `electron/vision/` use **structural TypeScript interfaces** so they type-check cleanly inside this workspace and drop directly into the external Electron desktop wrapper hosting the shared React renderer.

## Three-Layer Architecture

### A. Renderer (Shared React App — `src/vision/`)

Reused 100% unchanged in behavior:

- `VisionDashboard`, `CameraView`, `FaceOverlay`, `FaceBoundingBox`, `FaceLabel`, `UnknownPersonPrompt`, `OwnerEnrollment`, `PersonEnrollment`, `SceneMemoryPanel`, `RecognitionStatus`, `PrivacyStatus`, `CameraUnavailable`.
- `FaceDetectionService` (`@mediapipe/tasks-vision`), `FaceEmbeddingService` (`onnxruntime-web` + OpenCV SFace), `FaceTrackingService`, `matchFaceEmbedding`, `LivenessService`, `SceneMemoryService`, `GreetingService`, `useOwnerVerification`, `evaluatePrivacyPolicy`, and `<PrivacyGate>`.
- Auto-selects `ElectronFaceStorageAdapter` via `selectDefaultStorageAdapter()` whenever `window.visionBridge` is exposed by the preload script; otherwise uses `WebFaceStorageAdapter`.
- Never accesses Node.js, `fs`, or raw `ipcRenderer`.

### B. Preload (`electron/vision/visionPreload.ts`)

Calls `contextBridge.exposeInMainWorld("visionBridge", Object.freeze(bridge))` with strictly typed methods only:

- `isEncryptionAvailable()`
- `getVisionStorageStatus()`
- `saveEncryptedFaceData(userId, payload)`
- `readEncryptedFaceData(userId)`
- `deleteEncryptedFaceData(userId, personId)`
- `saveEncryptedSceneData(userId, payload)`
- `readEncryptedSceneData(userId)`
- `clearVisionData(userId)`
- `getModelAssetStatus()`

Does **not** expose `ipcRenderer`, generic channel invocation, Node.js APIs, filesystem paths, shell execution, or encryption keys.

### C. Main Process (`electron/vision/visionIpc.ts`)

Registers isolated `ipcMain.handle` listeners with:

- **Sender validation**: Verifies `event.sender.id === hostWindow.webContents.id` AND `event.senderFrame.url` origin matches `trustedOrigins`.
- **Argument & schema validation**: Rejects path traversal, invalid IDs, mismatched `userId`, non-finite float vectors, oversized payloads (>2 MiB), and excessive counts.
- **Per-user hashed isolation**: Stores encrypted records strictly at `path.join(app.getPath("userData"), "vision-store", sha256(userId).slice(0, 32), "{faces,scenes}.enc")` with `0o700` dir and `0o600` atomic temp-file writes.
- **Corruption handling**: Empty, malformed, or undecryptable files return structured fail-closed errors (`CORRUPTED_DATA` / `DECRYPTION_FAILED`) without crashing or exposing plaintext.

## `safeStorage` Encryption & Platform Limitations

Before persisting any biometric record, `visionIpc.ts` verifies `safeStorage.isEncryptionAvailable()`:

| OS                              | Mechanism                               | Status                                                           |
| ------------------------------- | --------------------------------------- | ---------------------------------------------------------------- |
| macOS                           | macOS Keychain                          | Encrypted local persistence enabled                              |
| Windows                         | Windows DPAPI (tied to OS user account) | Encrypted local persistence enabled                              |
| Linux (GNOME Keyring / KWallet) | `libsecret` / Secret Service            | Encrypted local persistence enabled                              |
| Linux (`basic_text`)            | Hardcoded weak default password         | **Blocked** (`basic-plaintext-blocked`) — refuses to persist     |
| Unavailable                     | No OS keystore available                | **Disabled** (`unavailable`) — refuses to downgrade to plaintext |

Electron `safeStorage` does **not** provide identical hardware-backed security across all operating systems. When encryption is unavailable or blocked, no fallback key is invented and no plaintext biometric file is written.

## Camera Permissions & CSP (`electron/vision/visionPermissions.ts`)

- Call `installVisionCameraPermissions({ session, trustedOrigins, fallbackPermissionRequestHandler, fallbackPermissionCheckHandler })`.
- Grants `media` requests **only** when `mediaTypes` includes `"video"`, does **not** include `"audio"`, and origin matches `trustedOrigins`.
- Denies microphone requests and external website camera requests.
- Preserves unrelated desktop permissions through optional fallback handlers.
- `getVisionContentSecurityPolicy()` produces a restrictive CSP supporting `'wasm-unsafe-eval'`, `mediastream:`, `blob:` workers, and optional custom `vision-asset:` scheme without disabling `webSecurity`.

## Offline Model Packaging (`electron/vision/visionModelAssets.ts`)

Stage local WASM runtimes from `node_modules/` without bloating web `public/`:

```bash
node scripts/prepare-electron-vision-assets.mjs --dry-run
node scripts/prepare-electron-vision-assets.mjs
```

Required files inside `<assetsRoot>` (`process.resourcesPath/vision-assets` in packaged builds, `electron/vision/resources` in dev):

- `wasm/vision_wasm_internal.js` & `wasm/vision_wasm_internal.wasm`
- `onnx/ort-wasm-simd-threaded.mjs` & `onnx/ort-wasm-simd-threaded.wasm`
- `models/blaze_face_short_range.tflite` (Apache 2.0)
- `models/face_recognition_sface_2021dec.onnx` (Apache 2.0)
- Optional: `models/face_landmarker.task` (Apache 2.0)

Expose `<assetsRoot>` in the Electron host wrapper through a safe read-only custom protocol (e.g., `vision-asset://local/`), and pass `assetsDirectory` + `assetBaseUrl` into `registerVisionIpc()`. `FaceDetectionService` and `FaceEmbeddingService` automatically resolve packaged URLs via `resolveVisionRuntimeUrls()`.

## Wiring Example (External Electron Desktop Wrapper)

```ts
// Main process (after creating hostWindow & without altering auth, tray, or buddyxbrain://)
import { app, ipcMain, safeStorage, session } from "electron";
import {
  installVisionCameraPermissions,
  registerVisionIpc,
  resolveVisionAssetDirectory,
} from "./electron/vision";

const trustedOrigins = ["https://your-app-origin", "http://localhost:3000"];
installVisionCameraPermissions({ session: session.defaultSession, trustedOrigins });

registerVisionIpc({
  ipcMain,
  safeStorage,
  app,
  hostWindow,
  trustedOrigins,
  assetsDirectory: resolveVisionAssetDirectory({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appRootPath: app.getAppPath(),
  }),
  assetBaseUrl: "vision-asset://local/",
});

// Preload script (contextIsolation: true, nodeIntegration: false, sandbox: true)
import { contextBridge, ipcRenderer } from "electron";
import { createVisionPreloadBridge } from "./electron/vision/visionPreload";

createVisionPreloadBridge(contextBridge, ipcRenderer);
```

## Auth, Privacy Gate & Purge Guarantees

- Reuses the existing authenticated Supabase session (`userId` ownership check); never creates a separate login or modifies `buddyxbrain://` OAuth callbacks.
- On logout (`SIGNED_OUT`), `VisionContext` stops active camera tracks, cancels inference loops, disposes models, clears in-memory profiles/tracks/greetings, and revokes owner verification immediately.
- On physical camera disconnect (`track` `"ended"` event), owner verification is revoked and `<PrivacyGate>` locks immediately (`RULE_H_CAMERA_ERROR`).
- **"Stop Camera & Purge Face Data"** clears both volatile state and the user's encrypted `vision-store/<userHash>/` directory via `clearVisionData(userId)` without touching other users or unrelated app data.

## Testing

Run unit and end-to-end mocked IPC tests:

```bash
npx vitest run src/vision electron/vision
```

Note: Building and launching the actual Electron desktop installer (`.dmg` / `.exe` / `.AppImage`) and testing with a physical webcam must be performed inside the external Electron wrapper project.
