import { describe, expect, it } from "vitest";
import {
  computeCentroidEmbedding,
  cosineSimilarity,
  l2Norm,
  l2Normalize,
} from "../utils/cosineSimilarity";
import {
  buildBoundingBox,
  computeCenterDistanceNorm,
  computeEyeAspectRatio,
  computeIoU,
  estimateHeadPoseFromKeypoints,
} from "../utils/faceGeometry";
import { evaluateFaceQuality, measureGrayscaleSharpnessAndBrightness } from "../utils/imageQuality";
import { compareBackgroundSignatures, computeBackgroundSignature } from "../utils/sceneSignature";
import type { NormalizedPoint } from "../types/face.types";

describe("vision math, quality, geometry & sceneSignature", () => {
  it("normalizes vectors and computes accurate cosine similarity", () => {
    const a = l2Normalize([3, 4, 0]);
    expect(l2Norm(a)).toBeCloseTo(1, 5);
    expect(cosineSimilarity(a, a)).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 5);
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBeNull();
    expect(cosineSimilarity([0, 0], [1, 0])).toBeNull();
    expect(cosineSimilarity([NaN, 1], [1, 0])).toBeNull();
  });

  it("computes normalized centroid embedding across multiple samples", () => {
    const centroid = computeCentroidEmbedding([
      [1, 0, 0],
      [0, 1, 0],
    ]);
    expect(centroid).not.toBeNull();
    expect(l2Norm(centroid!)).toBeCloseTo(1, 5);
    expect(cosineSimilarity(centroid!, [1, 1, 0])).toBeCloseTo(1, 5);
    expect(computeCentroidEmbedding([])).toBeNull();
  });

  it("measures flat images as blurry and checkerboard images as sharp", () => {
    const w = 16;
    const h = 16;
    const flat = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      flat[i * 4] = 120;
      flat[i * 4 + 1] = 120;
      flat[i * 4 + 2] = 120;
      flat[i * 4 + 3] = 255;
    }
    const flatScore = measureGrayscaleSharpnessAndBrightness({ data: flat, width: w, height: h });
    expect(flatScore.sharpnessScore).toBeCloseTo(0, 5);
    expect(flatScore.brightnessScore).toBeCloseTo(120, 1);

    const sharp = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = (x + y) % 2 === 0 ? 20 : 230;
        const p = (y * w + x) * 4;
        sharp[p] = v;
        sharp[p + 1] = v;
        sharp[p + 2] = v;
        sharp[p + 3] = 255;
      }
    }
    const sharpScore = measureGrayscaleSharpnessAndBrightness({ data: sharp, width: w, height: h });
    expect(sharpScore.sharpnessScore).toBeGreaterThan(1000);
  });

  it("evaluates face quality gates accurately", () => {
    const goodBox = buildBoundingBox(100, 100, 200, 200, 640, 480);
    const passed = evaluateFaceQuality({
      bbox: goodBox,
      frameWidth: 640,
      frameHeight: 480,
      detectionConfidence: 0.9,
      sharpnessScore: 120,
      brightnessScore: 125,
      pose: { yawDeg: 4, pitchDeg: 2, rollDeg: -3 },
    });
    expect(passed.passed).toBe(true);
    expect(passed.reasons).toHaveLength(0);

    const badBox = buildBoundingBox(10, 10, 30, 30, 640, 480);
    const failed = evaluateFaceQuality({
      bbox: badBox,
      frameWidth: 640,
      frameHeight: 480,
      detectionConfidence: 0.3,
      sharpnessScore: 5,
      brightnessScore: 10,
      pose: { yawDeg: 55, pitchDeg: 50, rollDeg: 45 },
    });
    expect(failed.passed).toBe(false);
    expect(failed.reasons.length).toBeGreaterThanOrEqual(5);
  });

  it("computes bounding box IoU, center distance, head pose, and EAR blink ratio", () => {
    const a = buildBoundingBox(100, 100, 100, 100, 500, 500);
    const b = buildBoundingBox(100, 100, 100, 100, 500, 500);
    const c = buildBoundingBox(350, 350, 100, 100, 500, 500);

    expect(computeIoU(a, b)).toBeCloseTo(1, 5);
    expect(computeIoU(a, c)).toBeCloseTo(0, 5);
    expect(computeCenterDistanceNorm(a, b)).toBeCloseTo(0, 5);
    expect(computeCenterDistanceNorm(a, c)).toBeGreaterThan(0.5);

    const pose = estimateHeadPoseFromKeypoints([
      { x: 0.4, y: 0.4 },
      { x: 0.6, y: 0.4 },
      { x: 0.5, y: 0.52 },
      { x: 0.5, y: 0.62 },
    ]);
    expect(pose).not.toBeNull();
    expect(Math.abs(pose!.rollDeg)).toBeLessThan(1);
    expect(Math.abs(pose!.yawDeg)).toBeLessThan(1);

    const makeLandmarks = (eyeHeight: number): NormalizedPoint[] => {
      const pts: NormalizedPoint[] = Array.from({ length: 400 }, () => ({ x: 0.5, y: 0.5 }));
      // Left eye
      pts[33] = { x: 0.3, y: 0.4 };
      pts[133] = { x: 0.4, y: 0.4 };
      pts[160] = { x: 0.33, y: 0.4 - eyeHeight / 2 };
      pts[158] = { x: 0.37, y: 0.4 - eyeHeight / 2 };
      pts[144] = { x: 0.33, y: 0.4 + eyeHeight / 2 };
      pts[153] = { x: 0.37, y: 0.4 + eyeHeight / 2 };
      // Right eye
      pts[362] = { x: 0.6, y: 0.4 };
      pts[263] = { x: 0.7, y: 0.4 };
      pts[385] = { x: 0.63, y: 0.4 - eyeHeight / 2 };
      pts[387] = { x: 0.67, y: 0.4 - eyeHeight / 2 };
      pts[380] = { x: 0.63, y: 0.4 + eyeHeight / 2 };
      pts[373] = { x: 0.67, y: 0.4 + eyeHeight / 2 };
      return pts;
    };

    const openEar = computeEyeAspectRatio(makeLandmarks(0.032));
    const closedEar = computeEyeAspectRatio(makeLandmarks(0.008));
    expect(openEar!).toBeGreaterThan(0.28);
    expect(closedEar!).toBeLessThan(0.12);
    expect(computeEyeAspectRatio(undefined)).toBeNull();
  });

  it("computes coarse background luminance signatures and detects changes", () => {
    const makeFrame = (value: number) => {
      const data = new Uint8ClampedArray(16 * 12 * 4);
      for (let i = 0; i < 16 * 12; i++) {
        data[i * 4] = value;
        data[i * 4 + 1] = value;
        data[i * 4 + 2] = value;
        data[i * 4 + 3] = 255;
      }
      return { data, width: 16, height: 12 };
    };
    const dark = computeBackgroundSignature(makeFrame(20), 4, 3);
    const dark2 = computeBackgroundSignature(makeFrame(20), 4, 3);
    const bright = computeBackgroundSignature(makeFrame(230), 4, 3);

    expect(dark.hash).toBe(dark2.hash);
    expect(compareBackgroundSignatures(dark, dark2)).toBeCloseTo(0, 5);
    expect(dark.hash).not.toBe(bright.hash);
    expect(compareBackgroundSignatures(dark, bright)).toBeGreaterThan(0.7);
  });
});
