import { useState } from "react";
import { Camera, CheckCircle2, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { TrackedFace } from "../types/face.types";
import type { EnrollmentAngle } from "../types/person.types";

const RELATIONSHIP_PRESETS = [
  "Brother",
  "Family",
  "Friend",
  "Cousin",
  "Colleague",
  "Guest",
] as const;
const MAX_SAMPLES = 3;

interface CapturedPersonSample {
  vector: Float32Array;
  angle: EnrollmentAngle | "single";
  qualityScore: number;
}

export interface UnknownPersonPromptProps {
  track: TrackedFace;
  authorizedToEnroll: boolean;
  embedderReady: boolean;
  onCaptureSample?: (opts?: {
    trackId?: string;
    angle?: EnrollmentAngle;
  }) => Promise<{ ok: boolean; vector?: Float32Array; qualityScore?: number; error?: string }>;
  onSavePerson?: (input: {
    name: string;
    relationship: string;
    consentConfirmed: boolean;
    samples: Array<{
      vector: Float32Array;
      angle: EnrollmentAngle | "single";
      qualityScore: number;
    }>;
  }) => Promise<{ ok: boolean; error?: string }>;
  onSave: (input: {
    trackId: string;
    name: string;
    relationship: string;
    consentConfirmed: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onIgnore: (trackId: string) => void;
}

export function UnknownPersonPrompt({
  track,
  authorizedToEnroll,
  embedderReady,
  onCaptureSample,
  onSavePerson,
  onSave,
  onIgnore,
}: UnknownPersonPromptProps) {
  const [enrolling, setEnrolling] = useState(false);
  const [name, setName] = useState("");
  const [relationship, setRelationship] = useState("Friend");
  const [consent, setConsent] = useState(false);
  const [samples, setSamples] = useState<CapturedPersonSample[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const supportsMultiSample = Boolean(onCaptureSample && onSavePerson);

  function clearSamples() {
    for (const s of samples) {
      s.vector.fill(0);
    }
    setSamples([]);
  }

  async function handleCaptureSample() {
    if (!onCaptureSample || !embedderReady) return;
    setCapturing(true);
    setError(null);
    setStatus(null);
    const res = await onCaptureSample({ trackId: track.trackId });
    setCapturing(false);
    if (!res.ok || !res.vector) {
      setError(res.error ?? "Sample rejected. Keep this face centered and well lit.");
      return;
    }
    const nextAngle: EnrollmentAngle | "single" =
      samples.length === 0 ? "straight" : samples.length === 1 ? "left" : "right";
    setSamples((prev) =>
      [
        ...prev,
        { vector: res.vector!, angle: nextAngle, qualityScore: res.qualityScore ?? 0 },
      ].slice(-MAX_SAMPLES),
    );
    setStatus(
      `Captured sample ${Math.min(MAX_SAMPLES, samples.length + 1)}/${MAX_SAMPLES} (sharpness ${Math.round(res.qualityScore ?? 0)}).`,
    );
  }

  const canSave = supportsMultiSample
    ? authorizedToEnroll && consent && samples.length > 0 && name.trim().length > 0 && !saving
    : authorizedToEnroll && consent && track.quality.passed && name.trim().length > 0 && !saving;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError(null);
    setStatus(null);

    const res =
      supportsMultiSample && onSavePerson
        ? await onSavePerson({
            name: name.trim(),
            relationship: relationship.trim() || "Friend",
            consentConfirmed: consent,
            samples,
          })
        : await onSave({
            trackId: track.trackId,
            name: name.trim(),
            relationship: relationship.trim() || "Friend",
            consentConfirmed: consent,
          });

    setSaving(false);
    if (!res.ok) {
      setError(res.error ?? "Enrollment failed. Please retry.");
      return;
    }
    clearSamples();
    setEnrolling(false);
    setStatus(`${name.trim()} enrolled separately. Live recognition is verifying.`);
  }

  if (!enrolling) {
    return (
      <div
        data-testid={`unknown-prompt-${track.trackId}`}
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          <UserPlus className="size-4 shrink-0 text-amber-400" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground">
              Unknown person detected. Would you like to enroll this person?
            </p>
            <p className="text-[11px] text-muted-foreground">
              Separate profile · {track.trackId} · Never merged with existing faces.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="h-7 px-3 text-xs"
            disabled={!authorizedToEnroll || !embedderReady}
            onClick={() => setEnrolling(true)}
          >
            Enroll Person
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={() => onIgnore(track.trackId)}
          >
            <X className="size-3.5" /> Ignore
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      data-testid={`unknown-prompt-${track.trackId}`}
      className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-left"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <UserPlus className="size-4 shrink-0 text-amber-400" />
          <p className="text-xs font-semibold text-foreground">
            Enroll separate person ({track.trackId})
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          onClick={() => {
            clearSamples();
            setEnrolling(false);
          }}
        >
          Cancel
        </Button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`unk-name-${track.trackId}`} className="text-[11px]">
            Name
          </Label>
          <Input
            id={`unk-name-${track.trackId}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Brother, Apu, Friend"
            className="h-8 text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`unk-rel-${track.trackId}`} className="text-[11px]">
            Relationship
          </Label>
          <Input
            id={`unk-rel-${track.trackId}`}
            list={`unk-rel-list-${track.trackId}`}
            value={relationship}
            onChange={(e) => setRelationship(e.target.value)}
            placeholder="Brother, Friend, Family"
            className="h-8 text-xs"
          />
          <datalist id={`unk-rel-list-${track.trackId}`}>
            {RELATIONSHIP_PRESETS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </div>
      </div>

      {supportsMultiSample && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-background/60 p-2.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 text-xs"
            disabled={
              !embedderReady || !track.quality.passed || capturing || samples.length >= MAX_SAMPLES
            }
            onClick={() => void handleCaptureSample()}
          >
            <Camera className="size-3.5" />{" "}
            {capturing ? "Capturing..." : `Capture Sample (${samples.length}/${MAX_SAMPLES})`}
          </Button>
          {samples.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
              <CheckCircle2 className="size-3.5" /> Capture 2–3 slight angles for best accuracy
            </span>
          )}
          {samples.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-[11px]"
              onClick={clearSamples}
            >
              Reset Samples
            </Button>
          )}
        </div>
      )}

      <label className="flex cursor-pointer items-start gap-2 text-[11px] text-muted-foreground">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-0.5 size-3.5 accent-primary"
        />
        <span>
          This person explicitly consents to creating compact face embeddings under their own
          profile. No raw photos are stored.
        </span>
      </label>

      {!authorizedToEnroll && (
        <p className="text-[11px] text-red-400">
          Only the signed-in account owner is authorized to enroll new faces.
        </p>
      )}
      {!track.quality.passed && (
        <p className="text-[11px] text-amber-300">
          Waiting for clearer image quality before capturing samples.
        </p>
      )}
      {status && <p className="text-[11px] text-emerald-300">{status}</p>}
      {error && (
        <p role="alert" className="text-[11px] text-red-400">
          {error}
        </p>
      )}

      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!canSave}>
          {saving ? "Saving..." : "Save Separate Profile"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-3 text-xs"
          onClick={() => {
            clearSamples();
            onIgnore(track.trackId);
          }}
        >
          <X className="size-3.5" /> Ignore
        </Button>
      </div>
    </form>
  );
}
