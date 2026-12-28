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
  owner: "bg-emerald-950/85 text-emerald-100 border-emerald-400/75 shadow-emerald-500/25",
  recognized: "bg-sky-950/85 text-sky-100 border-sky-400/75 shadow-sky-500/25",
  uncertain: "bg-amber-950/85 text-amber-100 border-amber-400/75 shadow-amber-500/25",
  error: "bg-red-950/85 text-red-100 border-red-400/75 shadow-red-500/25",
  inactive: "bg-zinc-950/80 text-zinc-200 border-zinc-400/50",
};

const DOT_CLASSES: Record<FaceTone, string> = {
  owner: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]",
  recognized: "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]",
  uncertain: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]",
  error: "bg-red-400",
  inactive: "bg-zinc-400 animate-pulse",
};

export interface FaceLabelProps {
  face: TrackedFace;
  ownerVerified: boolean;
  showDebugScore?: boolean;
  /** Places the pill cleanly inside the top edge when the face box is near the top of the frame. */
  placeInside?: boolean;
}

export function FaceLabel({
  face,
  ownerVerified,
  showDebugScore = false,
  placeInside = false,
}: FaceLabelProps) {
  const tone = resolveFaceTone(face, ownerVerified);
  const simPct =
    face.match.similarity !== null && face.match.similarity > 0
      ? Math.round(Math.min(1, face.match.similarity) * 100)
      : null;
  const showPct =
    simPct !== null && (showDebugScore || face.match.state === "HIGH_CONFIDENCE_MATCH");

  return (
    <div
      data-testid={`face-label-${face.trackId}`}
      className={`pointer-events-none absolute left-0 flex max-w-[230px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-0.5 text-[11px] font-semibold shadow-md backdrop-blur-sm ${
        placeInside ? "top-1.5 left-1.5" : "-top-7 left-0"
      } ${TONE_CLASSES[tone]}`}
    >
      <span className={`size-1.5 shrink-0 rounded-full ${DOT_CLASSES[tone]}`} />
      <span className="truncate">{face.label}</span>
      {face.match.isOwner && face.match.state === "HIGH_CONFIDENCE_MATCH" && ownerVerified && (
        <span className="rounded bg-emerald-400/20 px-1 py-px text-[9px] font-bold uppercase tracking-wider text-emerald-300">
          Owner
        </span>
      )}
      {showPct ? (
        <span className="font-mono text-[10px] font-medium opacity-90">{simPct}%</span>
      ) : (
        <span className="font-mono text-[9px] font-normal opacity-75">{face.trackId}</span>
      )}
    </div>
  );
}
