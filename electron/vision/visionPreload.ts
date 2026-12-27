import {
  VISION_IPC_CHANNELS,
  type ElectronVisionBridge,
  type EncryptedFaceEnvelope,
  type EncryptedSceneEnvelope,
  type VisionContextBridgeLike,
  type VisionIpcRendererLike,
} from "./visionTypes";

/**
 * Exposes the strictly scoped `window.visionBridge` API via Electron `contextBridge`.
 *
 * SECURITY GUARANTEES:
 * - Exposes ONLY typed methods needed by `ElectronFaceStorageAdapter`.
 * - Does NOT expose raw `ipcRenderer`, generic channel invocation, Node.js APIs,
 *   filesystem APIs, arbitrary file paths, command execution, or encryption keys.
 */
export function createVisionPreloadBridge(
  contextBridge: VisionContextBridgeLike,
  ipcRenderer: VisionIpcRendererLike,
): ElectronVisionBridge {
  const bridge: ElectronVisionBridge = {
    isElectronVision: true,
    isEncryptionAvailable: () => ipcRenderer.invoke(VISION_IPC_CHANNELS.isEncryptionAvailable),
    getVisionStorageStatus: () => ipcRenderer.invoke(VISION_IPC_CHANNELS.getStorageStatus),
    saveEncryptedFaceData: (userId: string, payload: EncryptedFaceEnvelope) =>
      ipcRenderer.invoke(VISION_IPC_CHANNELS.saveEncryptedFaceData, userId, payload),
    readEncryptedFaceData: (userId: string) =>
      ipcRenderer.invoke(VISION_IPC_CHANNELS.readEncryptedFaceData, userId),
    deleteEncryptedFaceData: (userId: string, personId: string) =>
      ipcRenderer.invoke(VISION_IPC_CHANNELS.deleteEncryptedFaceData, userId, personId),
    saveEncryptedSceneData: (userId: string, payload: EncryptedSceneEnvelope) =>
      ipcRenderer.invoke(VISION_IPC_CHANNELS.saveEncryptedSceneData, userId, payload),
    readEncryptedSceneData: (userId: string) =>
      ipcRenderer.invoke(VISION_IPC_CHANNELS.readEncryptedSceneData, userId),
    clearVisionData: (userId: string) =>
      ipcRenderer.invoke(VISION_IPC_CHANNELS.clearVisionData, userId),
    getModelAssetStatus: () => ipcRenderer.invoke(VISION_IPC_CHANNELS.getModelAssetStatus),
  };

  contextBridge.exposeInMainWorld("visionBridge", Object.freeze(bridge));
  return bridge;
}
