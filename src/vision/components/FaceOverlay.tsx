import { useEffect, useState } from "react";
import type { TrackedFace } from "../types/face.types";
import { computeViewportProjection, type ViewportProjection } from "../utils/viewportProjection";
import { FaceBoundingBox } from "./FaceBoundingBox";

export interface FaceOverlayProps {
  faces: readonly TrackedFace[];
  ownerVerified: boolean;
  mirrored?: boolean;
  showDebugScore?: boolean;
  showLandmarks?: boolean;
  /** Live <video> element used to compute exact object-cover/object-contain projection. */
  videoEl?: HTMLVideoElement | null;
  /** Must match the video element's CSS object-fit mode. */
  fit?: "cover" | "contain";
}

export function FaceOverlay({
  faces,
  ownerVerified,
  mirrored = true,
  showDebugScore = false,
  showLandmarks = true,
  videoEl = null,
  fit = "contain",
}: FaceOverlayProps) {
  const [projection, setProjection] = useState<ViewportProjection | null>(null);

  useEffect(() => {
    if (!videoEl) {
      setProjection(null);
      return;
    }

    const recalc = () => {
      const rect = videoEl.getBoundingClientRect();
      setProjection(
        computeViewportProjection(
          videoEl.videoWidth,
          videoEl.videoHeight,
          rect.width,
          rect.height,
          fit,
          mirrored,
        ),
      );
    };

    recalc();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(recalc) : null;
    ro?.observe(videoEl);
    videoEl.addEventListener("loadedmetadata", recalc);
    videoEl.addEventListener("resize", recalc);
    return () => {
      ro?.disconnect();
      videoEl.removeEventListener("loadedmetadata", recalc);
      videoEl.removeEventListener("resize", recalc);
    };
  }, [fit, mirrored, videoEl]);

  if (faces.length === 0) return null;

  return (
    <div
      aria-label="Detected faces overlay"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {faces.map((face) => (
        <FaceBoundingBox
          key={face.trackId}
          face={face}
          ownerVerified={ownerVerified}
          mirrored={mirrored}
          showDebugScore={showDebugScore}
          showLandmarks={showLandmarks}
          projection={projection}
        />
      ))}
    </div>
  );
}
