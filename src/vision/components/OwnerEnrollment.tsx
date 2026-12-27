import { useState } from "react";
import { Camera, CheckCircle2, Loader2, RefreshCw, Trash2, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { VISION_CONFIG } from "../config/vision.config";
import type { EnrollmentAngle, GenderHint, PublicPersonSummary } from "../types/person.types";

const QUICK_ANGLES: readonly EnrollmentAngle[] = ["straight", "left", "right"];

interface CapturedSample {
  angle: EnrollmentAngle;
  vector: Float32Array;
  qualityScore: number;
}

export interface OwnerEnrollmentProps {
  cameraActive: boolean;
  embedderReady: boolean;
  authorized: boolean;
  ownerProfile: PublicPersonSummary | null;
  onStartCamera?: () => void;
  onCaptureSample: (
    angle: EnrollmentAngle,
  ) => Promise<{ ok: boolean; vector?: Float32Array; qualityScore?: number; error?: string }>;
  onSaveOwner: (input: {
    name?: string;
    genderHint?: GenderHint;
    consentConfirmed: boolean;
    samples: Array<{ vector: Float32Array; angle: EnrollmentAngle; qualityScore: number }>;
  }) => Promise<{ ok: boolean; error?: string }>;
  onDeleteOwner: (personId: string) => Promise<boolean>;
}

export function OwnerEnrollment({
  cameraActive,
  embedderReady,
  authorized,
  ownerProfile,
  onStartCamera,
  onCaptureSample,
  onSaveOwner,
  onDeleteOwner,
}: OwnerEnrollmentProps) {
  const [expanded, setExpanded] = useState(!ownerProfile);
  const [name, setName] = useState(ownerProfile?.name ?? VISION_CONFIG.defaultOwnerName);
  const [consent, setConsent] = useState(true);
  const [samples, setSamples] = useState<CapturedSample[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [captureStep, setCaptureStep] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function zeroAndClearSamples() {
    for (const s of samples) {
      s.vector.fill(0);
    }
    setSamples([]);
    setStatusMessage(null);
    setError(null);
  }

  async function handleQuickCapture() {
    if (!cameraActive || !embedderReady) {
      setError(
        !cameraActive
          ? "Click Start Camera first."
          : "Recognition model is still loading — wait a moment.",
      );
      return;
    }
    setCapturing(true);
    setError(null);
    setStatusMessage(null);

    const collected: CapturedSample[] = [];
    for (let i = 0; i < QUICK_ANGLES.length; i++) {
      const angle = QUICK_ANGLES[i]!;
      setCaptureStep(`Capturing ${i + 1}/${QUICK_ANGLES.length} (${angle})...`);
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 550));
      }
      const res = await onCaptureSample(angle);
      if (res.ok && res.vector) {
        collected.push({
          angle,
          vector: res.vector,
          qualityScore: res.qualityScore ?? 0,
        });
      } else if (collected.length === 0 && i === QUICK_ANGLES.length - 1) {
        setError(res.error ?? "Could not capture a clear face. Look at the camera in good light.");
      }
    }

    setCaptureStep(null);
    setCapturing(false);

    if (collected.length === 0) {
      setError("No clear face captured. Center your face and try again.");
      return;
    }

    setSamples((prev) => {
      for (const s of prev) s.vector.fill(0);
      return collected;
    });
    setStatusMessage(`Ready — captured ${collected.length}/3 clear samples.`);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!authorized || !consent || samples.length === 0) return;

    setSaving(true);
    setError(null);
    setStatusMessage(null);

    const res = await onSaveOwner({
      name: name.trim() || VISION_CONFIG.defaultOwnerName,
      consentConfirmed: consent,
      samples,
    });
    setSaving(false);

    if (!res.ok) {
      setError(res.error ?? "Could not save owner profile.");
      return;
    }

    for (const s of samples) {
      s.vector.fill(0);
    }
    setSamples([]);
    setExpanded(false);
    setStatusMessage("Saved securely on this device.");
  }

  if (ownerProfile && !expanded) {
    return (
      <section
        className="space-y-2.5 rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-3.5"
        data-testid="owner-enrollment-panel"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <CheckCircle2 className="size-4 text-emerald-400" /> {ownerProfile.name}
            </h3>
            <p className="text-[11px] text-muted-foreground">
              Owner · {ownerProfile.embeddingCount}/{VISION_CONFIG.adaptiveLearning.maxGallerySize}{" "}
              learned · Saved permanently
            </p>
            <div className="mt-1.5 h-1.5 w-36 overflow-hidden rounded-full bg-background/60">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (ownerProfile.embeddingCount /
                        Math.max(1, VISION_CONFIG.adaptiveLearning.maxGallerySize)) *
                        100,
                    ),
                  )}%`,
                }}
              />
            </div>
          </div>
          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
            Owner
          </span>
        </div>
        {statusMessage && <p className="text-[11px] text-emerald-300">{statusMessage}</p>}
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            disabled={!authorized}
            onClick={() => {
              setName(ownerProfile.name);
              setExpanded(true);
            }}
          >
            <RefreshCw className="size-3" /> Re-enroll
          </Button>
          {confirmDelete ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 px-2.5 text-xs"
                disabled={!authorized}
                onClick={async () => {
                  await onDeleteOwner(ownerProfile.personId);
                  setConfirmDelete(false);
                  setExpanded(true);
                }}
              >
                Confirm
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-destructive hover:text-destructive"
              disabled={!authorized}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="size-3" /> Remove
            </Button>
          )}
        </div>
      </section>
    );
  }

  const canSave = authorized && consent && samples.length > 0 && !saving && !capturing;

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="space-y-3 rounded-2xl border border-border bg-card/60 p-3.5"
      data-testid="owner-enrollment-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <UserCheck className="size-4 text-primary" />{" "}
          {ownerProfile ? `Update ${ownerProfile.name}` : "Let's recognize you."}
        </h3>
        {ownerProfile && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            onClick={() => {
              zeroAndClearSamples();
              setExpanded(false);
            }}
          >
            Cancel
          </Button>
        )}
      </div>

      <div className="space-y-1">
        <Label htmlFor="vision-owner-name" className="text-[11px] text-muted-foreground">
          Your name
        </Label>
        <Input
          id="vision-owner-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={VISION_CONFIG.defaultOwnerName}
          className="h-8 text-xs"
        />
      </div>

      {!cameraActive && onStartCamera ? (
        <Button type="button" size="sm" className="w-full" onClick={onStartCamera}>
          <Camera className="size-3.5" /> Start Camera to Capture
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          variant={samples.length > 0 ? "outline" : "secondary"}
          className="w-full"
          disabled={!cameraActive || !embedderReady || capturing}
          onClick={() => void handleQuickCapture()}
        >
          {capturing ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Camera className="size-3.5" />
          )}
          {capturing
            ? (captureStep ?? "Capturing...")
            : samples.length > 0
              ? `Retake (${samples.length}/3 ready)`
              : "Capture My Face (3 quick snaps)"}
        </Button>
      )}

      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="size-3.5 accent-primary"
        />
        <span>Save encrypted face profile on this device (no photos).</span>
      </label>

      {cameraActive && !embedderReady && (
        <p className="text-[11px] text-amber-300">Loading recognition model...</p>
      )}
      {statusMessage && <p className="text-[11px] text-emerald-300">{statusMessage}</p>}
      {error && (
        <p role="alert" className="text-[11px] text-red-400">
          {error}
        </p>
      )}

      <Button type="submit" size="sm" className="w-full" disabled={!canSave}>
        {saving ? "Saving..." : "Save My Face"}
      </Button>
    </form>
  );
}
