import { VISION_CONFIG } from "../config/vision.config";
import type { FaceBoundingBox, FaceQualityMetrics, HeadPoseEstimate } from "../types/face.types";

/**
 * Computes grayscale luminance mean and Laplacian variance sharpness estimate
 * from an RGBA ImageData buffer without retaining raw pixels.
 */
export function measureGrayscaleSharpnessAndBrightness(imageData: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}): { sharpnessScore: number; brightnessScore: number } {
  const { data, width, height } = imageData;
  if (width < 3 || height < 3 || data.length < width * height * 4) {
    return { sharpnessScore: 0, brightnessScore: 0 };
  }

  const luma = new Float32Array(width * height);
  let brightnessSum = 0;
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    const r = data[p] ?? 0;
    const g = data[p + 1] ?? 0;
    const b = data[p + 2] ?? 0;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = y;
    brightnessSum += y;
  }
  const brightnessScore = brightnessSum / (width * height);

  // Discrete 4-neighbor Laplacian variance for sharpness/blur estimation.
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const center = luma[idx] ?? 0;
      const lap =
        (luma[idx - width] ?? 0) +
        (luma[idx + width] ?? 0) +
        (luma[idx - 1] ?? 0) +
        (luma[idx + 1] ?? 0) -
        4 * center;
      lapSum += lap;
      lapSqSum += lap * lap;
      count += 1;
    }
  }
  if (count === 0) return { sharpnessScore: 0, brightnessScore };
  const mean = lapSum / count;
  const variance = Math.max(0, lapSqSum / count - mean * mean);
  return { sharpnessScore: variance, brightnessScore };
}

export interface EvaluateQualityInput {
  bbox: FaceBoundingBox;
  frameWidth: number;
  frameHeight: number;
  detectionConfidence: number;
  sharpnessScore: number;
  brightnessScore: number;
  pose: HeadPoseEstimate | null;
  /** Relax pose limits when deliberately capturing angled enrollment samples. */
  allowAngledPose?: boolean;
}

export function evaluateFaceQuality(input: EvaluateQualityInput): FaceQualityMetrics {
  const cfg = VISION_CONFIG.quality;
  const reasons: string[] = [];

  const frameArea = Math.max(1, input.frameWidth * input.frameHeight);
  const relativeArea = (input.bbox.width * input.bbox.height) / frameArea;

  if (input.bbox.width < cfg.minBoxWidthPx || input.bbox.height < cfg.minBoxHeightPx) {
    reasons.push("Face is too small or too far from camera");
  }
  if (relativeArea < cfg.minRelativeArea) {
    reasons.push("Face area below minimum threshold");
  }
  if (input.detectionConfidence < cfg.minDetectionConfidence) {
    reasons.push("Low detection confidence");
  }
  if (input.sharpnessScore < cfg.minSharpnessScore) {
    reasons.push("Image appears blurry");
  }
  if (input.brightnessScore < cfg.minBrightness) {
    reasons.push("Lighting is too dark");
  } else if (input.brightnessScore > cfg.maxBrightness) {
    reasons.push("Lighting is overexposed");
  }

  if (input.pose) {
    const yawLimit = input.allowAngledPose ? 52 : cfg.maxYawDeg;
    const pitchLimit = input.allowAngledPose ? 40 : cfg.maxPitchDeg;
    const rollLimit = input.allowAngledPose ? 38 : cfg.maxRollDeg;
    if (Math.abs(input.pose.yawDeg) > yawLimit) {
      reasons.push("Head turned too far sideways");
    }
    if (Math.abs(input.pose.pitchDeg) > pitchLimit) {
      reasons.push("Head tilted too far up or down");
    }
    if (Math.abs(input.pose.rollDeg) > rollLimit) {
      reasons.push("Head tilted too steeply");
    }
  }

  return {
    widthPx: Math.round(input.bbox.width),
    heightPx: Math.round(input.bbox.height),
    relativeArea,
    detectionConfidence: input.detectionConfidence,
    sharpnessScore: input.sharpnessScore,
    brightnessScore: input.brightnessScore,
    pose: input.pose,
    passed: reasons.length === 0,
    reasons,
  };
}
