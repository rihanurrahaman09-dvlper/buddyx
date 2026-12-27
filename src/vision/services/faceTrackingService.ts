import { VISION_CONFIG } from "../config/vision.config";
import type {
  FaceBoundingBox,
  FaceMatchResult,
  FaceQualityMetrics,
  LivenessSignal,
  NormalizedPoint,
  TrackDisplayStatus,
  TrackedFace,
} from "../types/face.types";
import { computeCenterDistanceNorm, computeIoU } from "../utils/faceGeometry";
import { deriveFaceLabel } from "./faceMatchingService";

export interface DetectionFrameInput {
  bbox: FaceBoundingBox;
  keypoints: NormalizedPoint[];
  landmarks?: NormalizedPoint[];
  quality: FaceQualityMetrics;
}

const DEFAULT_MATCH: FaceMatchResult = {
  state: "LOW_QUALITY_FACE",
  personId: null,
  personName: null,
  relationship: null,
  isOwner: false,
  similarity: null,
  secondBestSimilarity: null,
  reason: "Awaiting confirmation.",
};

const DEFAULT_LIVENESS: LivenessSignal = {
  passed: false,
  confidence: 0,
  blinkDetected: false,
  microMovementDetected: false,
  landmarkStable: false,
  framesEvaluated: 0,
  reason: "Awaiting liveness frames.",
};

/**
 * Assigns short-lived session track IDs (FACE-01, FACE-02, FACE-03...) across frames
 * using greedy maximum-score IoU + center-distance association.
 *
 * Enforces the 3-out-of-5 quality confirmation rule independently per track.
 * Track IDs are ephemeral and MUST NOT be treated as permanent person identities.
 */
export class FaceTrackingService {
  private tracks = new Map<string, TrackedFace>();
  private nextId = 1;

  private allocateTrackId(): string {
    const id = `${VISION_CONFIG.tracking.idPrefix}-${String(this.nextId).padStart(2, "0")}`;
    this.nextId += 1;
    return id;
  }

  getTracks(): TrackedFace[] {
    return [...this.tracks.values()];
  }

  update(detections: readonly DetectionFrameInput[], nowMs = Date.now()): TrackedFace[] {
    const existingList = [...this.tracks.values()];
    const pairs: Array<{ trackIdx: number; detIdx: number; score: number }> = [];

    for (let t = 0; t < existingList.length; t++) {
      const track = existingList[t]!;
      const trackArea = Math.max(1e-6, track.bbox.normWidth * track.bbox.normHeight);
      for (let d = 0; d < detections.length; d++) {
        const det = detections[d]!;
        const iou = computeIoU(track.bbox, det.bbox);
        const dist = computeCenterDistanceNorm(track.bbox, det.bbox);
        const detArea = Math.max(1e-6, det.bbox.normWidth * det.bbox.normHeight);
        const areaRatio = Math.max(detArea / trackArea, trackArea / detArea);

        // Require spatial continuity AND bounded scale ratio so a newly entering person
        // (e.g., brother stepping into Rihan's spot) never inherits the previous person's track.
        const spatiallyLinked =
          iou >= VISION_CONFIG.tracking.iouThreshold ||
          (dist <= VISION_CONFIG.tracking.maxCenterDistanceNorm &&
            areaRatio <= VISION_CONFIG.tracking.maxScaleRatioJump);
        if (spatiallyLinked) {
          const score = iou * 0.75 + Math.max(0, 1 - dist / 0.35) * 0.25;
          pairs.push({ trackIdx: t, detIdx: d, score });
        }
      }
    }

    pairs.sort((a, b) => b.score - a.score);
    const matchedTracks = new Set<number>();
    const matchedDets = new Set<number>();

    const windowSize = VISION_CONFIG.confirmation.windowSize;
    const requiredPasses = VISION_CONFIG.confirmation.requiredPasses;

    for (const pair of pairs) {
      if (matchedTracks.has(pair.trackIdx) || matchedDets.has(pair.detIdx)) continue;
      matchedTracks.add(pair.trackIdx);
      matchedDets.add(pair.detIdx);

      const track = existingList[pair.trackIdx]!;
      const det = detections[pair.detIdx]!;

      const dist = computeCenterDistanceNorm(track.bbox, det.bbox);
      const trackArea = Math.max(1e-6, track.bbox.normWidth * track.bbox.normHeight);
      const detArea = Math.max(1e-6, det.bbox.normWidth * det.bbox.normHeight);
      const areaRatio = Math.max(detArea / trackArea, trackArea / detArea);

      // Sudden jump, scale cut, or recovering from missed frames clears cached identity
      // immediately so a swapped face NEVER shows the previous person's name.
      const shouldResetIdentity =
        dist > VISION_CONFIG.tracking.maxIdentityJumpNorm ||
        areaRatio > VISION_CONFIG.tracking.maxScaleRatioJump ||
        track.missedFrames >= 2;

      const nextHistory = shouldResetIdentity
        ? [det.quality.passed]
        : [...track.qualityHistory, det.quality.passed].slice(-windowSize);
      const passedCount = nextHistory.filter(Boolean).length;
      const confirmed = passedCount >= requiredPasses;

      const nextMatchHistory = shouldResetIdentity ? [] : track.matchHistory;
      const nextMatch = shouldResetIdentity
        ? { ...DEFAULT_MATCH, reason: "Identity reset after position change — re-verifying." }
        : track.match;
      const nextLastEmbeddingAt = shouldResetIdentity ? null : track.lastEmbeddingAt;
      const nextLiveness = shouldResetIdentity ? { ...DEFAULT_LIVENESS } : track.liveness;

      const updatedDisplayStatus = this.computeDisplayStatus(
        det.quality.passed,
        confirmed,
        nextMatch,
      );
      const updated: TrackedFace = {
        ...track,
        bbox: det.bbox,
        keypoints: det.keypoints,
        quality: det.quality,
        qualityHistory: nextHistory,
        matchHistory: nextMatchHistory,
        confirmed,
        displayStatus: updatedDisplayStatus,
        label: deriveFaceLabel(confirmed, det.quality.passed, nextMatch),
        match: nextMatch,
        liveness: nextLiveness,
        lastEmbeddingAt: nextLastEmbeddingAt,
        lastSeenAt: nowMs,
        missedFrames: 0,
      };
      if (det.landmarks) {
        updated.landmarks = det.landmarks;
      } else {
        delete updated.landmarks;
      }
      this.tracks.set(track.trackId, updated);
    }

    // Create brand-new isolated tracks for unmatched detections (supports 3+ simultaneous faces).
    for (let d = 0; d < detections.length; d++) {
      if (matchedDets.has(d)) continue;
      const det = detections[d]!;
      const trackId = this.allocateTrackId();
      const history = [det.quality.passed];
      const confirmed = history.filter(Boolean).length >= requiredPasses;
      const track: TrackedFace = {
        trackId,
        bbox: det.bbox,
        keypoints: det.keypoints,
        quality: det.quality,
        qualityHistory: history,
        matchHistory: [],
        confirmed,
        displayStatus: det.quality.passed ? "Detecting..." : "Low image quality",
        label: det.quality.passed ? "Detecting..." : "Low Quality",
        match: { ...DEFAULT_MATCH },
        liveness: { ...DEFAULT_LIVENESS },
        lastEmbeddingAt: null,
        firstSeenAt: nowMs,
        lastSeenAt: nowMs,
        missedFrames: 0,
      };
      if (det.landmarks) {
        track.landmarks = det.landmarks;
      }
      this.tracks.set(trackId, track);
    }

    // Age out unmatched tracks quickly so departing faces cannot linger and transfer identity.
    for (let t = 0; t < existingList.length; t++) {
      if (matchedTracks.has(t)) continue;
      const track = existingList[t]!;
      const missedFrames = track.missedFrames + 1;
      const expired =
        missedFrames > VISION_CONFIG.tracking.maxMissedFrames ||
        nowMs - track.lastSeenAt > VISION_CONFIG.tracking.trackExpiryMs;
      if (expired) {
        this.tracks.delete(track.trackId);
      } else {
        this.tracks.set(track.trackId, {
          ...track,
          missedFrames,
        });
      }
    }

    return [...this.tracks.values()].filter((t) => t.missedFrames === 0);
  }

  /**
   * Resolves a track's effective identity using temporal consensus across recent evaluations.
   * Prevents a single noisy frame from flipping a face (e.g., Brother -> Rihan).
   */
  private resolveConsensusMatch(history: readonly FaceMatchResult[]): FaceMatchResult {
    const latest = history[history.length - 1];
    if (!latest) return { ...DEFAULT_MATCH };

    // Immediate fail-closed states bypass consensus caching.
    if (latest.state === "MODEL_UNAVAILABLE" || latest.state === "LOW_QUALITY_FACE") {
      return latest;
    }

    // Require at least `identityConsensusRequired` agreeing frames in the sliding window
    // pointing to the EXACT same personId before displaying a recognized name.
    const required = VISION_CONFIG.confirmation.identityConsensusRequired;
    const personCounts = new Map<string, { count: number; best: FaceMatchResult }>();
    let uncertainCount = 0;
    let unknownCount = 0;

    for (const item of history) {
      if (item.state === "HIGH_CONFIDENCE_MATCH" && item.personId) {
        const entry = personCounts.get(item.personId);
        if (!entry) {
          personCounts.set(item.personId, { count: 1, best: item });
        } else {
          entry.count += 1;
          if ((item.similarity ?? 0) > (entry.best.similarity ?? 0)) {
            entry.best = item;
          }
        }
      } else if (item.state === "UNCERTAIN_MATCH") {
        uncertainCount += 1;
      } else if (item.state === "UNKNOWN_PERSON") {
        unknownCount += 1;
      }
    }

    // If two DIFFERENT personIds both appeared in the recent window -> conflict -> Uncertain!
    if (personCounts.size >= 2) {
      return {
        state: "UNCERTAIN_MATCH",
        personId: null,
        personName: null,
        relationship: null,
        isOwner: false,
        similarity: latest.similarity,
        secondBestSimilarity: latest.secondBestSimilarity,
        reason: "Conflicting identities detected across recent frames — keeping Uncertain.",
      };
    }

    if (personCounts.size === 1) {
      const only = [...personCounts.values()][0]!;
      // Latest frame must NOT actively contradict the candidate as UNKNOWN or UNCERTAIN.
      if (latest.state === "HIGH_CONFIDENCE_MATCH" && latest.personId === only.best.personId) {
        if (only.count >= required) {
          return only.best;
        }
        return {
          state: "UNCERTAIN_MATCH",
          personId: null,
          personName: null,
          relationship: null,
          isOwner: false,
          similarity: latest.similarity,
          secondBestSimilarity: latest.secondBestSimilarity,
          reason: `Confirming identity (${only.count}/${required} consistent frames)...`,
        };
      }
    }

    if (latest.state === "UNCERTAIN_MATCH" || uncertainCount > unknownCount) {
      return {
        state: "UNCERTAIN_MATCH",
        personId: null,
        personName: null,
        relationship: null,
        isOwner: false,
        similarity: latest.similarity,
        secondBestSimilarity: latest.secondBestSimilarity,
        reason: latest.reason,
      };
    }

    return latest;
  }

  applyMatchResult(
    trackId: string,
    match: FaceMatchResult,
    nowMs = Date.now(),
    options?: { skipConsensus?: boolean },
  ): void {
    const track = this.tracks.get(trackId);
    if (!track) return;

    const windowSize = VISION_CONFIG.confirmation.identityConsensusWindow;
    const nextHistory = options?.skipConsensus
      ? [match]
      : [...track.matchHistory, match].slice(-windowSize);
    const resolvedMatch = options?.skipConsensus ? match : this.resolveConsensusMatch(nextHistory);

    const displayStatus = this.computeDisplayStatus(
      track.quality.passed,
      track.confirmed,
      resolvedMatch,
    );
    this.tracks.set(trackId, {
      ...track,
      matchHistory: nextHistory,
      match: resolvedMatch,
      displayStatus,
      label: deriveFaceLabel(track.confirmed, track.quality.passed, resolvedMatch),
      lastEmbeddingAt: nowMs,
    });
  }

  /** Clears cached identity across all tracks (e.g., after a profile is updated or deleted). */
  invalidateAllMatches(): void {
    for (const [trackId, track] of this.tracks.entries()) {
      this.tracks.set(trackId, {
        ...track,
        matchHistory: [],
        match: { ...DEFAULT_MATCH, reason: "Profiles changed — re-verifying." },
        displayStatus: track.quality.passed ? "Detecting..." : "Low image quality",
        label: track.quality.passed ? "Detecting..." : "Low Quality",
        lastEmbeddingAt: null,
      });
    }
  }

  applyLivenessResult(trackId: string, liveness: LivenessSignal): void {
    const track = this.tracks.get(trackId);
    if (!track) return;
    this.tracks.set(trackId, { ...track, liveness });
  }

  removeTrack(trackId: string): void {
    this.tracks.delete(trackId);
  }

  reset(): void {
    this.tracks.clear();
    this.nextId = 1;
  }

  private computeDisplayStatus(
    qualityPassed: boolean,
    confirmed: boolean,
    match: FaceMatchResult,
  ): TrackDisplayStatus {
    if (match.state === "MODEL_UNAVAILABLE") return "Model unavailable";
    if (!qualityPassed && !confirmed) return "Low image quality";
    if (!confirmed) return "Detecting...";
    if (match.state === "HIGH_CONFIDENCE_MATCH") return "Recognized";
    if (match.state === "UNKNOWN_PERSON") return "Unknown";
    if (match.state === "UNCERTAIN_MATCH") return "Uncertain";
    return "Low image quality";
  }
}
