import { useCallback, useRef } from "react";
import { sharedFaceEmbeddingService } from "../services/faceEmbeddingService";
import { matchFaceEmbedding } from "../services/faceMatchingService";
import { GreetingService } from "../services/greetingService";
import type { FaceMatchResult, TrackedFace } from "../types/face.types";
import type { GreetingEvent, PersonProfile } from "../types/person.types";

/**
 * Coordinates independent per-track embedding extraction, cosine-similarity matching,
 * and 60-second per-person greeting cooldown.
 */
export function useFaceRecognition() {
  const greetingRef = useRef<GreetingService | null>(null);
  if (!greetingRef.current) {
    greetingRef.current = new GreetingService();
  }
  const inFlightTracksRef = useRef(new Set<string>());

  const initializeEmbedder = useCallback(async () => {
    const ok = await sharedFaceEmbeddingService.initialize();
    return { ok, error: sharedFaceEmbeddingService.getError() };
  }, []);

  const recognizeTrackWithVector = useCallback(
    async (
      video: HTMLVideoElement,
      track: TrackedFace,
      enrolledPeople: readonly PersonProfile[],
    ): Promise<{
      match: FaceMatchResult;
      vector?: Float32Array;
      modelId?: string;
      modelVersion?: string;
    } | null> => {
      if (inFlightTracksRef.current.has(track.trackId)) return null;
      inFlightTracksRef.current.add(track.trackId);

      try {
        const extracted = await sharedFaceEmbeddingService.extractEmbedding(
          video,
          track.bbox,
          track.keypoints,
          track.landmarks,
        );
        if (!extracted.ok) {
          return {
            match: {
              state:
                extracted.status === "MODEL_UNAVAILABLE" ? "MODEL_UNAVAILABLE" : "LOW_QUALITY_FACE",
              personId: null,
              personName: null,
              relationship: null,
              isOwner: false,
              similarity: null,
              secondBestSimilarity: null,
              reason: extracted.reason,
            },
          };
        }
        const match = matchFaceEmbedding(extracted.vector, enrolledPeople, undefined, {
          modelId: extracted.modelId,
          modelVersion: extracted.modelVersion,
        });
        return {
          match,
          vector: extracted.vector,
          modelId: extracted.modelId,
          modelVersion: extracted.modelVersion,
        };
      } finally {
        inFlightTracksRef.current.delete(track.trackId);
      }
    },
    [],
  );

  const recognizeTrack = useCallback(
    async (
      video: HTMLVideoElement,
      track: TrackedFace,
      enrolledPeople: readonly PersonProfile[],
    ): Promise<FaceMatchResult | null> => {
      const res = await recognizeTrackWithVector(video, track, enrolledPeople);
      return res?.match ?? null;
    },
    [recognizeTrackWithVector],
  );

  const extractEnrollmentEmbedding = useCallback(
    async (video: HTMLVideoElement, track: TrackedFace) => {
      return sharedFaceEmbeddingService.extractEmbedding(
        video,
        track.bbox,
        track.keypoints,
        track.landmarks,
      );
    },
    [],
  );

  const evaluateGreetings = useCallback(
    (
      recognizedPeople: ReadonlyArray<{ personId: string; name: string; isOwner: boolean }>,
      nowMs?: number,
    ): GreetingEvent[] => {
      return greetingRef.current!.evaluatePresence(recognizedPeople, nowMs);
    },
    [],
  );

  const isEmbedderReady = useCallback(() => sharedFaceEmbeddingService.isReady(), []);

  const isTrackInFlight = useCallback(
    (trackId: string) => inFlightTracksRef.current.has(trackId),
    [],
  );

  const resetRecognition = useCallback(() => {
    inFlightTracksRef.current.clear();
    greetingRef.current!.reset();
  }, []);

  const disposeEmbedder = useCallback(() => {
    inFlightTracksRef.current.clear();
    sharedFaceEmbeddingService.dispose();
  }, []);

  return {
    initializeEmbedder,
    isEmbedderReady,
    isTrackInFlight,
    recognizeTrack,
    recognizeTrackWithVector,
    extractEnrollmentEmbedding,
    evaluateGreetings,
    resetRecognition,
    disposeEmbedder,
  };
}
