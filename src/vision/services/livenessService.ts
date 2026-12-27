import { VISION_CONFIG } from "../config/vision.config";
import type { FaceBoundingBox, LivenessSignal, NormalizedPoint } from "../types/face.types";
import { computeEyeAspectRatio } from "../utils/faceGeometry";

interface TrackLivenessHistory {
  centers: Array<{ x: number; y: number; ts: number }>;
  earValues: number[];
  sawEyesOpen: boolean;
  sawEyesClosed: boolean;
  blinkDetected: boolean;
  lastPassedAt: number | null;
}

/**
 * Lightweight multi-signal liveness estimator.
 *
 * IMPORTANT HONESTY NOTE:
 * Simple blink transitions, micro-movement, and landmark stability provide an
 * additional confidence signal against static photos — they are NOT production-grade
 * biometric presentation-attack detection (PAD). Never claim bank-grade spoof immunity.
 */
export class LivenessService {
  private history = new Map<string, TrackLivenessHistory>();

  private getOrCreate(trackId: string): TrackLivenessHistory {
    let entry = this.history.get(trackId);
    if (!entry) {
      entry = {
        centers: [],
        earValues: [],
        sawEyesOpen: false,
        sawEyesClosed: false,
        blinkDetected: false,
        lastPassedAt: null,
      };
      this.history.set(trackId, entry);
    }
    return entry;
  }

  evaluate(input: {
    trackId: string;
    bbox: FaceBoundingBox;
    landmarks?: readonly NormalizedPoint[];
    qualityPassed: boolean;
    nowMs?: number;
  }): LivenessSignal {
    const nowMs = input.nowMs ?? Date.now();
    const cfg = VISION_CONFIG.liveness;
    const entry = this.getOrCreate(input.trackId);

    if (!input.qualityPassed) {
      return {
        passed: false,
        confidence: 0,
        blinkDetected: entry.blinkDetected,
        microMovementDetected: false,
        landmarkStable: false,
        framesEvaluated: entry.centers.length,
        reason: "Waiting for acceptable face quality.",
      };
    }

    const cx = input.bbox.normX + input.bbox.normWidth / 2;
    const cy = input.bbox.normY + input.bbox.normHeight / 2;

    const prev = entry.centers[entry.centers.length - 1];
    let jumped = false;
    if (prev) {
      const jump = Math.hypot(cx - prev.x, cy - prev.y);
      if (jump > cfg.maxNaturalJump) {
        jumped = true;
        // Reset suspicious discontinuity (e.g., sudden photo swap or person cut).
        entry.centers = [];
        entry.earValues = [];
        entry.sawEyesOpen = false;
        entry.sawEyesClosed = false;
        entry.blinkDetected = false;
        entry.lastPassedAt = null;
      }
    }

    entry.centers.push({ x: cx, y: cy, ts: nowMs });
    if (entry.centers.length > 16) entry.centers.shift();

    // Eye blink signal when FaceLandmarker 468/478 points are present.
    const ear = computeEyeAspectRatio(input.landmarks);
    if (ear !== null) {
      entry.earValues.push(ear);
      if (entry.earValues.length > 16) entry.earValues.shift();
      if (ear >= cfg.earOpenThreshold) {
        if (entry.sawEyesClosed) {
          entry.blinkDetected = true;
        }
        entry.sawEyesOpen = true;
      } else if (ear <= cfg.earClosedThreshold && entry.sawEyesOpen) {
        entry.sawEyesClosed = true;
      }
    }

    // Natural micro-movement & stability across recent frames.
    let totalMotion = 0;
    let maxStep = 0;
    for (let i = 1; i < entry.centers.length; i++) {
      const a = entry.centers[i - 1]!;
      const b = entry.centers[i]!;
      const step = Math.hypot(b.x - a.x, b.y - a.y);
      totalMotion += step;
      if (step > maxStep) maxStep = step;
    }

    const framesEvaluated = entry.centers.length;
    const microMovementDetected =
      framesEvaluated >= cfg.minFrames && totalMotion >= cfg.minMicroMovement;
    const landmarkStable =
      !jumped && framesEvaluated >= cfg.minFrames && maxStep <= cfg.maxNaturalJump;

    // Require either a confirmed blink OR sustained natural micro-movement + stability.
    const freshPass = entry.blinkDetected || (microMovementDetected && landmarkStable);
    if (freshPass) {
      entry.lastPassedAt = nowMs;
    }

    const stillFresh =
      entry.lastPassedAt !== null && nowMs - entry.lastPassedAt <= cfg.freshnessWindowMs;

    const passed = Boolean(stillFresh && !jumped);
    const confidence = passed
      ? Math.min(1, (entry.blinkDetected ? 0.65 : 0.45) + (microMovementDetected ? 0.35 : 0))
      : Math.min(0.4, (framesEvaluated / cfg.minFrames) * 0.25);

    const reason = jumped
      ? "Sudden position jump detected — re-checking liveness."
      : passed
        ? entry.blinkDetected
          ? "Blink and stability signals passed."
          : "Natural micro-movement and stability signals passed."
        : "Keep facing the camera naturally to confirm liveness.";

    return {
      passed,
      confidence,
      blinkDetected: entry.blinkDetected,
      microMovementDetected,
      landmarkStable,
      framesEvaluated,
      reason,
    };
  }

  clearTrack(trackId: string): void {
    this.history.delete(trackId);
  }

  reset(): void {
    this.history.clear();
  }
}
