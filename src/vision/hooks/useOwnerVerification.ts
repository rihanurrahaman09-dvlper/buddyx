import { useCallback, useRef, useState } from "react";
import { VISION_CONFIG } from "../config/vision.config";
import type { TrackedFace } from "../types/face.types";
import type { OwnerVerificationState } from "../types/person.types";

export interface EvaluateOwnerVerificationInput {
  authenticatedSessionValid: boolean;
  cameraEnabled: boolean;
  cameraError: boolean;
  ownerEnrolled: boolean;
  tracks: readonly TrackedFace[];
  previousConsistentFrames: number;
  nowMs?: number;
}

/**
 * Pure owner verification evaluator.
 *
 * ALL 6 conditions MUST pass before `ownerVerified = true`:
 * 1. Face detection quality requirements passed (confirmed 3-of-5)
 * 2. Matched strictly to the enrolled owner profile (Rihan)
 * 3. Strict owner recognition threshold passed (`ownerStrictThreshold`)
 * 4. Liveness verification passed
 * 5. Consistent owner identity across the confirmation window
 * 6. Valid authenticated application session
 *
 * Immediately revokes verification if the owner leaves, liveness fails,
 * or recognition becomes uncertain.
 */
export function evaluateOwnerVerification(
  input: EvaluateOwnerVerificationInput,
): OwnerVerificationState {
  const requiredFrames = VISION_CONFIG.confirmation.ownerStableFrames;
  const nowMs = input.nowMs ?? Date.now();

  if (!input.authenticatedSessionValid) {
    return {
      ownerEnrolled: input.ownerEnrolled,
      ownerPresent: false,
      ownerVerified: false,
      consistentFrames: 0,
      requiredFrames,
      lastVerifiedAt: null,
      lastSimilarity: null,
      livenessPassed: false,
      reason: "Authenticated session required.",
    };
  }

  if (!input.cameraEnabled || input.cameraError) {
    return {
      ownerEnrolled: input.ownerEnrolled,
      ownerPresent: false,
      ownerVerified: false,
      consistentFrames: 0,
      requiredFrames,
      lastVerifiedAt: null,
      lastSimilarity: null,
      livenessPassed: false,
      reason: input.cameraError ? "Camera error — verification revoked." : "Camera is inactive.",
    };
  }

  if (!input.ownerEnrolled) {
    return {
      ownerEnrolled: false,
      ownerPresent: false,
      ownerVerified: false,
      consistentFrames: 0,
      requiredFrames,
      lastVerifiedAt: null,
      lastSimilarity: null,
      livenessPassed: false,
      reason: `Owner profile (${VISION_CONFIG.defaultOwnerName}) is not enrolled yet.`,
    };
  }

  const ownerTrack = input.tracks.find(
    (t) =>
      t.confirmed &&
      t.quality.passed &&
      t.match.state === "HIGH_CONFIDENCE_MATCH" &&
      t.match.isOwner &&
      (t.match.similarity ?? 0) >= VISION_CONFIG.thresholds.ownerStrictThreshold,
  );

  if (!ownerTrack) {
    return {
      ownerEnrolled: true,
      ownerPresent: false,
      ownerVerified: false,
      consistentFrames: 0,
      requiredFrames,
      lastVerifiedAt: null,
      lastSimilarity: null,
      livenessPassed: false,
      reason: "Owner not strictly matched in frame.",
    };
  }

  if (!ownerTrack.liveness.passed) {
    return {
      ownerEnrolled: true,
      ownerPresent: true,
      ownerVerified: false,
      consistentFrames: 0,
      requiredFrames,
      lastVerifiedAt: null,
      lastSimilarity: ownerTrack.match.similarity,
      livenessPassed: false,
      reason: ownerTrack.liveness.reason,
    };
  }

  const consistentFrames = Math.min(requiredFrames, input.previousConsistentFrames + 1);
  const ownerVerified = consistentFrames >= requiredFrames;

  return {
    ownerEnrolled: true,
    ownerPresent: true,
    ownerVerified,
    consistentFrames,
    requiredFrames,
    lastVerifiedAt: ownerVerified ? nowMs : null,
    lastSimilarity: ownerTrack.match.similarity,
    livenessPassed: true,
    reason: ownerVerified
      ? "Owner strictly verified with liveness signals."
      : `Confirming owner stability (${consistentFrames}/${requiredFrames})...`,
  };
}

const INITIAL_STATE: OwnerVerificationState = {
  ownerEnrolled: false,
  ownerPresent: false,
  ownerVerified: false,
  consistentFrames: 0,
  requiredFrames: VISION_CONFIG.confirmation.ownerStableFrames,
  lastVerifiedAt: null,
  lastSimilarity: null,
  livenessPassed: false,
  reason: `Owner profile (${VISION_CONFIG.defaultOwnerName}) is not enrolled yet.`,
};

export function useOwnerVerification() {
  const [verification, setVerification] = useState<OwnerVerificationState>(INITIAL_STATE);
  const consistentFramesRef = useRef(0);

  const stepVerification = useCallback(
    (input: Omit<EvaluateOwnerVerificationInput, "previousConsistentFrames">) => {
      const next = evaluateOwnerVerification({
        ...input,
        previousConsistentFrames: consistentFramesRef.current,
      });
      consistentFramesRef.current = next.consistentFrames;
      setVerification(next);
      return next;
    },
    [],
  );

  const resetVerification = useCallback((ownerEnrolled = false) => {
    consistentFramesRef.current = 0;
    setVerification({
      ...INITIAL_STATE,
      ownerEnrolled,
      reason: ownerEnrolled
        ? "Waiting for owner verification."
        : `Owner profile (${VISION_CONFIG.defaultOwnerName}) is not enrolled yet.`,
    });
  }, []);

  return {
    verification,
    stepVerification,
    resetVerification,
  };
}
