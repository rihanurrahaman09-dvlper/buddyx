/**
 * Idempotent helper script to stage local WASM runtimes from node_modules/
 * into `electron/vision/resources/` for offline Electron desktop packaging.
 *
 * Does NOT copy large binaries into `public/` (keeping web builds fast and lean)
 * and does NOT download untrusted binaries automatically at build time.
 *
 * Usage:
 *   node scripts/prepare-electron-vision-assets.mjs --dry-run
 *   node scripts/prepare-electron-vision-assets.mjs [--out electron/vision/resources]
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const outIdx = args.indexOf("--out");
const outDir = path.resolve(
  process.cwd(),
  outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : "electron/vision/resources",
);

const wasmCopies = [
  {
    src: "node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js",
    dest: "wasm/vision_wasm_internal.js",
  },
  {
    src: "node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm",
    dest: "wasm/vision_wasm_internal.wasm",
  },
  {
    src: "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
    dest: "onnx/ort-wasm-simd-threaded.mjs",
  },
  {
    src: "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
    dest: "onnx/ort-wasm-simd-threaded.wasm",
  },
];

const externalModels = [
  {
    dest: "models/blaze_face_short_range.tflite",
    required: true,
    license: "Apache-2.0",
    sourceUrl:
      "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
  },
  {
    dest: "models/face_landmarker.task",
    required: false,
    license: "Apache-2.0",
    sourceUrl:
      "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  },
  {
    dest: "models/face_recognition_sface_2021dec.onnx",
    required: true,
    license: "Apache-2.0",
    sourceUrl:
      "https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx",
  },
];

let missingLocal = 0;
console.log(`Target Electron vision asset dir: ${outDir}${dryRun ? " (dry-run)" : ""}`);

for (const item of wasmCopies) {
  const srcPath = path.resolve(process.cwd(), item.src);
  const destPath = path.join(outDir, item.dest);
  if (!existsSync(srcPath)) {
    console.error(`[MISSING LOCAL] ${item.src}`);
    missingLocal += 1;
    continue;
  }
  const sizeMb = (statSync(srcPath).size / (1024 * 1024)).toFixed(2);
  if (dryRun) {
    console.log(`[OK] Would copy ${item.dest} (${sizeMb} MB)`);
  } else {
    mkdirSync(path.dirname(destPath), { recursive: true });
    copyFileSync(srcPath, destPath);
    console.log(`[COPIED] ${item.dest} (${sizeMb} MB)`);
  }
}

console.log("\nExternal model weights (download & verify SHA-256 manually during packaging):");
for (const model of externalModels) {
  const destPath = path.join(outDir, model.dest);
  const status = existsSync(destPath)
    ? "PRESENT"
    : model.required
      ? "MISSING (required)"
      : "MISSING (optional)";
  console.log(`- [${status}] ${model.dest} (${model.license}) <- ${model.sourceUrl}`);
}

if (missingLocal > 0) {
  process.exit(1);
}
