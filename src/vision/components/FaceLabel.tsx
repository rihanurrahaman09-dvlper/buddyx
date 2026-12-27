import type { TrackedFace } from "../types/face.types";

export type FaceTone = "owner" | "recognized" | "uncertain" | "error" | "inactive";

export function resolveFaceTone(face: TrackedFace, ownerVerified: boolean): FaceTone {
  if (face.match.state === "MODEL_UNAVAILABLE") return "error";
  if (!face.confirmed && !face.quality.passed) return "inactive";
  if (face.match.state === "HIGH_CONFIDENCE_MATCH") {
    if (face.match.isOwner) return ownerVerified ? "owner" : "uncertain";
    return "recognized";
  }
  if (face.match.state === "UNKNOWN_PERSON" || face.match.state === "UNCERTAIN_MATCH") {
    return "uncertain";
  }
  return "inactive";
}

const TONE_CLASSES: Record<FaceTone, string> = {
  owner: "bg-emerald-600/90 text-white border-emerald-300/70",
  recognized: "bg-blue-600/90 text-white border-blue-300/70",
  uncertain: "bg-amber-600/90 text-white border-amber-300/70",
  error: "bg-red-600/90 text-white border-red-300/70",
  inactive: "bg-zinc-700/90 text-zinc-100 border-zinc-400/60",
};

export interface FaceLabelProps {
  face: TrackedFace;
  ownerVerified: boolean;
  showDebugScore?: boolean;
}

export function FaceLabel({ face, ownerVerified, showDebugScore = false }: FaceLabelProps) {
  const tone = resolveFaceTone(face, ownerVerified);
  const scoreText =
    showDebugScore && face.match.similarity !== null
      ? ` · ${face.match.similarity.toFixed(2)}`
      : "";

  return (
    <div
      data-testid={`face-label-${face.trackId}`}
      className={`pointer-events-none absolute -top-7 left-0 flex max-w-[220px] items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold shadow-sm ${TONE_CLASSES[tone]}`}
    >
      <span className="truncate">{face.label}</span>
      <span className="text-[10px] font-normal opacity-85">
        {face.trackId}
        {scoreText}
      </span>
    </div>
  );
}
