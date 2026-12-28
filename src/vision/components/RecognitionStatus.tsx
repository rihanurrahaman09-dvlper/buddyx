import { Activity, Bug, MessageSquareHeart, X } from "lucide-react";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import { Button } from "@/components/ui/button";
import type { TrackedFace } from "../types/face.types";
import type { GreetingEvent, OwnerVerificationState } from "../types/person.types";
import type { VisionModelHealth } from "../types/vision.types";

export interface RecognitionStatusProps {
  modelHealth: VisionModelHealth;
  tracks: readonly TrackedFace[];
  ownerVerification: OwnerVerificationState;
  greetings: readonly GreetingEvent[];
  debugScores: boolean;
  onToggleDebugScores: (next: boolean) => void;
  onDismissGreeting: (id: string) => void;
}

function modelTone(status: VisionModelHealth["detector"]): string {
  switch (status) {
    case "ready":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
    case "loading":
      return "border-amber-500/40 bg-amber-500/10 text-amber-300";
    case "unavailable":
      return "border-red-500/40 bg-red-500/10 text-red-300";
    default:
      return "border-border bg-background/60 text-muted-foreground";
  }
}

export function RecognitionStatus({
  modelHealth,
  tracks,
  ownerVerification,
  greetings,
  debugScores,
  onToggleDebugScores,
  onDismissGreeting,
}: RecognitionStatusProps) {
  return (
    <section
      className="space-y-3 rounded-2xl border border-border bg-card/60 p-4"
      data-testid="recognition-status-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Activity className="size-4 text-primary" /> Recognition Status
        </h3>
        <Button
          type="button"
          size="sm"
          variant={debugScores ? "default" : "outline"}
          className="h-7 px-2.5 text-[11px]"
          onClick={() => onToggleDebugScores(!debugScores)}
        >
          <Bug className="size-3" /> {debugScores ? "Hide Similarity Scores" : "Show Debug Scores"}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2 text-[11px]">
        <span
          className={`rounded border px-2 py-0.5 font-medium ${modelTone(modelHealth.detector)}`}
        >
          Detector: {modelHealth.detector}
        </span>
        <span
          className={`rounded border px-2 py-0.5 font-medium ${modelTone(modelHealth.landmarker)}`}
        >
          Landmarker: {modelHealth.landmarker}
        </span>
        <span
          className={`rounded border px-2 py-0.5 font-medium ${modelTone(modelHealth.embedder)}`}
        >
          Embedder (SFace): {modelHealth.embedder}
        </span>
        <span className="rounded border border-border bg-background/60 px-2 py-0.5 font-medium text-muted-foreground">
          Owner frames: {ownerVerification.consistentFrames}/{ownerVerification.requiredFrames}
        </span>
      </div>

      {(modelHealth.detectorMessage || modelHealth.embedderMessage) && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
          {modelHealth.detectorMessage && (
            <p>
              {sanitizeUserErrorMessage(
                modelHealth.detectorMessage,
                "Face detector is currently unavailable.",
              )}
            </p>
          )}
          {modelHealth.embedderMessage && (
            <p>
              {sanitizeUserErrorMessage(
                modelHealth.embedderMessage,
                "Face recognition model is currently unavailable.",
              )}
            </p>
          )}
        </div>
      )}

      {tracks.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Active Tracks ({tracks.length})
          </p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {tracks.map((t) => (
              <div
                key={t.trackId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/50 px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono text-[11px] font-semibold text-foreground">
                    {t.trackId}
                  </span>{" "}
                  <span className="text-muted-foreground">· {t.label}</span>
                  <p className="text-[11px] text-muted-foreground">
                    {t.displayStatus}
                    {t.liveness.passed ? " · Live signal OK" : " · Liveness pending"}
                  </p>
                </div>
                {debugScores && (
                  <span className="shrink-0 font-mono text-[10px] text-primary">
                    {t.match.similarity !== null ? t.match.similarity.toFixed(3) : "—"}
                    {t.match.secondBestSimilarity !== null
                      ? ` (2nd: ${t.match.secondBestSimilarity.toFixed(3)})`
                      : ""}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {greetings.length > 0 && (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            <MessageSquareHeart className="size-3.5 text-primary" /> Recent Greetings (UI-only, 60s
            cooldown)
          </p>
          <div className="space-y-1">
            {greetings.map((g) => (
              <div
                key={g.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-xs text-foreground"
              >
                <span>{g.message}</span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-6 shrink-0"
                  aria-label="Dismiss greeting"
                  onClick={() => onDismissGreeting(g.id)}
                >
                  <X className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
