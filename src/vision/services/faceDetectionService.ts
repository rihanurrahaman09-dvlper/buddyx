import { FaceDetector, FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { getElectronVisionBridge } from "../adapters/ElectronFaceStorageAdapter";
import { resolveVisionRuntimeUrls, VISION_CONFIG } from "../config/vision.config";
import type { NormalizedPoint, RawDetectedFace } from "../types/face.types";
import { buildBoundingBox, computeIoU } from "../utils/faceGeometry";

export interface DetectionServiceStatus {
  detectorReady: boolean;
  landmarkerReady: boolean;
  detectorMode: "full-range" | "short-range" | "landmarker-only" | null;
  error: string | null;
}

/**
 * Real-time multi-face detection service backed by `@mediapipe/tasks-vision`.
 *
 * Upgrades over legacy single-CDN short-range detection:
 * - Multi-CDN WASM fallback (`unpkg` primary, `jsDelivr` secondary) prevents HTTP 403 failures.
 * - Full-Range BlazeFace (`blaze_face_full_range.tflite`) detects both close-up selfies AND
 *   multiple distant people (up to 8 faces across a room), with automatic Short-Range fallback.
 * - Independent `FaceLandmarker` (478-pt iris + face mesh) runs on every frame and merges any
 *   faces BlazeFace missed so multi-face tracking stays rock-solid even at side angles.
 */
export class FaceDetectionService {
  private detector: FaceDetector | null = null;
  private landmarker: FaceLandmarker | null = null;
  private detectorMode: DetectionServiceStatus["detectorMode"] = null;
  private initPromise: Promise<DetectionServiceStatus> | null = null;
  private lastError: string | null = null;
  private lastTimestampMs = 0;

  getStatus(): DetectionServiceStatus {
    return {
      detectorReady: this.detector !== null || this.landmarker !== null,
      landmarkerReady: this.landmarker !== null,
      detectorMode: this.detectorMode,
      error: this.lastError,
    };
  }

  async initialize(): Promise<DetectionServiceStatus> {
    if (this.detector || this.landmarker) {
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

      const wasmCandidates = urls.offlineSource
        ? [urls.mediapipeWasmBaseUrl]
        : [...VISION_CONFIG.mediapipe.wasmFallbackUrls];
      const modelCandidates: Array<{ url: string; mode: "full-range" | "short-range" }> =
        urls.offlineSource
          ? [{ url: urls.faceDetectorModelUrl, mode: "full-range" }]
          : [
              { url: urls.faceDetectorModelUrl, mode: "full-range" },
              {
                url: VISION_CONFIG.mediapipe.faceDetectorFallbackUrl,
                mode: "short-range",
              },
            ];
      const delegates: Array<"GPU" | "CPU"> = ["GPU", "CPU"];

      let lastErr: unknown = null;

      for (const wasmUrl of wasmCandidates) {
        let vision;
        try {
          vision = await FilesetResolver.forVisionTasks(wasmUrl);
        } catch (err) {
          lastErr = err;
          continue;
        }

        // Try GPU first, then CPU for detector (full-range first, short-range fallback).
        for (const delegate of delegates) {
          if (!this.detector) {
            for (const candidate of modelCandidates) {
              try {
                this.detector = await FaceDetector.createFromOptions(vision, {
                  baseOptions: {
                    modelAssetPath: candidate.url,
                    delegate,
                  },
                  runningMode: "VIDEO",
                  minDetectionConfidence: VISION_CONFIG.mediapipe.minDetectionConfidence,
                  minSuppressionThreshold: VISION_CONFIG.mediapipe.minSuppressionThreshold,
                });
                this.detectorMode = candidate.mode;
                break;
              } catch (err) {
                lastErr = err;
              }
            }
          }

          if (!this.landmarker) {
            try {
              this.landmarker = await FaceLandmarker.createFromOptions(vision, {
                baseOptions: {
                  modelAssetPath: urls.faceLandmarkerModelUrl,
                  delegate,
                },
                runningMode: "VIDEO",
                numFaces: VISION_CONFIG.mediapipe.maxFaces,
                minFaceDetectionConfidence: 0.42,
                minFacePresenceConfidence: 0.42,
                minTrackingConfidence: 0.42,
                outputFaceBlendshapes: false,
                outputFacialTransformationMatrixes: false,
              });
            } catch (err) {
              lastErr = err;
            }
          }

          if (this.detector && this.landmarker) {
            this.lastError = null;
            return this.getStatus();
          }
        }

        if (this.detector || this.landmarker) {
          if (!this.detector && this.landmarker) {
            this.detectorMode = "landmarker-only";
          }
          this.lastError = null;
          return this.getStatus();
        }
      }

      this.detector = null;
      this.landmarker = null;
      this.detectorMode = null;
      this.lastError =
        lastErr instanceof Error
          ? lastErr.message
          : "MediaPipe FaceDetector initialization failed.";
      return this.getStatus();
    })().finally(() => {
      this.initPromise = null;
    });

    return this.initPromise;
  }

  private landmarksToBBox(
    set: readonly NormalizedPoint[],
    frameW: number,
    frameH: number,
  ): ReturnType<typeof buildBoundingBox> {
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
    // Slight padding so the box frames the forehead/chin naturally like BlazeFace.
    const padX = (maxX - minX) * 0.08;
    const padTop = (maxY - minY) * 0.14;
    const padBottom = (maxY - minY) * 0.05;
    return buildBoundingBox(
      Math.max(0, minX - padX) * frameW,
      Math.max(0, minY - padTop) * frameH,
      (Math.min(1, maxX + padX) - Math.max(0, minX - padX)) * frameW,
      (Math.min(1, maxY + padBottom) - Math.max(0, minY - padTop)) * frameH,
      frameW,
      frameH,
    );
  }

  private landmarksToKeypoints(set: readonly NormalizedPoint[]): NormalizedPoint[] {
    if (set.length < 388) return [];
    const rEye = set[468] ?? set[33];
    const lEye = set[473] ?? set[263];
    const nose = set[1] ?? set[4];
    const mouthL = set[61];
    const mouthR = set[291];
    if (!rEye || !lEye || !nose) return [];
    const mouth =
      mouthL && mouthR ? { x: (mouthL.x + mouthR.x) / 2, y: (mouthL.y + mouthR.y) / 2 } : nose;
    return [{ x: rEye.x, y: rEye.y }, { x: lEye.x, y: lEye.y }, { x: nose.x, y: nose.y }, mouth];
  }

  /**
   * Detects ALL visible faces in the current video frame (independent processing per face).
   * Combines BlazeFace Full-Range with 478-pt FaceLandmarker so angled/distant faces never drop.
   */
  detectVideoFrame(video: HTMLVideoElement, nowMs = performance.now()): RawDetectedFace[] {
    if (!this.detector && !this.landmarker) return [];
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return [];

    // MediaPipe VIDEO mode strictly requires monotonically increasing timestamps.
    const timestampMs = nowMs > this.lastTimestampMs ? nowMs : this.lastTimestampMs + 1;
    this.lastTimestampMs = timestampMs;

    const frameW = video.videoWidth;
    const frameH = video.videoHeight;

    const rawDetections: RawDetectedFace[] = [];
    if (this.detector) {
      try {
        const detections = this.detector.detectForVideo(video, timestampMs).detections ?? [];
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
      } catch {
        // continue to landmarker
      }
    }

    // Run FaceLandmarker independently every frame (supports up to 8 faces with 478-pt mesh).
    let landmarkSets: NormalizedPoint[][] = [];
    if (this.landmarker) {
      try {
        const res = this.landmarker.detectForVideo(video, timestampMs);
        landmarkSets = (res.faceLandmarks ?? []).map((lmList) =>
          lmList.map((pt) => ({ x: pt.x, y: pt.y, z: pt.z })),
        );
      } catch {
        landmarkSets = [];
      }
    }

    const landmarkBoxes = landmarkSets.map((set) => this.landmarksToBBox(set, frameW, frameH));

    // Strict 1:1 greedy IoU matching so nearby faces NEVER share the same 478-pt mesh.
    const pairs: Array<{ detIdx: number; lmIdx: number; iou: number }> = [];
    for (let d = 0; d < rawDetections.length; d++) {
      const det = rawDetections[d]!;
      for (let l = 0; l < landmarkBoxes.length; l++) {
        const lb = landmarkBoxes[l];
        if (!lb) continue;
        const iou = computeIoU(det.bbox, lb);
        if (iou > 0.16) {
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
        // Blend landmarks smoothly if detector box missed slightly.
        const lb = landmarkBoxes[pair.lmIdx];
        if (lb && det.bbox.width > 0 && lb.width > 0) {
          det.bbox = lb;
        }
        usedDet.add(pair.detIdx);
        usedLm.add(pair.lmIdx);
      }
    }

    // Rescue any face caught by FaceLandmarker that BlazeFace missed (side profile / dim / far).
    for (let l = 0; l < landmarkSets.length; l++) {
      if (usedLm.has(l)) continue;
      const lm = landmarkSets[l]!;
      const lb = landmarkBoxes[l]!;
      if (lb.width < 28 || lb.height < 28) continue;
      const overlapsExisting = rawDetections.some((d) => computeIoU(d.bbox, lb) > 0.35);
      if (overlapsExisting) continue;
      rawDetections.push({
        bbox: lb,
        confidence: 0.72,
        keypoints: this.landmarksToKeypoints(lm),
        landmarks: lm,
      });
    }

    return rawDetections.slice(0, VISION_CONFIG.mediapipe.maxFaces);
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
    this.detectorMode = null;
    this.initPromise = null;
    this.lastError = null;
  }
}

export const sharedFaceDetectionService = new FaceDetectionService();
