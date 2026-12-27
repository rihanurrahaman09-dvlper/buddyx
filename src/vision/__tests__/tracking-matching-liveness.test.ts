import { describe, expect, it } from "vitest";
import { deriveFaceLabel, matchFaceEmbedding } from "../services/faceMatchingService";
import { FaceTrackingService } from "../services/faceTrackingService";
import { GreetingService } from "../services/greetingService";
import { LivenessService } from "../services/livenessService";
import { evaluateOwnerVerification } from "../hooks/useOwnerVerification";
import { buildBoundingBox } from "../utils/faceGeometry";
import { l2Normalize } from "../utils/cosineSimilarity";
import type { FaceQualityMetrics, NormalizedPoint } from "../types/face.types";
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
    reasons: passed ? [] : ["Image appears blurry"],
  };
}

function makeVecWithCosine(base: Float32Array, targetCosine: number): Float32Array {
  // base must be unit vector aligned on axis 0 for simplicity
  const sinPart = Math.sqrt(Math.max(0, 1 - targetCosine * targetCosine));
  const v = new Float32Array(base.length);
  v[0] = base[0]! * targetCosine;
  v[1] = sinPart;
  return l2Normalize(v);
}

function makeProfile(opts: {
  personId: string;
  name: string;
  relationship: string;
  isOwner: boolean;
  vector: Float32Array;
}): PersonProfile {
  const now = new Date().toISOString();
  return {
    personId: opts.personId,
    userId: "user-1",
    name: opts.name,
    relationship: opts.relationship,
    isOwner: opts.isOwner,
    genderHint: "unspecified",
    embeddings: [
      {
        id: `emb-${opts.personId}`,
        personId: opts.personId,
        vector: l2Normalize(opts.vector),
        modelId: "opencv-sface-2021dec",
        modelVersion: "2.0.0-sface-5pt",
        angle: "straight",
        qualityScore: 100,
        createdAt: now,
      },
    ],
    embeddingCount: 1,
    modelId: "opencv-sface-2021dec",
    modelVersion: "2.0.0-sface-5pt",
    enrolledAt: now,
    consentAt: now,
    updatedAt: now,
  };
}

describe("multi-face tracking, calibrated matching, liveness & owner verification", () => {
  it("tracks 3+ simultaneous faces independently with stable FACE-XX IDs", () => {
    const tracker = new FaceTrackingService();
    const box1 = buildBoundingBox(20, 80, 120, 120, 640, 480);
    const box2 = buildBoundingBox(240, 80, 120, 120, 640, 480);
    const box3 = buildBoundingBox(460, 80, 120, 120, 640, 480);

    const frame1 = tracker.update(
      [
        { bbox: box1, keypoints: [], quality: makeQuality(true) },
        { bbox: box2, keypoints: [], quality: makeQuality(true) },
        { bbox: box3, keypoints: [], quality: makeQuality(false) },
      ],
      1000,
    );

    expect(frame1).toHaveLength(3);
    expect(frame1.map((t) => t.trackId)).toEqual(["FACE-01", "FACE-02", "FACE-03"]);
    expect(frame1[0]!.confirmed).toBe(false);

    // Move faces slightly across frames; verify IDs stick and 3-of-5 quality confirmation works.
    const move = (x: number) => buildBoundingBox(x, 82, 120, 120, 640, 480);
    tracker.update(
      [
        { bbox: move(25), keypoints: [], quality: makeQuality(true) },
        { bbox: move(245), keypoints: [], quality: makeQuality(true) },
        { bbox: move(465), keypoints: [], quality: makeQuality(false) },
      ],
      1125,
    );
    const frame3 = tracker.update(
      [
        { bbox: move(30), keypoints: [], quality: makeQuality(true) },
        { bbox: move(250), keypoints: [], quality: makeQuality(true) },
        { bbox: move(470), keypoints: [], quality: makeQuality(false) },
      ],
      1250,
    );

    expect(frame3.map((t) => t.trackId)).toEqual(["FACE-01", "FACE-02", "FACE-03"]);
    expect(frame3[0]!.confirmed).toBe(true);
    expect(frame3[1]!.confirmed).toBe(true);
    // Poor quality face never gets confirmed or auto-labeled Unknown.
    expect(frame3[2]!.confirmed).toBe(false);
    expect(frame3[2]!.displayStatus).toBe("Low image quality");
    expect(frame3[2]!.label).toBe("Low Quality");
  });

  it("handles gray zone, strict owner threshold, unknown, and ambiguous ties", () => {
    const ownerBase = new Float32Array(128);
    ownerBase[0] = 1;
    const apuBase = new Float32Array(128);
    apuBase[2] = 1;

    const rihan = makeProfile({
      personId: "p-rihan",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      vector: ownerBase,
    });
    const apu = makeProfile({
      personId: "p-apu",
      name: "Apu",
      relationship: "Friend",
      isOwner: false,
      vector: apuBase,
    });

    // Strict owner match (>= 0.55)
    const strongOwner = makeVecWithCosine(ownerBase, 0.72);
    const ownerRes = matchFaceEmbedding(strongOwner, [rihan, apu]);
    expect(ownerRes.state).toBe("HIGH_CONFIDENCE_MATCH");
    expect(ownerRes.isOwner).toBe(true);
    expect(ownerRes.personName).toBe("Rihan");
    expect(deriveFaceLabel(true, true, ownerRes)).toBe("Rihan");

    // Gray-zone owner match (0.45 is below strict owner 0.55) -> UNCERTAIN_MATCH, never Rihan
    const grayOwner = makeVecWithCosine(ownerBase, 0.45);
    const grayOwnerRes = matchFaceEmbedding(grayOwner, [rihan, apu]);
    expect(grayOwnerRes.state).toBe("UNCERTAIN_MATCH");
    expect(grayOwnerRes.isOwner).toBe(false);
    expect(grayOwnerRes.personName).toBeNull();
    expect(deriveFaceLabel(true, true, grayOwnerRes)).toBe("Uncertain");

    // Non-owner gray zone [0.363, 0.48) -> UNCERTAIN_MATCH
    const apuGray = new Float32Array(128);
    apuGray[2] = 0.42;
    apuGray[3] = Math.sqrt(1 - 0.42 * 0.42);
    const grayApuRes = matchFaceEmbedding(apuGray, [rihan, apu]);
    expect(grayApuRes.state).toBe("UNCERTAIN_MATCH");
    expect(grayApuRes.personName).toBeNull();

    // Strong non-owner match (>= 0.48)
    const apuStrong = new Float32Array(128);
    apuStrong[2] = 0.65;
    apuStrong[3] = Math.sqrt(1 - 0.65 * 0.65);
    const strongApuRes = matchFaceEmbedding(apuStrong, [rihan, apu]);
    expect(strongApuRes.state).toBe("HIGH_CONFIDENCE_MATCH");
    expect(strongApuRes.isOwner).toBe(false);
    expect(strongApuRes.personName).toBe("Apu");

    // Unknown below 0.363
    const unknownVec = new Float32Array(128);
    unknownVec[10] = 1;
    const unkRes = matchFaceEmbedding(unknownVec, [rihan, apu]);
    expect(unkRes.state).toBe("UNKNOWN_PERSON");
    expect(deriveFaceLabel(true, true, unkRes)).toBe("Unknown");

    // Ambiguous tie within margin (0.08)
    const tieVec = new Float32Array(128);
    tieVec[0] = 0.61;
    tieVec[2] = 0.6;
    const tieRes = matchFaceEmbedding(l2Normalize(tieVec), [rihan, apu]);
    expect(tieRes.state).toBe("UNCERTAIN_MATCH");
  });

  it("requires micro-movement or blink for liveness and resets on sudden jump", () => {
    const liveness = new LivenessService();

    // Static frozen box -> fails closed (no micro-movement, no blink)
    const staticBox = buildBoundingBox(100, 100, 150, 150, 640, 480);
    for (let i = 0; i < 5; i++) {
      const res = liveness.evaluate({
        trackId: "FACE-01",
        bbox: staticBox,
        qualityPassed: true,
        nowMs: 1000 + i * 150,
      });
      expect(res.passed).toBe(false);
    }

    // Subtle natural micro-movement passes
    const moving1 = buildBoundingBox(100, 100, 150, 150, 640, 480);
    const moving2 = buildBoundingBox(103, 101, 150, 150, 640, 480);
    const moving3 = buildBoundingBox(101, 104, 150, 150, 640, 480);
    liveness.evaluate({ trackId: "FACE-02", bbox: moving1, qualityPassed: true, nowMs: 1000 });
    liveness.evaluate({ trackId: "FACE-02", bbox: moving2, qualityPassed: true, nowMs: 1150 });
    const passedMove = liveness.evaluate({
      trackId: "FACE-02",
      bbox: moving3,
      qualityPassed: true,
      nowMs: 1300,
    });
    expect(passedMove.passed).toBe(true);

    // Sudden jump resets liveness immediately
    const jumpedBox = buildBoundingBox(400, 300, 150, 150, 640, 480);
    const afterJump = liveness.evaluate({
      trackId: "FACE-02",
      bbox: jumpedBox,
      qualityPassed: true,
      nowMs: 1450,
    });
    expect(afterJump.passed).toBe(false);

    // Blink transition via EAR landmarks passes
    const makeEarLandmarks = (h: number): NormalizedPoint[] => {
      const pts: NormalizedPoint[] = Array.from({ length: 400 }, () => ({ x: 0.5, y: 0.5 }));
      pts[33] = { x: 0.3, y: 0.4 };
      pts[133] = { x: 0.4, y: 0.4 };
      pts[160] = { x: 0.33, y: 0.4 - h / 2 };
      pts[158] = { x: 0.37, y: 0.4 - h / 2 };
      pts[144] = { x: 0.33, y: 0.4 + h / 2 };
      pts[153] = { x: 0.37, y: 0.4 + h / 2 };
      pts[362] = { x: 0.6, y: 0.4 };
      pts[263] = { x: 0.7, y: 0.4 };
      pts[385] = { x: 0.63, y: 0.4 - h / 2 };
      pts[387] = { x: 0.67, y: 0.4 - h / 2 };
      pts[380] = { x: 0.63, y: 0.4 + h / 2 };
      pts[373] = { x: 0.67, y: 0.4 + h / 2 };
      return pts;
    };
    liveness.evaluate({
      trackId: "FACE-03",
      bbox: staticBox,
      landmarks: makeEarLandmarks(0.032),
      qualityPassed: true,
      nowMs: 1000,
    });
    liveness.evaluate({
      trackId: "FACE-03",
      bbox: staticBox,
      landmarks: makeEarLandmarks(0.006),
      qualityPassed: true,
      nowMs: 1150,
    });
    const blinked = liveness.evaluate({
      trackId: "FACE-03",
      bbox: staticBox,
      landmarks: makeEarLandmarks(0.032),
      qualityPassed: true,
      nowMs: 1300,
    });
    expect(blinked.blinkDetected).toBe(true);
    expect(blinked.passed).toBe(true);
  });

  it("enforces all 6 owner verification conditions and revokes on departure", () => {
    const tracker = new FaceTrackingService();
    const box = buildBoundingBox(100, 100, 160, 160, 640, 480);
    // Confirm 3-of-5 quality
    tracker.update([{ bbox: box, keypoints: [], quality: makeQuality(true) }], 1000);
    tracker.update([{ bbox: box, keypoints: [], quality: makeQuality(true) }], 1100);
    tracker.update([{ bbox: box, keypoints: [], quality: makeQuality(true) }], 1200);
    tracker.applyMatchResult(
      "FACE-01",
      {
        state: "HIGH_CONFIDENCE_MATCH",
        personId: "p-rihan",
        personName: "Rihan",
        relationship: "Owner",
        isOwner: true,
        similarity: 0.72,
        secondBestSimilarity: null,
        reason: "Strict owner match.",
      },
      1250,
      { skipConsensus: true },
    );

    // Without liveness -> never verified
    tracker.applyLivenessResult("FACE-01", {
      passed: false,
      confidence: 0.1,
      blinkDetected: false,
      microMovementDetected: false,
      landmarkStable: true,
      framesEvaluated: 2,
      reason: "Awaiting liveness.",
    });
    const noLive = evaluateOwnerVerification({
      authenticatedSessionValid: true,
      cameraEnabled: true,
      cameraError: false,
      ownerEnrolled: true,
      tracks: tracker.getTracks(),
      previousConsistentFrames: 2,
    });
    expect(noLive.ownerVerified).toBe(false);

    // With liveness across 3 consecutive frames -> verified
    tracker.applyLivenessResult("FACE-01", {
      passed: true,
      confidence: 0.85,
      blinkDetected: true,
      microMovementDetected: true,
      landmarkStable: true,
      framesEvaluated: 5,
      reason: "OK",
    });
    const s1 = evaluateOwnerVerification({
      authenticatedSessionValid: true,
      cameraEnabled: true,
      cameraError: false,
      ownerEnrolled: true,
      tracks: tracker.getTracks(),
      previousConsistentFrames: 0,
    });
    expect(s1.ownerVerified).toBe(false);
    const s2 = evaluateOwnerVerification({
      authenticatedSessionValid: true,
      cameraEnabled: true,
      cameraError: false,
      ownerEnrolled: true,
      tracks: tracker.getTracks(),
      previousConsistentFrames: s1.consistentFrames,
    });
    const s3 = evaluateOwnerVerification({
      authenticatedSessionValid: true,
      cameraEnabled: true,
      cameraError: false,
      ownerEnrolled: true,
      tracks: tracker.getTracks(),
      previousConsistentFrames: s2.consistentFrames,
    });
    expect(s3.ownerVerified).toBe(true);

    // Owner leaves frame -> immediately revoked
    const gone = evaluateOwnerVerification({
      authenticatedSessionValid: true,
      cameraEnabled: true,
      cameraError: false,
      ownerEnrolled: true,
      tracks: [],
      previousConsistentFrames: s3.consistentFrames,
    });
    expect(gone.ownerVerified).toBe(false);
    expect(gone.consistentFrames).toBe(0);
  });

  it("applies 60-second per-person greeting cooldown", () => {
    const greetings = new GreetingService(60_000);
    const first = greetings.evaluatePresence(
      [{ personId: "p-rihan", name: "Rihan", isOwner: true }],
      1000,
    );
    expect(first).toHaveLength(1);
    expect(first[0]!.message).toContain("Rihan");

    // Still present -> no duplicate greeting
    expect(
      greetings.evaluatePresence([{ personId: "p-rihan", name: "Rihan", isOwner: true }], 5000),
    ).toHaveLength(0);

    // Leaves and returns within 60s -> still suppressed by cooldown
    greetings.evaluatePresence([], 6000);
    expect(
      greetings.evaluatePresence([{ personId: "p-rihan", name: "Rihan", isOwner: true }], 10_000),
    ).toHaveLength(0);

    // Returns after 60s cooldown -> greets again
    greetings.evaluatePresence([], 62_000);
    const again = greetings.evaluatePresence(
      [{ personId: "p-rihan", name: "Rihan", isOwner: true }],
      65_000,
    );
    expect(again).toHaveLength(1);
  });
});
