import { VISION_CONFIG } from "../config/vision.config";
import type { FaceMatchResult } from "../types/face.types";
import type { PersonProfile } from "../types/person.types";
import { computeCentroidEmbedding, cosineSimilarity } from "../utils/cosineSimilarity";

export interface MatchThresholds {
  uncertainThreshold: number;
  matchThreshold: number;
  ownerStrictThreshold: number;
  ambiguityMargin: number;
}

export interface ModelCompatibility {
  modelId: string;
  modelVersion: string;
}

export interface PersonScoreBreakdown {
  person: PersonProfile;
  similarity: number;
  centroidSimilarity: number | null;
  sampleMeanTopSimilarity: number;
  compatibleEmbeddingCount: number;
}

const DEFAULT_MODEL_COMPAT: ModelCompatibility = {
  modelId: VISION_CONFIG.embeddingModel.id,
  modelVersion: VISION_CONFIG.embeddingModel.version,
};

/**
 * Checks whether an embedding record was produced by the exact active model and
 * preprocessing version. Incompatible embeddings MUST NEVER be compared.
 */
export function isEmbeddingModelCompatible(
  record: { modelId: string; modelVersion: string; vector: Float32Array },
  candidateLength: number,
  expectedModel: ModelCompatibility = DEFAULT_MODEL_COMPAT,
): boolean {
  return (
    record.vector.length === candidateLength &&
    record.modelId === expectedModel.modelId &&
    record.modelVersion === expectedModel.modelVersion
  );
}

/**
 * Counts how many enrolled profiles contain NO embeddings compatible with the active model.
 */
export function countIncompatibleProfiles(
  enrolledPeople: readonly PersonProfile[],
  expectedModel: ModelCompatibility = DEFAULT_MODEL_COMPAT,
  expectedDim = VISION_CONFIG.embeddingModel.dimension,
): number {
  let count = 0;
  for (const person of enrolledPeople) {
    const hasCompatible = person.embeddings.some((r) =>
      isEmbeddingModelCompatible(r, expectedDim, expectedModel),
    );
    if (!hasCompatible) count += 1;
  }
  return count;
}

/**
 * Balanced similarity score between a candidate embedding and one enrolled person.
 *
 * WHY NOT `Math.max(allSamples, centroid)`?
 * Using pure max() gives a person with 4-5 samples (e.g., owner) far more chances to
 * produce a lucky high similarity against a similar-looking relative (e.g., brother) who
 * has fewer samples, and lets one noisy/blurry sample hijack matches.
 *
 * Instead, for multi-sample profiles we blend the L2-normalized centroid cosine with
 * the mean of the top-2 closest sample cosines (capped conservatively so adding extra
 * angles improves stability without inflating false-accept rates).
 */
export function scorePersonBalanced(
  candidate: Float32Array,
  person: PersonProfile,
  expectedModel: ModelCompatibility = DEFAULT_MODEL_COMPAT,
): PersonScoreBreakdown | null {
  const vectors: Float32Array[] = [];
  const sampleSims: number[] = [];

  for (const record of person.embeddings) {
    if (!isEmbeddingModelCompatible(record, candidate.length, expectedModel)) continue;
    const sim = cosineSimilarity(candidate, record.vector);
    if (sim === null) continue;
    vectors.push(record.vector);
    sampleSims.push(sim);
  }

  if (sampleSims.length === 0) return null;

  sampleSims.sort((a, b) => b - a);
  if (sampleSims.length === 1) {
    const single = sampleSims[0]!;
    return {
      person,
      similarity: single,
      centroidSimilarity: single,
      sampleMeanTopSimilarity: single,
      compatibleEmbeddingCount: 1,
    };
  }

  const centroid = computeCentroidEmbedding(vectors);
  const centroidSim = centroid ? cosineSimilarity(candidate, centroid) : null;
  const top2Mean = (sampleSims[0]! + sampleSims[1]!) / 2;

  // Conservative blend favoring the stable centroid while still accounting for valid pose variation.
  const blended =
    centroidSim !== null ? Math.min(top2Mean, centroidSim * 0.6 + top2Mean * 0.4) : top2Mean;

  return {
    person,
    similarity: blended,
    centroidSimilarity: centroidSim,
    sampleMeanTopSimilarity: top2Mean,
    compatibleEmbeddingCount: vectors.length,
  };
}

/**
 * Matches a single face embedding independently against ALL enrolled people.
 *
 * Guarantees:
 * - Never assumes the first/largest/center/owner face is Rihan.
 * - Never compares incompatible model/preprocessing versions.
 * - Never forces a low-confidence, gray-zone, or ambiguous match to any name.
 * - Always rejects close runner-up scores within `ambiguityMargin` as UNCERTAIN_MATCH.
 */
export function matchFaceEmbedding(
  candidate: Float32Array | null,
  enrolledPeople: readonly PersonProfile[],
  thresholds: MatchThresholds = VISION_CONFIG.thresholds,
  expectedModel: ModelCompatibility = DEFAULT_MODEL_COMPAT,
): FaceMatchResult {
  if (!candidate || candidate.length === 0) {
    return {
      state: "LOW_QUALITY_FACE",
      personId: null,
      personName: null,
      relationship: null,
      isOwner: false,
      similarity: null,
      secondBestSimilarity: null,
      reason: "No valid face embedding available.",
    };
  }

  if (enrolledPeople.length === 0) {
    return {
      state: "UNKNOWN_PERSON",
      personId: null,
      personName: null,
      relationship: null,
      isOwner: false,
      similarity: null,
      secondBestSimilarity: null,
      reason: "No enrolled face profiles yet.",
    };
  }

  const scored: PersonScoreBreakdown[] = [];
  for (const person of enrolledPeople) {
    const breakdown = scorePersonBalanced(candidate, person, expectedModel);
    if (breakdown !== null) {
      scored.push(breakdown);
    }
  }

  if (scored.length === 0) {
    return {
      state: "UNKNOWN_PERSON",
      personId: null,
      personName: null,
      relationship: null,
      isOwner: false,
      similarity: null,
      secondBestSimilarity: null,
      reason: "No compatible model embeddings found — re-enrollment required.",
    };
  }

  scored.sort((a, b) => b.similarity - a.similarity);
  const top = scored[0]!;
  const second = scored[1] ?? null;

  // Below uncertain floor -> Unknown person.
  if (top.similarity < thresholds.uncertainThreshold) {
    return {
      state: "UNKNOWN_PERSON",
      personId: null,
      personName: null,
      relationship: null,
      isOwner: false,
      similarity: top.similarity,
      secondBestSimilarity: second?.similarity ?? null,
      reason: "Similarity below recognition threshold.",
    };
  }

  // Ambiguous margin between top two different enrolled people -> Uncertain.
  if (second && top.similarity - second.similarity < thresholds.ambiguityMargin) {
    return {
      state: "UNCERTAIN_MATCH",
      personId: null,
      personName: null,
      relationship: null,
      isOwner: false,
      similarity: top.similarity,
      secondBestSimilarity: second.similarity,
      reason: `Ambiguous match between ${top.person.name} and ${second.person.name} (margin ${(top.similarity - second.similarity).toFixed(3)} < ${thresholds.ambiguityMargin.toFixed(2)}).`,
    };
  }

  // Strict threshold required for owner identity (Rihan).
  if (top.person.isOwner) {
    if (top.similarity >= thresholds.ownerStrictThreshold) {
      return {
        state: "HIGH_CONFIDENCE_MATCH",
        personId: top.person.personId,
        personName: top.person.name,
        relationship: top.person.relationship,
        isOwner: true,
        similarity: top.similarity,
        secondBestSimilarity: second?.similarity ?? null,
        reason: "Strict owner match passed.",
      };
    }
    return {
      state: "UNCERTAIN_MATCH",
      personId: null,
      personName: null,
      relationship: null,
      isOwner: false,
      similarity: top.similarity,
      secondBestSimilarity: second?.similarity ?? null,
      reason: "Owner similarity fell in gray zone — strict threshold not met.",
    };
  }

  // Non-owner gray zone [uncertainThreshold, matchThreshold).
  if (top.similarity < thresholds.matchThreshold) {
    return {
      state: "UNCERTAIN_MATCH",
      personId: null,
      personName: null,
      relationship: null,
      isOwner: false,
      similarity: top.similarity,
      secondBestSimilarity: second?.similarity ?? null,
      reason: "Similarity fell in gray zone — not confident enough to assign a name.",
    };
  }

  return {
    state: "HIGH_CONFIDENCE_MATCH",
    personId: top.person.personId,
    personName: top.person.name,
    relationship: top.person.relationship,
    isOwner: false,
    similarity: top.similarity,
    secondBestSimilarity: second?.similarity ?? null,
    reason: "High-confidence identity match.",
  };
}

/**
 * Verifies that multiple captured samples during a single person's enrollment
 * actually belong to the same face (prevents accidentally mixing Rihan + Brother samples).
 */
export function checkEnrollmentSampleConsistency(
  vectors: readonly Float32Array[],
  minPairwiseCosine = VISION_CONFIG.thresholds.enrollmentConsistencyMin,
): { ok: true; minSimilarity: number } | { ok: false; minSimilarity: number; reason: string } {
  if (vectors.length <= 1) {
    return { ok: true, minSimilarity: 1 };
  }
  let minSim = 1;
  for (let i = 0; i < vectors.length; i++) {
    for (let j = i + 1; j < vectors.length; j++) {
      const sim = cosineSimilarity(vectors[i]!, vectors[j]!);
      if (sim === null) {
        return {
          ok: false,
          minSimilarity: 0,
          reason: "Invalid or mismatched embedding sample dimensions.",
        };
      }
      if (sim < minSim) minSim = sim;
    }
  }
  if (minSim < minPairwiseCosine) {
    return {
      ok: false,
      minSimilarity: minSim,
      reason: `Captured samples do not look consistent (min similarity ${minSim.toFixed(2)} < ${minPairwiseCosine.toFixed(2)}). Make sure only one person is in front of the camera and retake.`,
    };
  }
  return { ok: true, minSimilarity: minSim };
}

/**
 * Detects whether a new person's enrollment centroid collides too closely with an
 * already-enrolled DIFFERENT person (e.g., enrolling Brother while standing next to Rihan).
 */
export function checkEnrollmentCollision(
  candidateVectors: readonly Float32Array[],
  existingPeople: readonly PersonProfile[],
  excludePersonId?: string | null,
  collisionThreshold = VISION_CONFIG.thresholds.enrollmentCollisionThreshold,
  expectedModel: ModelCompatibility = DEFAULT_MODEL_COMPAT,
):
  | { collision: false; closestName: string | null; closestSimilarity: number | null }
  | {
      collision: true;
      closestPersonId: string;
      closestName: string;
      closestSimilarity: number;
      reason: string;
    } {
  const centroid = computeCentroidEmbedding(candidateVectors);
  if (!centroid) {
    return { collision: false, closestName: null, closestSimilarity: null };
  }

  let best: PersonScoreBreakdown | null = null;
  for (const person of existingPeople) {
    if (excludePersonId && person.personId === excludePersonId) continue;
    const score = scorePersonBalanced(centroid, person, expectedModel);
    if (score && (!best || score.similarity > best.similarity)) {
      best = score;
    }
  }

  if (!best) {
    return { collision: false, closestName: null, closestSimilarity: null };
  }

  if (best.similarity >= collisionThreshold) {
    return {
      collision: true,
      closestPersonId: best.person.personId,
      closestName: best.person.name,
      closestSimilarity: best.similarity,
      reason: `This face matches existing profile "${best.person.name}" too closely (similarity ${best.similarity.toFixed(2)}). Ensure the right person is in frame or re-enroll "${best.person.name}" instead.`,
    };
  }

  return {
    collision: false,
    closestName: best.person.name,
    closestSimilarity: best.similarity,
  };
}

export interface ValidationSampleInput {
  /** Expected ground-truth personId, or null if the person is NOT enrolled (Unknown). */
  expectedPersonId: string | null;
  vector: Float32Array;
}

export interface ValidationMetricsReport {
  totalSamples: number;
  knownSamples: number;
  unknownSamples: number;
  correctIdentifications: number;
  falseAcceptances: number;
  falseRejections: number;
  unknownRejections: number;
  identityCollisions: number;
  ambiguousRejections: number;
  correctIdentificationRate: number;
  falseAcceptanceRate: number;
  falseRejectionRate: number;
  unknownRejectionRate: number;
  identityCollisionRate: number;
  ambiguousRejectionRate: number;
}

/**
 * Pure real-world validation harness evaluator (Phase 9).
 * Computes exact identification, false acceptance, false rejection, unknown rejection,
 * identity collision, and ambiguous-match rejection rates from held-out samples.
 */
export function evaluateValidationDataset(
  enrolledPeople: readonly PersonProfile[],
  validationSamples: readonly ValidationSampleInput[],
  thresholds: MatchThresholds = VISION_CONFIG.thresholds,
  expectedModel: ModelCompatibility = DEFAULT_MODEL_COMPAT,
): ValidationMetricsReport {
  let knownSamples = 0;
  let unknownSamples = 0;
  let correctIdentifications = 0;
  let falseAcceptances = 0;
  let falseRejections = 0;
  let unknownRejections = 0;
  let identityCollisions = 0;
  let ambiguousRejections = 0;

  for (const sample of validationSamples) {
    const res = matchFaceEmbedding(sample.vector, enrolledPeople, thresholds, expectedModel);
    if (sample.expectedPersonId === null) {
      unknownSamples += 1;
      if (res.state === "HIGH_CONFIDENCE_MATCH") {
        falseAcceptances += 1;
      } else {
        unknownRejections += 1;
        if (res.state === "UNCERTAIN_MATCH") ambiguousRejections += 1;
      }
    } else {
      knownSamples += 1;
      if (res.state === "HIGH_CONFIDENCE_MATCH") {
        if (res.personId === sample.expectedPersonId) {
          correctIdentifications += 1;
        } else {
          // Critical error: one enrolled person was misidentified as a DIFFERENT enrolled person.
          identityCollisions += 1;
          falseAcceptances += 1;
        }
      } else {
        falseRejections += 1;
        if (res.state === "UNCERTAIN_MATCH") ambiguousRejections += 1;
      }
    }
  }

  const total = validationSamples.length;
  return {
    totalSamples: total,
    knownSamples,
    unknownSamples,
    correctIdentifications,
    falseAcceptances,
    falseRejections,
    unknownRejections,
    identityCollisions,
    ambiguousRejections,
    correctIdentificationRate: knownSamples > 0 ? correctIdentifications / knownSamples : 0,
    falseAcceptanceRate: total > 0 ? falseAcceptances / total : 0,
    falseRejectionRate: knownSamples > 0 ? falseRejections / knownSamples : 0,
    unknownRejectionRate: unknownSamples > 0 ? unknownRejections / unknownSamples : 0,
    identityCollisionRate: knownSamples > 0 ? identityCollisions / knownSamples : 0,
    ambiguousRejectionRate: total > 0 ? ambiguousRejections / total : 0,
  };
}

export interface AdaptiveLearningInput {
  candidate: Float32Array;
  match: FaceMatchResult;
  person: PersonProfile;
  livenessPassed: boolean;
  sharpnessScore: number;
  sessionLearnedCount: number;
  lastLearnedAtMs: number | null;
  nowMs: number;
  expectedModel?: ModelCompatibility;
}

export type AdaptiveLearningDecision =
  { learn: true; reason: string; replaceEmbeddingId?: string } | { learn: false; reason: string };

/**
 * Decides whether a live frame is safe and informative enough to permanently enrich
 * an already-enrolled person's gallery across new angles, lighting, and movements.
 *
 * Anti-poisoning guarantees:
 * - Never learns from unknown, uncertain, non-live, or blurry faces.
 * - Requires high confidence AND wide margin over runner-up so relatives never cross-contaminate.
 * - Requires novelty (not a near-duplicate) AND centroid consistency (prevents identity drift).
 * - When gallery reaches `maxGallerySize`, keeps the core baseline samples intact and refreshes
 *   the oldest adaptive (`angle === "lighting"`) slot so recognition keeps improving forever.
 */
export function shouldLearnAdaptiveSample(input: AdaptiveLearningInput): AdaptiveLearningDecision {
  const cfg = VISION_CONFIG.adaptiveLearning;
  if (!cfg.enabled) return { learn: false, reason: "Adaptive learning disabled." };
  if (input.match.state !== "HIGH_CONFIDENCE_MATCH" || !input.match.personId) {
    return { learn: false, reason: "Match is not high confidence." };
  }
  if (input.match.personId !== input.person.personId) {
    return { learn: false, reason: "Match person mismatch." };
  }
  if (!input.livenessPassed) {
    return { learn: false, reason: "Liveness signal not passed." };
  }
  if (input.sharpnessScore < cfg.minSharpness) {
    return { learn: false, reason: "Face crop sharpness below adaptive threshold." };
  }
  if (input.sessionLearnedCount >= cfg.maxPerSession) {
    return { learn: false, reason: "Per-session adaptive learning cap reached." };
  }
  if (
    input.lastLearnedAtMs !== null &&
    input.nowMs - input.lastLearnedAtMs < cfg.perPersonCooldownMs
  ) {
    return { learn: false, reason: "Adaptive learning cooldown active." };
  }

  const expectedModel = input.expectedModel ?? DEFAULT_MODEL_COMPAT;
  const compatibleRecords = input.person.embeddings.filter((r) =>
    isEmbeddingModelCompatible(r, input.candidate.length, expectedModel),
  );
  const compatibleVectors = compatibleRecords.map((r) => r.vector);

  if (compatibleVectors.length === 0) {
    return { learn: false, reason: "No compatible baseline embeddings." };
  }

  const minSim = input.person.isOwner ? cfg.minOwnerSimilarity : cfg.minNonOwnerSimilarity;
  const sim = input.match.similarity ?? 0;
  if (sim < minSim) {
    return { learn: false, reason: `Similarity ${sim.toFixed(2)} below learning floor ${minSim}.` };
  }

  if (input.match.secondBestSimilarity !== null) {
    const margin = sim - input.match.secondBestSimilarity;
    if (margin < cfg.minMargin) {
      return { learn: false, reason: `Runner-up margin ${margin.toFixed(2)} too narrow.` };
    }
  }

  const centroid = computeCentroidEmbedding(compatibleVectors);
  const centroidSim = centroid ? (cosineSimilarity(input.candidate, centroid) ?? 0) : 0;
  if (centroidSim < cfg.minCentroidSimilarity) {
    return { learn: false, reason: "Candidate drifts too far from person centroid." };
  }

  let closestExisting = -1;
  for (const vec of compatibleVectors) {
    const s = cosineSimilarity(input.candidate, vec);
    if (s !== null && s > closestExisting) closestExisting = s;
  }
  if (closestExisting > cfg.maxDuplicateSimilarity) {
    return { learn: false, reason: "Candidate is too similar to an existing sample." };
  }

  // If gallery is full, preserve core enrollment samples and replace oldest adaptive slot.
  let replaceEmbeddingId: string | undefined;
  if (compatibleVectors.length >= cfg.maxGallerySize) {
    const adaptiveCandidates = compatibleRecords
      .slice(3)
      .filter((r) => r.angle === "lighting")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const oldest = adaptiveCandidates[0];
    if (!oldest) {
      return { learn: false, reason: "Person gallery reached max baseline diversity size." };
    }
    replaceEmbeddingId = oldest.id;
  }

  return {
    learn: true,
    ...(replaceEmbeddingId ? { replaceEmbeddingId } : {}),
    reason: replaceEmbeddingId
      ? `Refreshed adaptive movement sample (sim ${sim.toFixed(2)}, novelty ${(1 - closestExisting).toFixed(2)}).`
      : `New movement/angle captured (sim ${sim.toFixed(2)}, novelty ${(1 - closestExisting).toFixed(2)}).`,
  };
}

export function deriveFaceLabel(
  confirmed: boolean,
  qualityPassed: boolean,
  match: FaceMatchResult,
): string {
  if (match.state === "MODEL_UNAVAILABLE") return "Model Unavailable";
  if (!qualityPassed && !confirmed) return "Low Quality";
  if (!confirmed) return "Detecting...";
  if (match.state === "HIGH_CONFIDENCE_MATCH" && match.personName) {
    return match.personName;
  }
  if (match.state === "UNCERTAIN_MATCH") return "Uncertain";
  if (match.state === "LOW_QUALITY_FACE") return "Low Quality";
  return "Unknown";
}
