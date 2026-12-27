import fs from "node:fs";
import path from "node:path";
import type { VisionModelAssetCheck, VisionModelAssetStatus } from "./visionTypes";

export interface ModelAssetSpec {
  id: string;
  relativePath: string;
  required: boolean;
  minBytes: number;
}

/**
 * Expected offline model & WASM assets relative to the packaged resources base directory
 * (e.g., `path.join(process.resourcesPath, "vision-assets")` in production or
 * `path.resolve(process.cwd(), "electron/vision/resources")` in development).
 */
export const REQUIRED_VISION_MODEL_ASSETS: readonly ModelAssetSpec[] = [
  {
    id: "mediapipe-wasm-js",
    relativePath: "wasm/vision_wasm_internal.js",
    required: true,
    minBytes: 10_000,
  },
  {
    id: "mediapipe-wasm-bin",
    relativePath: "wasm/vision_wasm_internal.wasm",
    required: true,
    minBytes: 1_000_000,
  },
  {
    id: "mediapipe-face-detector",
    relativePath: "models/blaze_face_short_range.tflite",
    required: true,
    minBytes: 100_000,
  },
  {
    id: "mediapipe-face-landmarker",
    relativePath: "models/face_landmarker.task",
    required: false,
    minBytes: 100_000,
  },
  {
    id: "onnx-wasm-mjs",
    relativePath: "onnx/ort-wasm-simd-threaded.mjs",
    required: true,
    minBytes: 5_000,
  },
  {
    id: "onnx-wasm-bin",
    relativePath: "onnx/ort-wasm-simd-threaded.wasm",
    required: true,
    minBytes: 1_000_000,
  },
  {
    id: "sface-embedding-model",
    relativePath: "models/face_recognition_sface_2021dec.onnx",
    required: true,
    minBytes: 1_000_000,
  },
];

/**
 * Resolves the safe packaged resource directory for both dev and production Electron builds.
 * Never uses hardcoded developer-machine absolute paths.
 */
export function resolveVisionAssetDirectory(options: {
  isPackaged: boolean;
  resourcesPath?: string;
  appRootPath?: string;
}): string {
  if (options.isPackaged && options.resourcesPath) {
    return path.join(options.resourcesPath, "vision-assets");
  }
  const base = options.appRootPath ?? process.cwd();
  return path.join(base, "electron", "vision", "resources");
}

/**
 * Verifies presence and minimum non-truncated byte sizes of offline vision assets.
 * Never downloads untrusted remote binaries or executes any file.
 */
export function verifyVisionModelAssets(
  assetsRootDir: string,
  options: { assetBaseUrl?: string | null } = {},
): VisionModelAssetStatus {
  const normalizedRoot = path.resolve(assetsRootDir);
  const checks: VisionModelAssetCheck[] = REQUIRED_VISION_MODEL_ASSETS.map((spec) => {
    const resolved = path.resolve(normalizedRoot, spec.relativePath);
    // Defense-in-depth: ensure asset resolution never escapes the configured asset root.
    if (!resolved.startsWith(normalizedRoot + path.sep) && resolved !== normalizedRoot) {
      return {
        id: spec.id,
        relativePath: spec.relativePath,
        required: spec.required,
        present: false,
        sizeBytes: 0,
      };
    }
    try {
      const stat = fs.statSync(resolved);
      const valid = stat.isFile() && stat.size >= spec.minBytes;
      return {
        id: spec.id,
        relativePath: spec.relativePath,
        required: spec.required,
        present: valid,
        sizeBytes: stat.isFile() ? stat.size : 0,
      };
    } catch {
      return {
        id: spec.id,
        relativePath: spec.relativePath,
        required: spec.required,
        present: false,
        sizeBytes: 0,
      };
    }
  });

  const isPresent = (id: string) => checks.some((c) => c.id === id && c.present);
  const detectorWasmReady = isPresent("mediapipe-wasm-js") && isPresent("mediapipe-wasm-bin");
  const detectorModelReady = isPresent("mediapipe-face-detector");
  const landmarkerModelReady = isPresent("mediapipe-face-landmarker");
  const embedderWasmReady = isPresent("onnx-wasm-mjs") && isPresent("onnx-wasm-bin");
  const embedderModelReady = isPresent("sface-embedding-model");

  const offlineReady =
    detectorWasmReady && detectorModelReady && embedderWasmReady && embedderModelReady;

  const missing = checks.filter((c) => c.required && !c.present).map((c) => c.relativePath);
  const summary = offlineReady
    ? "All required offline MediaPipe and SFace vision assets are present and verified."
    : `Offline vision assets incomplete. Missing: ${missing.join(", ")}.`;

  return {
    offlineReady,
    detectorWasmReady,
    detectorModelReady,
    landmarkerModelReady,
    embedderWasmReady,
    embedderModelReady,
    assetBaseUrl: offlineReady ? (options.assetBaseUrl ?? null) : null,
    checks,
    summary,
  };
}
