import { useCallback, useRef } from "react";
import { sharedFaceDetectionService } from "../services/faceDetectionService";
import type { DetectionFrameInput } from "../services/faceTrackingService";
import { estimateHeadPoseFromKeypoints } from "../utils/faceGeometry";
import { evaluateFaceQuality, measureGrayscaleSharpnessAndBrightness } from "../utils/imageQuality";

/**
 * Reusable MediaPipe multi-face detection + per-face image quality evaluator.
 * Reuses a single scratch canvas to avoid per-frame DOM allocations.
 */
export function useFaceDetection() {
  const qualityCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const getQualityCanvas = useCallback((): HTMLCanvasElement | null => {
    if (typeof document === "undefined") return null;
    if (!qualityCanvasRef.current) {
      qualityCanvasRef.current = document.createElement("canvas");
    }
    return qualityCanvasRef.current;
  }, []);

  const initializeDetector = useCallback(async () => {
    return sharedFaceDetectionService.initialize();
  }, []);

  const detectAndScoreFrame = useCallback(
    (
      video: HTMLVideoElement,
      options?: { nowMs?: number; allowAngledPose?: boolean },
    ): DetectionFrameInput[] => {
      const rawFaces = sharedFaceDetectionService.detectVideoFrame(video, options?.nowMs);
      if (rawFaces.length === 0) return [];

      const canvas = getQualityCanvas();
      const ctx = canvas?.getContext("2d", { willReadFrequently: true }) ?? null;
      const sampleSize = 64;

      const results: DetectionFrameInput[] = [];
      for (const face of rawFaces) {
        let sharpnessScore = 0;
        let brightnessScore = 0;

        if (canvas && ctx && face.bbox.width >= 8 && face.bbox.height >= 8) {
          if (canvas.width !== sampleSize) canvas.width = sampleSize;
          if (canvas.height !== sampleSize) canvas.height = sampleSize;
          try {
            ctx.drawImage(
              video,
              face.bbox.x,
              face.bbox.y,
              face.bbox.width,
              face.bbox.height,
              0,
              0,
              sampleSize,
              sampleSize,
            );
            const img = ctx.getImageData(0, 0, sampleSize, sampleSize);
            const measured = measureGrayscaleSharpnessAndBrightness(img);
            sharpnessScore = measured.sharpnessScore;
            brightnessScore = measured.brightnessScore;
          } catch {
            sharpnessScore = 0;
            brightnessScore = 0;
          }
        }

        const pose = estimateHeadPoseFromKeypoints(face.keypoints);
        const quality = evaluateFaceQuality({
          bbox: face.bbox,
          frameWidth: video.videoWidth,
          frameHeight: video.videoHeight,
          detectionConfidence: face.confidence,
          sharpnessScore,
          brightnessScore,
          pose,
          ...(options?.allowAngledPose ? { allowAngledPose: true } : {}),
        });

        const item: DetectionFrameInput = {
          bbox: face.bbox,
          keypoints: face.keypoints,
          quality,
        };
        if (face.landmarks) {
          item.landmarks = face.landmarks;
        }
        results.push(item);
      }

      return results;
    },
    [getQualityCanvas],
  );

  const disposeDetector = useCallback(() => {
    if (qualityCanvasRef.current) {
      qualityCanvasRef.current.width = 0;
      qualityCanvasRef.current.height = 0;
      qualityCanvasRef.current = null;
    }
    sharedFaceDetectionService.dispose();
  }, []);

  return {
    initializeDetector,
    detectAndScoreFrame,
    disposeDetector,
  };
}
