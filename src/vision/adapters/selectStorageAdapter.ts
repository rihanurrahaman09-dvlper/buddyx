import type { FaceStorageAdapter } from "./FaceStorageAdapter";
import { ElectronFaceStorageAdapter, getElectronVisionBridge } from "./ElectronFaceStorageAdapter";
import { WebFaceStorageAdapter } from "./WebFaceStorageAdapter";

/**
 * Selects the appropriate storage adapter transparently so the Vision Engine
 * stays identical across Website and Electron desktop builds:
 * - Electron (when `window.visionBridge` is exposed by preload): `ElectronFaceStorageAdapter`
 *   using Main Process `safeStorage`.
 * - Web browser: `WebFaceStorageAdapter` (fail-closed volatile session memory).
 */
export function selectDefaultStorageAdapter(): FaceStorageAdapter {
  const bridge = getElectronVisionBridge();
  if (bridge) {
    return new ElectronFaceStorageAdapter({ bridge });
  }
  return new WebFaceStorageAdapter();
}
