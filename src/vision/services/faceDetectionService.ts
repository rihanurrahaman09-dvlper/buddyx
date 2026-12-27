import { FaceDetector, FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { getElectronVisionBridge } from "../adapters/ElectronFaceStorageAdapter";
import { resolveVisionRuntimeUrls, VISION_CONFIG } from "../config/vision.config";
import type { NormalizedPoint, RawDetectedFace } from "../types/face.types";
import { buildBoundingBox, computeIoU } from "../utils/faceGeometry";

export interface DetectionServiceStatus {
  detectorReady: boolean;
  landmarkerReady: boolean;
  error: string | null;
}

/**
 * Real-time multi-face detection service backed by `@mediapipe/tasks-vision`.
 *
 * IMPORTANT ARCHITECTURAL DISTINCTION:
 * MediaPipe `FaceDetector` (BlazeFace) locates faces and returns bounding boxes/keypoints.
 * It does NOT generate identity recognition embeddings. Embeddings are produced separately
 * by `faceEmbeddingService.ts`.
 */
export class FaceDetectionService {
  private detector: FaceDetector | null = null;
  private landmarker: FaceLandmarker | null = null;
  private initPromise: Promise<DetectionServiceStatus> | null = null;
  private lastError: string | null = null;
  private lastTimestampMs = 0;

  getStatus(): DetectionServiceStatus {
    return {
      detectorReady: this.detector !== null,
      landmarkerReady: this.landmarker !== null,
      error: this.lastError,
    };
  }

  async initialize(): Promise<DetectionServiceStatus> {
    if (this.detector) {
      return this.getStatus();
    }
    if (this.initPromise) {
      return this.initPromise;
    }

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

      try {
        const vision = await FilesetResolver.forVisionTasks(urls.mediapipeWasmBaseUrl);

        this.detector = await FaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: urls.faceDetectorModelUrl,
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          minDetectionConfidence: VISION_CONFIG.mediapipe.minDetectionConfidence,
          minSuppressionThreshold: VISION_CONFIG.mediapipe.minSuppressionThreshold,
        });

        // Optional FaceLandmarker improves liveness (EAR blink) & alignment without blocking detection.
        try {
          this.landmarker = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: urls.faceLandmarkerModelUrl,
              delegate: "GPU",
            },
            runningMode: "VIDEO",
            numFaces: VISION_CONFIG.mediapipe.maxFaces,
            outputFaceBlendshapes: false,
            outputFacialTransformationMatrixes: false,
          });
        } catch {
          this.landmarker = null;
        }

        this.lastError = null;
        return this.getStatus();
      } catch (err) {
        // Retry once with CPU delegate when GPU/WebGL delegate fails in sandboxed browsers.
        try {
          const vision = await FilesetResolver.forVisionTasks(urls.mediapipeWasmBaseUrl);
          this.detector = await FaceDetector.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: urls.faceDetectorModelUrl,
              delegate: "CPU",
            },
            runningMode: "VIDEO",
            minDetectionConfidence: VISION_CONFIG.mediapipe.minDetectionConfidence,
            minSuppressionThreshold: VISION_CONFIG.mediapipe.minSuppressionThreshold,
          });
          // Also initialize FaceLandmarker on CPU so 5-point canonical SFace alignment stays active.
          try {
            this.landmarker = await FaceLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: urls.faceLandmarkerModelUrl,
                delegate: "CPU",
              },
              runningMode: "VIDEO",
              numFaces: VISION_CONFIG.mediapipe.maxFaces,
              outputFaceBlendshapes: false,
              outputFacialTransformationMatrixes: false,
            });
          } catch {
            this.landmarker = null;
          }
          this.lastError = null;
          return this.getStatus();
        } catch (cpuErr) {
          this.detector = null;
          this.landmarker = null;
          this.lastError =
            cpuErr instanceof Error
              ? cpuErr.message
              : err instanceof Error
                ? err.message
                : "MediaPipe FaceDetector initialization failed.";
          return this.getStatus();
        }
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  /**
   * Detects ALL visible faces in the current video frame (independent processing per face).
   */
  detectVideoFrame(video: HTMLVideoElement, nowMs = performance.now()): RawDetectedFace[] {
    if (!this.detector) return [];
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return [];

    // MediaPipe VIDEO mode strictly requires monotonically increasing timestamps.
    const timestampMs = nowMs > this.lastTimestampMs ? nowMs : this.lastTimestampMs + 1;
    this.lastTimestampMs = timestampMs;

    const frameW = video.videoWidth;
    const frameH = video.videoHeight;

    let detections;
    try {
      detections = this.detector.detectForVideo(video, timestampMs).detections ?? [];
    } catch {
      return [];
    }

    // Run FaceLandmarker independently if initialized so EAR blink & landmark stability work.
    let landmarkSets: NormalizedPoint[][] = [];
    if (this.landmarker && detections.length > 0) {
      try {
        const res = this.landmarker.detectForVideo(video, timestampMs);
        landmarkSets = (res.faceLandmarks ?? []).map((lmList) =>
          lmList.map((pt) => ({ x: pt.x, y: pt.y, z: pt.z })),
        );
      } catch {
        landmarkSets = [];
      }
    }

    const landmarkBoxes = landmarkSets.map((set) => {
      let minX = 1;
      let minY = 1;
      let maxX = 0;
      let maxY = 0;
      for (const p of set) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      return buildBoundingBox(
        minX * frameW,
        minY * frameH,
        (maxX - minX) * frameW,
        (maxY - minY) * frameH,
        frameW,
        frameH,
      );
    });

    // Build raw detections first, then perform strict 1:1 greedy IoU matching
    // so two nearby faces NEVER share the same 468/478-point landmark mesh.
    const rawDetections: RawDetectedFace[] = [];
    for (const det of detections) {
      const box = det.boundingBox;
      if (!box) continue;
      const bbox = buildBoundingBox(
        box.originX,
        box.originY,
        box.width,
        box.height,
        frameW,
        frameH,
      );
      const confidence = det.categories?.[0]?.score ?? 0;
      const keypoints: NormalizedPoint[] = (det.keypoints ?? []).map((kp) => ({
        x: kp.x,
        y: kp.y,
      }));
      rawDetections.push({ bbox, confidence, keypoints });
    }

    const pairs: Array<{ detIdx: number; lmIdx: number; iou: number }> = [];
    for (let d = 0; d < rawDetections.length; d++) {
      const det = rawDetections[d]!;
      for (let l = 0; l < landmarkBoxes.length; l++) {
        const lb = landmarkBoxes[l];
        if (!lb) continue;
        const iou = computeIoU(det.bbox, lb);
        if (iou > 0.2) {
          pairs.push({ detIdx: d, lmIdx: l, iou });
        }
      }
    }
    pairs.sort((a, b) => b.iou - a.iou);

    const usedDet = new Set<number>();
    const usedLm = new Set<number>();
    for (const pair of pairs) {
      if (usedDet.has(pair.detIdx) || usedLm.has(pair.lmIdx)) continue;
      const lm = landmarkSets[pair.lmIdx];
      const det = rawDetections[pair.detIdx];
      if (lm && det) {
        det.landmarks = lm;
        usedDet.add(pair.detIdx);
        usedLm.add(pair.lmIdx);
      }
    }

    return rawDetections;
  }

  dispose(): void {
    try {
      this.detector?.close();
    } catch {
      // ignore close errors
    }
    try {
      this.landmarker?.close();
    } catch {
      // ignore close errors
    }
    this.detector = null;
    this.landmarker = null;
    this.initPromise = null;
    this.lastError = null;
  }
}

export const sharedFaceDetectionService = new FaceDetectionService();
