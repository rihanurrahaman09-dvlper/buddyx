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
 * Separate face embedding service powered by ONNX Runtime Web (MIT) running
 * OpenCV Zoo SFace (`face_recognition_sface_2021dec.onnx`, Apache 2.0).
 *
 * INPUT SPECIFICATION (SFace):
 * - 112 × 112 eye-roll-aligned face crop
 * - BGR channel order, NCHW layout `[1, 3, 112, 112]`
 * - Raw float32 pixel values in `[0, 255]` (`scaleFactor = 1.0`, `mean = [0, 0, 0]`)
 * - Output: 128-d L2-normalized embedding vector
 *
 * Fail-closed guarantee: if WASM or the model file cannot load, this service reports
 * `MODEL_UNAVAILABLE` and NEVER produces fake or random embeddings.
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
      try {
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

        ort.env.wasm.wasmPaths = urls.onnxWasmBaseUrl;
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
        this.session = null;
        this.inputName = null;
        this.outputName = null;
        this.lastError =
          err instanceof Error
            ? err.message
            : "Face embedding model could not be loaded (network, CORS, or WASM unavailable).";
        return false;
      } finally {
        this.initPromise = null;
      }
    })();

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
    const tensorData = new Float32Array(3 * planeSize);
    const [meanB, meanG, meanR] = VISION_CONFIG.embeddingModel.mean;
    const scale = VISION_CONFIG.embeddingModel.scaleFactor;

    // SFace expects BGR channel order in NCHW layout with raw [0..255] values.
    for (let i = 0; i < planeSize; i++) {
      const p = i * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      tensorData[i] = (b - meanB) * scale;
      tensorData[planeSize + i] = (g - meanG) * scale;
      tensorData[2 * planeSize + i] = (r - meanR) * scale;
    }

    // Serialize ONNX session execution while keeping each face's tensor isolated.
    const runTask = async (): Promise<EmbeddingExtractionResult> => {
      if (!this.session || !this.inputName || !this.outputName) {
        tensorData.fill(0);
        return {
          ok: false,
          status: "MODEL_UNAVAILABLE",
          reason: "Embedding session was disposed before inference completed.",
        };
      }
      try {
        const inputTensor = new ort.Tensor("float32", tensorData, [1, 3, size, size]);
        const outputs = await this.session.run({ [this.inputName]: inputTensor });
        const outputTensor = outputs[this.outputName];
        const rawData = outputTensor?.data;
        if (!(rawData instanceof Float32Array) || rawData.length === 0) {
          return {
            ok: false,
            status: "EXTRACTION_FAILED",
            reason: "Embedding model returned an empty or unexpected tensor.",
          };
        }
        const normalized = l2Normalize(rawData);
        return {
          ok: true,
          vector: normalized,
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
