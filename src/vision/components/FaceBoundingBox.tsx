import type { TrackedFace } from "../types/face.types";
import { FaceLabel, resolveFaceTone, type FaceTone } from "./FaceLabel";

const BORDER_CLASSES: Record<FaceTone, string> = {
  owner: "border-emerald-400 shadow-[0_0_0_1px_rgba(16,185,129,0.4)]",
  recognized: "border-blue-400 shadow-[0_0_0_1px_rgba(59,130,246,0.4)]",
  uncertain: "border-amber-400 shadow-[0_0_0_1px_rgba(245,158,11,0.4)]",
  error: "border-red-400 shadow-[0_0_0_1px_rgba(239,68,68,0.4)]",
  inactive: "border-zinc-400/80",
};

export interface FaceBoundingBoxProps {
  face: TrackedFace;
  ownerVerified: boolean;
  mirrored?: boolean;
  showDebugScore?: boolean;
}

export function FaceBoundingBox({
  face,
  ownerVerified,
  mirrored = true,
  showDebugScore = false,
}: FaceBoundingBoxProps) {
  const tone = resolveFaceTone(face, ownerVerified);
  const leftPct = mirrored
    ? (1 - (face.bbox.normX + face.bbox.normWidth)) * 100
    : face.bbox.normX * 100;
  const topPct = face.bbox.normY * 100;
  const widthPct = face.bbox.normWidth * 100;
  const heightPct = face.bbox.normHeight * 100;

  return (
    <div
      data-testid={`face-box-${face.trackId}`}
      data-face-tone={tone}
      style={{
        left: `${Math.max(0, leftPct)}%`,
        top: `${Math.max(0, topPct)}%`,
        width: `${Math.min(100, widthPct)}%`,
        height: `${Math.min(100, heightPct)}%`,
      }}
      className={`pointer-events-none absolute rounded-lg border-2 transition-[left,top,width,height] duration-75 ${BORDER_CLASSES[tone]}`}
    >
      <FaceLabel face={face} ownerVerified={ownerVerified} showDebugScore={showDebugScore} />
      <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white">
        {face.displayStatus}
      </span>
    </div>
  );
}
