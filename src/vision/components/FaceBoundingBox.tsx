import type { TrackedFace } from "../types/face.types";
import {
  CURATED_LANDMARK_INDICES,
  IRIS_LANDMARK_INDICES,
  projectBoxToContainerPct,
  projectPointToContainerPct,
  type ViewportProjection,
} from "../utils/viewportProjection";
import { FaceLabel, resolveFaceTone, type FaceTone } from "./FaceLabel";

const STROKE_COLORS: Record<FaceTone, string> = {
  owner: "border-emerald-400",
  recognized: "border-sky-400",
  uncertain: "border-amber-400",
  error: "border-red-400",
  inactive: "border-zinc-300/80",
};

const GLOW_CLASSES: Record<FaceTone, string> = {
  owner:
    "bg-emerald-400/[0.06] shadow-[0_0_24px_rgba(52,211,153,0.22),inset_0_0_16px_rgba(52,211,153,0.12)]",
  recognized:
    "bg-sky-400/[0.06] shadow-[0_0_22px_rgba(56,189,248,0.22),inset_0_0_14px_rgba(56,189,248,0.10)]",
  uncertain:
    "bg-amber-400/[0.06] shadow-[0_0_20px_rgba(251,191,36,0.20),inset_0_0_12px_rgba(251,191,36,0.10)]",
  error: "bg-red-500/[0.08] shadow-[0_0_18px_rgba(248,113,113,0.22)]",
  inactive: "bg-white/[0.03]",
};

const LANDMARK_COLORS: Record<FaceTone, string> = {
  owner: "bg-emerald-300/90",
  recognized: "bg-sky-300/90",
  uncertain: "bg-amber-300/85",
  error: "bg-red-300/80",
  inactive: "bg-zinc-200/70",
};

const SCANLINE_COLORS: Record<FaceTone, string> = {
  owner: "via-emerald-300/70",
  recognized: "via-sky-300/70",
  uncertain: "via-amber-300/70",
  error: "via-red-300/60",
  inactive: "via-white/60",
};

export interface FaceBoundingBoxProps {
  face: TrackedFace;
  ownerVerified: boolean;
  mirrored?: boolean;
  showDebugScore?: boolean;
  showLandmarks?: boolean;
  projection?: ViewportProjection | null;
}

export function FaceBoundingBox({
  face,
  ownerVerified,
  mirrored = true,
  showDebugScore = false,
  showLandmarks = true,
  projection = null,
}: FaceBoundingBoxProps) {
  const tone = resolveFaceTone(face, ownerVerified);
  const { leftPct, topPct, widthPct, heightPct } = projectBoxToContainerPct(
    face.bbox,
    projection,
    mirrored,
  );
  const placeLabelInside = topPct < 11;
  const isScanning = !face.confirmed || face.displayStatus === "Detecting...";
  const simRatio =
    face.match.similarity !== null
      ? Math.max(0, Math.min(100, Math.round(face.match.similarity * 100)))
      : null;

  return (
    <>
      {/* Optional real-time 478-point facial landmark constellation (eyes, iris, nose, lips, jaw) */}
      {showLandmarks && face.landmarks && face.landmarks.length >= 388 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          {CURATED_LANDMARK_INDICES.map((idx) => {
            const pt = face.landmarks?.[idx];
            if (!pt) return null;
            const pos = projectPointToContainerPct(pt, projection, mirrored);
            if (pos.xPct < 0 || pos.xPct > 100 || pos.yPct < 0 || pos.yPct > 100) return null;
            return (
              <span
                key={idx}
                style={{ left: `${pos.xPct}%`, top: `${pos.yPct}%` }}
                className={`absolute size-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full ${LANDMARK_COLORS[tone]}`}
              />
            );
          })}
          {IRIS_LANDMARK_INDICES.map((idx) => {
            const pt = face.landmarks?.[idx];
            if (!pt) return null;
            const pos = projectPointToContainerPct(pt, projection, mirrored);
            if (pos.xPct < 0 || pos.xPct > 100 || pos.yPct < 0 || pos.yPct > 100) return null;
            return (
              <span
                key={idx}
                style={{ left: `${pos.xPct}%`, top: `${pos.yPct}%` }}
                className={`absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-white/80 ${LANDMARK_COLORS[tone]}`}
              />
            );
          })}
        </div>
      )}

      <div
        data-testid={`face-box-${face.trackId}`}
        data-face-tone={tone}
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${widthPct}%`,
          height: `${heightPct}%`,
        }}
        className={`pointer-events-none absolute overflow-visible rounded-xl transition-[left,top,width,height] duration-100 ease-out ${GLOW_CLASSES[tone]}`}
      >
        {/* Crisp precision corner reticle brackets */}
        <span
          className={`absolute -left-px -top-px size-3.5 rounded-tl-xl border-l-2 border-t-2 ${STROKE_COLORS[tone]}`}
        />
        <span
          className={`absolute -right-px -top-px size-3.5 rounded-tr-xl border-r-2 border-t-2 ${STROKE_COLORS[tone]}`}
        />
        <span
          className={`absolute -bottom-px -left-px size-3.5 rounded-bl-xl border-b-2 border-l-2 ${STROKE_COLORS[tone]}`}
        />
        <span
          className={`absolute -bottom-px -right-px size-3.5 rounded-br-xl border-b-2 border-r-2 ${STROKE_COLORS[tone]}`}
        />

        {/* Animated subtle scan sweep while analyzing an unconfirmed face */}
        {isScanning && (
          <span
            className={`absolute inset-x-1 top-1/2 h-px animate-pulse bg-gradient-to-r from-transparent ${SCANLINE_COLORS[tone]} to-transparent`}
          />
        )}

        <FaceLabel
          face={face}
          ownerVerified={ownerVerified}
          showDebugScore={showDebugScore}
          placeInside={placeLabelInside}
        />

        {/* Bottom status / mini confidence meter */}
        <div className="absolute bottom-1 inset-x-1 flex items-center justify-between gap-1">
          <span className="truncate rounded-md bg-black/70 px-1.5 py-0.5 text-[9px] font-medium tracking-wide text-white/95 backdrop-blur-xs">
            {face.displayStatus}
          </span>
          {simRatio !== null &&
            (showDebugScore || face.match.state === "HIGH_CONFIDENCE_MATCH") && (
              <span className="hidden h-1 w-10 overflow-hidden rounded-full bg-white/20 sm:block">
                <span
                  className={`block h-full transition-all duration-150 ${
                    tone === "owner"
                      ? "bg-emerald-400"
                      : tone === "recognized"
                        ? "bg-sky-400"
                        : "bg-amber-400"
                  }`}
                  style={{ width: `${simRatio}%` }}
                />
              </span>
            )}
        </div>
      </div>
    </>
  );
}
