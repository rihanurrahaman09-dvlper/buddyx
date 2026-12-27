import { useCallback, useRef, useState } from "react";
import type { FaceStorageAdapter } from "../adapters/FaceStorageAdapter";
import { VISION_CONFIG } from "../config/vision.config";
import { SceneMemoryService } from "../services/sceneMemoryService";
import type { TrackedFace } from "../types/face.types";
import type { SceneEvent, SceneSnapshot } from "../types/scene.types";
import { computeBackgroundSignature } from "../utils/sceneSignature";

/**
 * Manages rolling, privacy-preserving Scene Snapshots and startup baseline loading
 * without ever turning on the camera automatically.
 */
export function useSceneMemory(storage: FaceStorageAdapter) {
  const serviceRef = useRef<SceneMemoryService | null>(null);
  if (!serviceRef.current) {
    serviceRef.current = new SceneMemoryService();
  }
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastEvalRef = useRef(0);

  const [snapshots, setSnapshots] = useState<SceneSnapshot[]>([]);
  const [events, setEvents] = useState<SceneEvent[]>([]);
  const [latestSummary, setLatestSummary] = useState<string>("No scene snapshots yet.");

  const loadPreviousSnapshot = useCallback(
    async (userId: string) => {
      try {
        const previous = await storage.getPreviousSceneSnapshot(userId);
        const list = await storage.getSceneSnapshots(userId);
        serviceRef.current!.seedPreviousSnapshot(previous);
        setSnapshots(list);
        if (previous) {
          setLatestSummary(`Previous session: ${previous.metadata.summary}`);
        }
      } catch {
        // Fail silently when unauthenticated or storage unavailable.
      }
    },
    [storage],
  );

  const evaluateScene = useCallback(
    async (
      userId: string,
      video: HTMLVideoElement | null,
      tracks: readonly TrackedFace[],
      nowMs = Date.now(),
    ) => {
      if (nowMs - lastEvalRef.current < VISION_CONFIG.performance.sceneSnapshotIntervalMs) {
        return null;
      }
      lastEvalRef.current = nowMs;

      let backgroundSignature = null;
      if (video && video.readyState >= 2 && typeof document !== "undefined") {
        if (!scratchCanvasRef.current) {
          scratchCanvasRef.current = document.createElement("canvas");
        }
        const canvas = scratchCanvasRef.current;
        const w = 64;
        const h = 48;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          try {
            ctx.drawImage(video, 0, 0, w, h);
            const img = ctx.getImageData(0, 0, w, h);
            backgroundSignature = computeBackgroundSignature(img);
          } catch {
            backgroundSignature = null;
          }
        }
      }

      const presentRecognized = tracks
        .filter((t) => t.confirmed && t.match.state === "HIGH_CONFIDENCE_MATCH" && t.match.personId)
        .map((t) => ({
          personId: t.match.personId!,
          name: t.match.personName ?? "Known person",
          isOwner: t.match.isOwner,
        }));

      const presentUnknownTrackIds = tracks
        .filter((t) => t.confirmed && t.match.state === "UNKNOWN_PERSON")
        .map((t) => t.trackId);

      const committed = serviceRef.current!.evaluate({
        userId,
        presentRecognized,
        presentUnknownTrackIds,
        backgroundSignature,
      });

      if (committed) {
        setSnapshots(serviceRef.current!.getSnapshots());
        setEvents(serviceRef.current!.getEvents());
        setLatestSummary(committed.delta.summary);
        try {
          await storage.saveSceneSnapshot(committed.snapshot);
        } catch {
          // Ignore persistence errors during shutdown/purge races.
        }
      }
      return committed;
    },
    [storage],
  );

  const purgeSceneMemory = useCallback(
    async (userId: string | null) => {
      serviceRef.current!.reset();
      lastEvalRef.current = 0;
      setSnapshots([]);
      setEvents([]);
      setLatestSummary("Scene memory cleared.");
      if (scratchCanvasRef.current) {
        scratchCanvasRef.current.width = 0;
        scratchCanvasRef.current.height = 0;
        scratchCanvasRef.current = null;
      }
      if (userId) {
        try {
          await storage.purgeSceneSnapshots(userId);
        } catch {
          // Ignore if session already expired during purge.
        }
      }
    },
    [storage],
  );

  return {
    snapshots,
    events,
    latestSummary,
    loadPreviousSnapshot,
    evaluateScene,
    purgeSceneMemory,
  };
}
