import { useCallback, useRef } from "react";
import { FaceTrackingService, type DetectionFrameInput } from "../services/faceTrackingService";
import type { FaceMatchResult, LivenessSignal, TrackedFace } from "../types/face.types";

/**
 * React hook owning an isolated FaceTrackingService instance for short-lived FACE-XX tracks
 * and 3-of-5 quality confirmation.
 */
export function useFaceTracking() {
  const trackerRef = useRef<FaceTrackingService | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = new FaceTrackingService();
  }

  const updateTracks = useCallback((detections: readonly DetectionFrameInput[], nowMs?: number) => {
    return trackerRef.current!.update(detections, nowMs);
  }, []);

  const getTracks = useCallback((): TrackedFace[] => {
    return trackerRef.current!.getTracks();
  }, []);

  const applyMatchResult = useCallback(
    (
      trackId: string,
      match: FaceMatchResult,
      nowMs?: number,
      options?: { skipConsensus?: boolean },
    ) => {
      trackerRef.current!.applyMatchResult(trackId, match, nowMs, options);
    },
    [],
  );

  const invalidateAllMatches = useCallback(() => {
    trackerRef.current!.invalidateAllMatches();
  }, []);

  const applyLivenessResult = useCallback((trackId: string, liveness: LivenessSignal) => {
    trackerRef.current!.applyLivenessResult(trackId, liveness);
  }, []);

  const removeTrack = useCallback((trackId: string) => {
    trackerRef.current!.removeTrack(trackId);
  }, []);

  const resetTracks = useCallback(() => {
    trackerRef.current!.reset();
  }, []);

  return {
    updateTracks,
    getTracks,
    applyMatchResult,
    invalidateAllMatches,
    applyLivenessResult,
    removeTrack,
    resetTracks,
  };
}
