import type { TrackedFace } from "../types/face.types";
import { FaceBoundingBox } from "./FaceBoundingBox";

export interface FaceOverlayProps {
  faces: readonly TrackedFace[];
  ownerVerified: boolean;
  mirrored?: boolean;
  showDebugScore?: boolean;
}

export function FaceOverlay({
  faces,
  ownerVerified,
  mirrored = true,
  showDebugScore = false,
}: FaceOverlayProps) {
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
        />
      ))}
    </div>
  );
}
