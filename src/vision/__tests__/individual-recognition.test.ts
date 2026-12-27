import { describe, expect, it } from "vitest";
import {
  checkEnrollmentCollision,
  checkEnrollmentSampleConsistency,
  countIncompatibleProfiles,
  evaluateValidationDataset,
  isEmbeddingModelCompatible,
  matchFaceEmbedding,
  scorePersonBalanced,
  shouldLearnAdaptiveSample,
} from "../services/faceMatchingService";
import { FaceTrackingService } from "../services/faceTrackingService";
import {
  buildBoundingBox,
  estimateSimilarityTransform,
  extractCanonicalFivePoints,
  SFACE_CANONICAL_5PT,
} from "../utils/faceGeometry";
import { l2Normalize } from "../utils/cosineSimilarity";
import { VISION_CONFIG } from "../config/vision.config";
import type { FaceMatchResult, FaceQualityMetrics, NormalizedPoint } from "../types/face.types";
import type { PersonProfile } from "../types/person.types";

function makeQuality(passed = true): FaceQualityMetrics {
  return {
    widthPx: passed ? 180 : 32,
    heightPx: passed ? 180 : 32,
    relativeArea: passed ? 0.1 : 0.004,
    detectionConfidence: passed ? 0.92 : 0.35,
    sharpnessScore: passed ? 120 : 8,
    brightnessScore: passed ? 128 : 20,
    pose: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
    passed,
    reasons: passed ? [] : ["Blurry"],
  };
}

function axisVec(axis: number, secondaryAxis = 60, primary = 1): Float32Array {
  const v = new Float32Array(128);
  v[axis] = primary;
  if (primary < 1) {
    v[secondaryAxis] = Math.sqrt(Math.max(0, 1 - primary * primary));
  }
  return l2Normalize(v);
}

function makeProfile(opts: {
  personId: string;
  name: string;
  relationship: string;
  isOwner: boolean;
  vectors: Float32Array[];
  modelVersion?: string;
}): PersonProfile {
  const now = new Date().toISOString();
  const version = opts.modelVersion ?? VISION_CONFIG.embeddingModel.version;
  return {
    personId: opts.personId,
    userId: "user-1",
    name: opts.name,
    relationship: opts.relationship,
    isOwner: opts.isOwner,
    genderHint: "unspecified",
    embeddings: opts.vectors.map((vector, idx) => ({
      id: `emb-${opts.personId}-${idx}`,
      personId: opts.personId,
      vector: l2Normalize(vector),
      modelId: VISION_CONFIG.embeddingModel.id,
      modelVersion: version,
      angle: idx === 0 ? "straight" : "left",
      qualityScore: 100,
      createdAt: now,
    })),
    embeddingCount: opts.vectors.length,
    modelId: VISION_CONFIG.embeddingModel.id,
    modelVersion: version,
    enrolledAt: now,
    consentAt: now,
    updatedAt: now,
  };
}

describe("individual face recognition fixes (alignment, balanced scoring, isolation, collision, validation)", () => {
  it("recovers canonical SFace 112x112 coordinates from rotated/scaled 5-point landmarks", () => {
    const scale = 2.4;
    const angle = (18 * Math.PI) / 180;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const shiftX = 180;
    const shiftY = 120;
    const frameW = 640;
    const frameH = 480;

    // Synthesize a 478-point FaceLandmarker mesh whose 5 canonical points are a rotated+scaled copy of SFACE_CANONICAL_5PT
    const mesh: NormalizedPoint[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
    const toFrameNorm = (pt: readonly [number, number]): NormalizedPoint => {
      const rx = scale * (pt[0] * cosA - pt[1] * sinA) + shiftX;
      const ry = scale * (pt[0] * sinA + pt[1] * cosA) + shiftY;
      return { x: rx / frameW, y: ry / frameH };
    };
    mesh[468] = toFrameNorm(SFACE_CANONICAL_5PT[0]!); // viewer-left iris
    mesh[473] = toFrameNorm(SFACE_CANONICAL_5PT[1]!); // viewer-right iris
    mesh[1] = toFrameNorm(SFACE_CANONICAL_5PT[2]!); // nose tip
    mesh[61] = toFrameNorm(SFACE_CANONICAL_5PT[3]!); // viewer-left mouth corner
    mesh[291] = toFrameNorm(SFACE_CANONICAL_5PT[4]!); // viewer-right mouth corner

    const extracted = extractCanonicalFivePoints(frameW, frameH, [], mesh);
    expect(extracted).not.toBeNull();
    expect(extracted!.mode).toBe("5pt-mesh");

    const xform = estimateSimilarityTransform(extracted!.src, extracted!.dst);
    expect(xform).not.toBeNull();
    for (let i = 0; i < 5; i++) {
      const s = extracted!.src[i]!;
      const d = extracted!.dst[i]!;
      const mappedX = xform!.a * s.x - xform!.b * s.y + xform!.tx;
      const mappedY = xform!.b * s.x + xform!.a * s.y + xform!.ty;
      expect(mappedX).toBeCloseTo(d.x, 2);
      expect(mappedY).toBeCloseTo(d.y, 2);
    }
  });

  it("prevents a 4-sample owner profile from beating a 1-sample brother via noisy outlier max()", () => {
    // Rihan has 4 samples around axis 0, including 1 noisy outlier drifted slightly toward Brother (axis 1)
    const rihan = makeProfile({
      personId: "p-rihan",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      vectors: [
        axisVec(0, 10, 1.0),
        axisVec(0, 11, 0.99),
        axisVec(0, 12, 0.99),
        // Noisy outlier with 0.56 similarity to axis 1 (Brother)
        l2Normalize(
          (() => {
            const v = new Float32Array(128);
            v[0] = 0.82;
            v[1] = 0.57;
            return v;
          })(),
        ),
      ],
    });

    // Brother has only 1 clean sample on axis 1
    const brother = makeProfile({
      personId: "p-brother",
      name: "Brother",
      relationship: "Brother",
      isOwner: false,
      vectors: [axisVec(1, 20, 1.0)],
    });

    // Candidate is Brother with slight pose variation
    const brotherCandidate = axisVec(1, 21, 0.88);
    const rihanScore = scorePersonBalanced(brotherCandidate, rihan)!;
    const brotherScore = scorePersonBalanced(brotherCandidate, brother)!;

    // Balanced scoring suppresses the single noisy outlier inside Rihan's multi-sample profile
    expect(rihanScore.similarity).toBeLessThan(brotherScore.similarity);
    expect(rihanScore.similarity).toBeLessThan(VISION_CONFIG.thresholds.ownerStrictThreshold);

    const match = matchFaceEmbedding(brotherCandidate, [rihan, brother]);
    expect(match.state).toBe("HIGH_CONFIDENCE_MATCH");
    expect(match.personName).toBe("Brother");
    expect(match.isOwner).toBe(false);
  });

  it("rejects incompatible model versions (e.g. legacy 1.0.0 vs 2.0.0-sface-5pt)", () => {
    const legacyRihan = makeProfile({
      personId: "p-rihan-old",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      vectors: [axisVec(0)],
      modelVersion: "1.0.0",
    });

    expect(isEmbeddingModelCompatible(legacyRihan.embeddings[0]!, 128)).toBe(false);
    expect(countIncompatibleProfiles([legacyRihan])).toBe(1);

    const match = matchFaceEmbedding(axisVec(0), [legacyRihan]);
    expect(match.state).toBe("UNKNOWN_PERSON");
    expect(match.personName).toBeNull();
    expect(match.reason).toMatch(/compatible/i);
  });

  it("rejects mixed-person enrollment samples and flags cross-person collision", () => {
    const rihanVec = axisVec(0);
    const brotherVec = axisVec(1);

    // Mixed Rihan + Brother samples during one enrollment fail consistency check
    const mixed = checkEnrollmentSampleConsistency([rihanVec, brotherVec]);
    expect(mixed.ok).toBe(false);

    // Consistent samples from the same person pass
    const consistent = checkEnrollmentSampleConsistency([
      axisVec(0, 10, 0.96),
      axisVec(0, 11, 0.95),
    ]);
    expect(consistent.ok).toBe(true);

    // Enrolling a new profile using Rihan's face triggers collision check
    const rihanProfile = makeProfile({
      personId: "p-rihan",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      vectors: [rihanVec],
    });
    const collision = checkEnrollmentCollision([axisVec(0, 12, 0.95)], [rihanProfile]);
    expect(collision.collision).toBe(true);
    if (collision.collision) {
      expect(collision.closestName).toBe("Rihan");
    }

    // Re-enrolling Rihan (excludePersonId) does NOT self-collide
    const selfReenroll = checkEnrollmentCollision(
      [axisVec(0, 12, 0.95)],
      [rihanProfile],
      "p-rihan",
    );
    expect(selfReenroll.collision).toBe(false);

    // Enrolling Brother with distinct vector does NOT collide
    const distinct = checkEnrollmentCollision([brotherVec], [rihanProfile]);
    expect(distinct.collision).toBe(false);
  });

  it("resets identity on track jump or scale jump so Brother never inherits Rihan's track", () => {
    const tracker = new FaceTrackingService();
    const rihanBox = buildBoundingBox(100, 100, 140, 140, 640, 480);

    tracker.update([{ bbox: rihanBox, keypoints: [], quality: makeQuality(true) }], 1000);
    tracker.update([{ bbox: rihanBox, keypoints: [], quality: makeQuality(true) }], 1125);
    tracker.update([{ bbox: rihanBox, keypoints: [], quality: makeQuality(true) }], 1250);

    const rihanMatch: FaceMatchResult = {
      state: "HIGH_CONFIDENCE_MATCH",
      personId: "p-rihan",
      personName: "Rihan",
      relationship: "Owner",
      isOwner: true,
      similarity: 0.75,
      secondBestSimilarity: null,
      reason: "Strict owner match.",
    };
    tracker.applyMatchResult("FACE-01", rihanMatch, 1250, { skipConsensus: true });
    expect(tracker.getTracks()[0]!.label).toBe("Rihan");

    // Sudden jump / replacement with a far center resets identity and assigns a new trackId
    const farBox = buildBoundingBox(360, 200, 140, 140, 640, 480);
    const afterJump = tracker.update(
      [{ bbox: farBox, keypoints: [], quality: makeQuality(true) }],
      1375,
    );
    expect(afterJump).toHaveLength(1);
    expect(afterJump[0]!.trackId).not.toBe("FACE-01");
    expect(afterJump[0]!.match.personName).toBeNull();
    expect(afterJump[0]!.label).not.toBe("Rihan");

    // Re-seed Rihan on FACE-02 then disappear past maxMissedFrames (4 frames)
    const rihanBox2 = buildBoundingBox(360, 200, 140, 140, 640, 480);
    tracker.update([{ bbox: rihanBox2, keypoints: [], quality: makeQuality(true) }], 1500);
    tracker.update([{ bbox: rihanBox2, keypoints: [], quality: makeQuality(true) }], 1625);
    tracker.applyMatchResult("FACE-02", rihanMatch, 1625, { skipConsensus: true });
    expect(tracker.getTracks()[0]!.label).toBe("Rihan");

    // Empty frames exceed maxMissedFrames (4)
    for (let i = 1; i <= 5; i++) {
      tracker.update([], 1625 + i * 125);
    }

    // Brother walks into the exact same spot
    const brotherWalksIn = tracker.update(
      [{ bbox: rihanBox2, keypoints: [], quality: makeQuality(true) }],
      2400,
    );
    expect(brotherWalksIn).toHaveLength(1);
    expect(brotherWalksIn[0]!.match.personName).toBeNull();
    expect(brotherWalksIn[0]!.label).not.toBe("Rihan");
  });

  it("requires 2-of-3 temporal consensus and outputs Uncertain on conflicting personIds", () => {
    const tracker = new FaceTrackingService();
    const box = buildBoundingBox(100, 100, 140, 140, 640, 480);
    tracker.update([{ bbox: box, keypoints: [], quality: makeQuality(true) }], 1000);
    tracker.update([{ bbox: box, keypoints: [], quality: makeQuality(true) }], 1125);
    tracker.update([{ bbox: box, keypoints: [], quality: makeQuality(true) }], 1250);

    const rihanMatch: FaceMatchResult = {
      state: "HIGH_CONFIDENCE_MATCH",
      personId: "p-rihan",
      personName: "Rihan",
      relationship: "Owner",
      isOwner: true,
      similarity: 0.72,
      secondBestSimilarity: null,
      reason: "Strict owner match.",
    };
    const brotherMatch: FaceMatchResult = {
      state: "HIGH_CONFIDENCE_MATCH",
      personId: "p-brother",
      personName: "Brother",
      relationship: "Brother",
      isOwner: false,
      similarity: 0.65,
      secondBestSimilarity: null,
      reason: "High-confidence identity match.",
    };

    // Frame 1: single frame match -> NOT locked yet (Uncertain)
    tracker.applyMatchResult("FACE-01", rihanMatch, 1300);
    const f1 = tracker.getTracks()[0]!;
    expect(f1.match.state).toBe("UNCERTAIN_MATCH");
    expect(f1.label).toBe("Uncertain");

    // Frame 2: conflicting personId -> MUST remain Uncertain
    tracker.applyMatchResult("FACE-01", brotherMatch, 1400);
    const f2 = tracker.getTracks()[0]!;
    expect(f2.match.state).toBe("UNCERTAIN_MATCH");
    expect(f2.match.personName).toBeNull();
    expect(f2.label).toBe("Uncertain");

    // Frame 3: window is [Rihan, Brother, Brother] -> Rihan still in window -> stays Uncertain
    tracker.applyMatchResult("FACE-01", brotherMatch, 1500);
    const f3 = tracker.getTracks()[0]!;
    expect(f3.match.state).toBe("UNCERTAIN_MATCH");
    expect(f3.label).toBe("Uncertain");

    // Frame 4: window is [Brother, Brother, Brother] -> conflict cleared -> locks cleanly to Brother
    tracker.applyMatchResult("FACE-01", brotherMatch, 1600);
    const f4 = tracker.getTracks()[0]!;
    expect(f4.match.state).toBe("HIGH_CONFIDENCE_MATCH");
    expect(f4.match.personName).toBe("Brother");
    expect(f4.label).toBe("Brother");
  });

  it("computes synthetic Phase 9 validation metrics across Rihan, Brother, Apu, Unknown, and ambiguous pairs", () => {
    const rihan = makeProfile({
      personId: "p-rihan",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      vectors: [axisVec(0, 30, 0.99), axisVec(0, 31, 0.98)],
    });
    const brother = makeProfile({
      personId: "p-brother",
      name: "Brother",
      relationship: "Brother",
      isOwner: false,
      vectors: [axisVec(1, 32, 0.99), axisVec(1, 33, 0.98)],
    });
    const apu = makeProfile({
      personId: "p-apu",
      name: "Apu",
      relationship: "Friend",
      isOwner: false,
      vectors: [axisVec(2, 34, 0.99), axisVec(2, 35, 0.98)],
    });

    // Ambiguous halfway vector between Rihan and Brother (should become UNCERTAIN_MATCH, never collide)
    const ambiguousPair = new Float32Array(128);
    ambiguousPair[0] = 0.62;
    ambiguousPair[1] = 0.61;

    const report = evaluateValidationDataset(
      [rihan, brother, apu],
      [
        { expectedPersonId: "p-rihan", vector: axisVec(0, 40, 0.85) },
        { expectedPersonId: "p-brother", vector: axisVec(1, 41, 0.82) },
        { expectedPersonId: "p-apu", vector: axisVec(2, 42, 0.84) },
        { expectedPersonId: null, vector: axisVec(50) }, // Unknown stranger
        { expectedPersonId: null, vector: l2Normalize(ambiguousPair) }, // Ambiguous -> Uncertain
      ],
    );

    expect(report.totalSamples).toBe(5);
    expect(report.correctIdentifications).toBe(3);
    expect(report.identityCollisions).toBe(0);
    expect(report.falseAcceptances).toBe(0);
    expect(report.unknownRejections).toBe(2);
    expect(report.ambiguousRejections).toBe(1);
    expect(report.correctIdentificationRate).toBe(1);
    expect(report.identityCollisionRate).toBe(0);
    expect(report.unknownRejectionRate).toBe(1);
  });

  it("enforces anti-poisoning and novelty gates for continuous adaptive learning", () => {
    const rihan = makeProfile({
      personId: "p-rihan",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      vectors: [axisVec(0, 10, 0.99), axisVec(0, 11, 0.99)],
    });

    // High confidence, live, sharp, wide margin, novel angle (~0.78 similarity, <= 0.90 duplicate cap) -> LEARN!
    const novelAngle = axisVec(0, 25, 0.78);
    const accept = shouldLearnAdaptiveSample({
      candidate: novelAngle,
      match: {
        state: "HIGH_CONFIDENCE_MATCH",
        personId: "p-rihan",
        personName: "Rihan",
        relationship: "Owner",
        isOwner: true,
        similarity: 0.78,
        secondBestSimilarity: 0.25,
        reason: "Strict owner match.",
      },
      person: rihan,
      livenessPassed: true,
      sharpnessScore: 90,
      sessionLearnedCount: 0,
      lastLearnedAtMs: null,
      nowMs: 100_000,
    });
    expect(accept.learn).toBe(true);

    // Near-duplicate static frame (0.99 similarity) -> skip so gallery stays diverse
    const dupReject = shouldLearnAdaptiveSample({
      candidate: axisVec(0, 10, 0.99),
      match: {
        state: "HIGH_CONFIDENCE_MATCH",
        personId: "p-rihan",
        personName: "Rihan",
        relationship: "Owner",
        isOwner: true,
        similarity: 0.99,
        secondBestSimilarity: 0.2,
        reason: "Strict owner match.",
      },
      person: rihan,
      livenessPassed: true,
      sharpnessScore: 90,
      sessionLearnedCount: 0,
      lastLearnedAtMs: null,
      nowMs: 100_000,
    });
    expect(dupReject.learn).toBe(false);

    // Narrow margin against Brother (0.76 vs 0.68 -> 0.08 < 0.14) -> REJECT so Brother never pollutes Rihan!
    const narrowMarginReject = shouldLearnAdaptiveSample({
      candidate: novelAngle,
      match: {
        state: "HIGH_CONFIDENCE_MATCH",
        personId: "p-rihan",
        personName: "Rihan",
        relationship: "Owner",
        isOwner: true,
        similarity: 0.76,
        secondBestSimilarity: 0.68,
        reason: "Strict owner match.",
      },
      person: rihan,
      livenessPassed: true,
      sharpnessScore: 90,
      sessionLearnedCount: 0,
      lastLearnedAtMs: null,
      nowMs: 100_000,
    });
    expect(narrowMarginReject.learn).toBe(false);

    // Non-live frame -> REJECT
    const nonLiveReject = shouldLearnAdaptiveSample({
      candidate: novelAngle,
      match: {
        state: "HIGH_CONFIDENCE_MATCH",
        personId: "p-rihan",
        personName: "Rihan",
        relationship: "Owner",
        isOwner: true,
        similarity: 0.78,
        secondBestSimilarity: 0.2,
        reason: "Strict owner match.",
      },
      person: rihan,
      livenessPassed: false,
      sharpnessScore: 90,
      sessionLearnedCount: 0,
      lastLearnedAtMs: null,
      nowMs: 100_000,
    });
    expect(nonLiveReject.learn).toBe(false);
  });

  it("refreshes the oldest adaptive lighting slot once gallery reaches 12 while preserving the first 3 baseline samples", () => {
    const now = new Date().toISOString();
    const maxGallery = VISION_CONFIG.adaptiveLearning.maxGallerySize;
    expect(maxGallery).toBe(12);

    const base = makeProfile({
      personId: "p-rihan",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      vectors: [axisVec(0, 10, 0.99), axisVec(0, 11, 0.99), axisVec(0, 12, 0.99)],
    });

    // Fill slots 3..11 with adaptive "lighting" samples; make slot 4 the oldest timestamp
    const extra = Array.from({ length: maxGallery - 3 }, (_, idx) => {
      const slot = idx + 3;
      const createdAt =
        slot === 4
          ? "2026-01-01T00:00:00.000Z"
          : new Date(Date.parse("2026-06-01T00:00:00.000Z") + idx * 60_000).toISOString();
      return {
        id: `emb-adaptive-${slot}`,
        personId: "p-rihan",
        vector: axisVec(0, 13 + idx, 0.97),
        modelId: VISION_CONFIG.embeddingModel.id,
        modelVersion: VISION_CONFIG.embeddingModel.version,
        angle: "lighting" as const,
        qualityScore: 85,
        createdAt,
      };
    });

    const fullProfile: PersonProfile = {
      ...base,
      embeddings: [...base.embeddings, ...extra],
      embeddingCount: maxGallery,
      updatedAt: now,
    };

    // Realistic SFace webcam similarity (~0.62) with sharpness 45 (> minSharpness 38) -> LEARN via replace
    const candidate = axisVec(0, 55, 0.62);
    const decision = shouldLearnAdaptiveSample({
      candidate,
      match: {
        state: "HIGH_CONFIDENCE_MATCH",
        personId: "p-rihan",
        personName: "Rihan",
        relationship: "Owner",
        isOwner: true,
        similarity: 0.62,
        secondBestSimilarity: 0.25,
        reason: "Strict owner match.",
      },
      person: fullProfile,
      livenessPassed: true,
      sharpnessScore: 45,
      sessionLearnedCount: 1,
      lastLearnedAtMs: 100_000 - 15_000,
      nowMs: 100_000,
    });

    expect(decision.learn).toBe(true);
    if (decision.learn) {
      expect(decision.replaceEmbeddingId).toBe("emb-adaptive-4");
      expect(decision.replaceEmbeddingId).not.toBe(fullProfile.embeddings[0]!.id);
      expect(decision.replaceEmbeddingId).not.toBe(fullProfile.embeddings[1]!.id);
      expect(decision.replaceEmbeddingId).not.toBe(fullProfile.embeddings[2]!.id);
    }
  });
});
