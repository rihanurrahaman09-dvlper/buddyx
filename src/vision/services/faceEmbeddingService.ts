import * as ort from "onnxruntime-web";
import { getElectronVisionBridge } from "../adapters/ElectronFaceStorageAdapter";
import { resolveVisionRuntimeUrls, VISION_CONFIG } from "../config/vision.config";
import type { FaceBoundingBox, NormalizedPoint } from "../types/face.types";
import { l2Normalize } from "../utils/cosineSimilarity";
import { drawAlignedFaceCrop } from "../utils/faceGeometry";

export type EmbeddingExtractionResult =
  | {
      ok: true;
      vector: Float32Array;
      modelId: string;
      modelVersion: string;
      alignmentMode: "5pt-mesh" | "3pt-blazeface" | "bbox-fallback";
    }
  | {
      ok: false;
      status: "MODEL_UNAVAILABLE" | "EXTRACTION_FAILED";
      reason: string;
    };

/**
 * Applies gentle adaptive gamma/exposure balancing ONLY when a face crop is severely
 * underexposed or washed out, improving SFace consistency across dim rooms and bright
 * backlight without altering normal-lighting crops.
 */
function normalizeCropExposure(data: Uint8ClampedArray, pixelCount: number): void {
  let lumaSum = 0;
  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    lumaSum += 0.299 * (data[p] ?? 0) + 0.587 * (data[p + 1] ?? 0) + 0.114 * (data[p + 2] ?? 0);
  }
  const meanLuma = lumaSum / Math.max(1, pixelCount);
  if (meanLuma >= 82 && meanLuma <= 186) return;

  // Target gentle mid-tone pull via clamped gamma curve.
  const target = meanLuma < 82 ? 112 : 158;
  const safeMean = Math.max(8, Math.min(247, meanLuma));
  const gamma = Math.max(0.55, Math.min(1.65, Math.log(target / 255) / Math.log(safeMean / 255)));

  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = Math.max(0, Math.min(255, Math.round(Math.pow(v / 255, gamma) * 255)));
  }

  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    data[p] = lut[data[p] ?? 0]!;
    data[p + 1] = lut[data[p + 1] ?? 0]!;
    data[p + 2] = lut[data[p + 2] ?? 0]!;
  }
}

function fillBgrTensor(
  data: Uint8ClampedArray,
  size: number,
  target: Float32Array,
  flipped: boolean,
): void {
  const [meanB, meanG, meanR] = VISION_CONFIG.embeddingModel.mean;
  const scale = VISION_CONFIG.embeddingModel.scaleFactor;
  const planeSize = size * size;

  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    for (let x = 0; x < size; x++) {
      const dstX = flipped ? size - 1 - x : x;
      const srcIdx = rowOff + x;
      const dstIdx = rowOff + dstX;
      const p = srcIdx * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      target[dstIdx] = (b - meanB) * scale;
      target[planeSize + dstIdx] = (g - meanG) * scale;
      target[2 * planeSize + dstIdx] = (r - meanR) * scale;
    }
  }
}

/**
 * Separate face embedding service powered by ONNX Runtime Web (MIT) running
 * OpenCV Zoo SFace (`face_recognition_sface_2021dec.onnx`, Apache 2.0).
 *
 * Upgrades:
 * - Multi-CDN ONNX WASM fallback (`unpkg` primary, `jsDelivr` secondary).
 * - Gentle adaptive exposure balancing for dim/backlit webcams.
 * - Optional horizontal-flip Test-Time Augmentation (`useFlipTTA`) that averages original +
 *   mirrored crop embeddings for significantly higher accuracy during enrollment and verification.
 */
export class FaceEmbeddingService {
  private session: ort.InferenceSession | null = null;
  private inputName: string | null = null;
  private outputName: string | null = null;
  private initPromise: Promise<boolean> | null = null;
  private lastError: string | null = null;
  private cropCanvas: HTMLCanvasElement | null = null;
  private inferenceQueue: Promise<void> = Promise.resolve();

  isReady(): boolean {
    return this.session !== null;
  }

  getError(): string | null {
    return this.lastError;
  }

  async initialize(): Promise<boolean> {
    if (this.session) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      let assetBaseUrl: string | null = null;
      const bridge = getElectronVisionBridge();
      if (bridge?.getModelAssetStatus) {
        try {
          const assetStatus = await bridge.getModelAssetStatus();
          if (assetStatus.offlineReady && assetStatus.assetBaseUrl) {
            assetBaseUrl = assetStatus.assetBaseUrl;
          }
        } catch {
          assetBaseUrl = null;
        }
      }
      const urls = resolveVisionRuntimeUrls(assetBaseUrl);
      const wasmCandidates = urls.offlineSource
        ? [urls.onnxWasmBaseUrl]
        : [...VISION_CONFIG.embeddingModel.onnxWasmFallbackUrls];

      let lastErr: unknown = null;
      for (const wasmBase of wasmCandidates) {
        try {
          ort.env.wasm.wasmPaths = wasmBase;
          ort.env.wasm.numThreads = 1;

          const session = await ort.InferenceSession.create(urls.embeddingModelUrl, {
            executionProviders: ["wasm"],
            graphOptimizationLevel: "all",
          });

          this.session = session;
          this.inputName = session.inputNames[0] ?? null;
          this.outputName = session.outputNames[0] ?? null;
          if (!this.inputName || !this.outputName) {
            throw new Error("Embedding model did not expose expected input/output tensors.");
          }
          this.lastError = null;
          return true;
        } catch (err) {
          lastErr = err;
          this.session = null;
          this.inputName = null;
          this.outputName = null;
        }
      }

      this.lastError =
        lastErr instanceof Error
          ? lastErr.message
          : "Face embedding model could not be loaded (network, CORS, or WASM unavailable).";
      return false;
    })().finally(() => {
      this.initPromise = null;
    });

    return this.initPromise;
  }

  private getCropCanvas(): HTMLCanvasElement | null {
    if (typeof document === "undefined") return null;
    if (!this.cropCanvas) {
      this.cropCanvas = document.createElement("canvas");
    }
    return this.cropCanvas;
  }

  /**
   * Generates an independent L2-normalized 128-d embedding for a single face crop.
   * Uses a sequential FIFO queue so multiple simultaneous faces never race on the
   * single-threaded ONNX Runtime Web WASM session.
   */
  async extractEmbedding(
    video: HTMLVideoElement,
    bbox: FaceBoundingBox,
    keypoints: readonly NormalizedPoint[],
    landmarks?: readonly NormalizedPoint[],
    options?: { useFlipTTA?: boolean },
  ): Promise<EmbeddingExtractionResult> {
    if (!this.session || !this.inputName || !this.outputName) {
      return {
        ok: false,
        status: "MODEL_UNAVAILABLE",
        reason: this.lastError ?? "Face recognition embedding model is not loaded.",
      };
    }

    const canvas = this.getCropCanvas();
    if (!canvas) {
      return {
        ok: false,
        status: "MODEL_UNAVAILABLE",
        reason: "Canvas 2D context is unavailable in this environment.",
      };
    }

    const size = VISION_CONFIG.embeddingModel.inputSize;
    const drew = drawAlignedFaceCrop(
      video,
      video.videoWidth,
      video.videoHeight,
      bbox,
      keypoints,
      canvas,
      size,
      landmarks,
    );
    if (!drew) {
      return {
        ok: false,
        status: "EXTRACTION_FAILED",
        reason: "Could not crop aligned face region.",
      };
    }

    const alignmentMode: "5pt-mesh" | "3pt-blazeface" | "bbox-fallback" =
      landmarks && landmarks.length >= 388
        ? "5pt-mesh"
        : keypoints.length >= 3
          ? "3pt-blazeface"
          : "bbox-fallback";

    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return {
        ok: false,
        status: "EXTRACTION_FAILED",
        reason: "Could not read cropped face pixels.",
      };
    }

    const imageData = ctx.getImageData(0, 0, size, size);
    const { data } = imageData;
    const planeSize = size * size;

    // Gentle exposure correction only when crop is noticeably too dark or too bright.
    normalizeCropExposure(data, planeSize);

    const tensorData = new Float32Array(3 * planeSize);
    fillBgrTensor(data, size, tensorData, false);

    const flippedTensorData = options?.useFlipTTA ? new Float32Array(3 * planeSize) : null;
    if (flippedTensorData) {
      fillBgrTensor(data, size, flippedTensorData, true);
    }

    // Serialize ONNX session execution while keeping each face's tensor isolated.
    const runTask = async (): Promise<EmbeddingExtractionResult> => {
      if (!this.session || !this.inputName || !this.outputName) {
        tensorData.fill(0);
        flippedTensorData?.fill(0);
        return {
          ok: false,
          status: "MODEL_UNAVAILABLE",
          reason: "Embedding session was disposed before inference completed.",
        };
      }
      try {
        const inputTensor = new ort.Tensor("float32", tensorData, [1, 3, size, size]);
        const outputs = await this.session.run({ [this.inputName]: inputTensor });
        const rawData = outputs[this.outputName]?.data;
        if (!(rawData instanceof Float32Array) || rawData.length === 0) {
          return {
            ok: false,
            status: "EXTRACTION_FAILED",
            reason: "Embedding model returned an empty or unexpected tensor.",
          };
        }

        let finalVec = l2Normalize(rawData);

        if (flippedTensorData) {
          try {
            const flipTensor = new ort.Tensor("float32", flippedTensorData, [1, 3, size, size]);
            const flipOutputs = await this.session.run({ [this.inputName]: flipTensor });
            const flipRaw = flipOutputs[this.outputName]?.data;
            if (flipRaw instanceof Float32Array && flipRaw.length === rawData.length) {
              const flipNorm = l2Normalize(flipRaw);
              const avg = new Float32Array(rawData.length);
              for (let i = 0; i < rawData.length; i++) {
                avg[i] = finalVec[i]! + flipNorm[i]!;
              }
              finalVec = l2Normalize(avg);
            }
          } catch {
            // Keep original embedding if flip pass fails
          }
        }

        return {
          ok: true,
          vector: finalVec,
          modelId: VISION_CONFIG.embeddingModel.id,
          modelVersion: VISION_CONFIG.embeddingModel.version,
          alignmentMode,
        };
      } catch (err) {
        return {
          ok: false,
          status: "EXTRACTION_FAILED",
          reason: err instanceof Error ? err.message : "Embedding inference failed.",
        };
      } finally {
        tensorData.fill(0);
        flippedTensorData?.fill(0);
      }
    };

    const resultPromise = this.inferenceQueue.then(runTask, runTask);
    this.inferenceQueue = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }

  dispose(): void {
    if (this.session) {
      void this.session.release?.();
    }
    this.session = null;
    this.inputName = null;
    this.outputName = null;
    this.initPromise = null;
    this.lastError = null;
    if (this.cropCanvas) {
      this.cropCanvas.width = 0;
      this.cropCanvas.height = 0;
      this.cropCanvas = null;
    }
  }
}

export const sharedFaceEmbeddingService = new FaceEmbeddingService();
