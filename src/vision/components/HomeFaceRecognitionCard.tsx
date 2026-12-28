import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Lock,
  RefreshCw,
  ScanFace,
  Sparkles,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VISION_CONFIG } from "../config/vision.config";
import { useVisionContext } from "../context/VisionContext";
import { CameraView } from "./CameraView";

/**
 * Simple read-only Home Screen Face Recognition card wired directly to the shared VisionProvider.
 * Anyone can check their face here (each detected person shown separately), while editing, adding,
 * deleting, and purging profiles stay strictly locked behind Owner verification in /vision.
 */
export function HomeFaceRecognitionCard() {
  const vision = useVisionContext();
  const [checkingFace, setCheckingFace] = useState(false);
  const [enrollingTrackId, setEnrollingTrackId] = useState<string | null>(null);
  const [personName, setPersonName] = useState("");
  const [relationship, setRelationship] = useState("Friend");
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const isCameraActive = vision.cameraState.status === "active";
  const maxGallery = VISION_CONFIG.adaptiveLearning.maxGallerySize;

  const handleSaveNewFace = async () => {
    if (!enrollingTrackId) return;
    const cleanName = personName.trim();
    if (!cleanName) {
      setFeedback({ kind: "error", text: "Enter a name first." });
      return;
    }
    if (!consent) {
      setFeedback({ kind: "error", text: "Confirm permission to save this face." });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const sample = await vision.capturePersonSample({ trackId: enrollingTrackId });
      if (!sample.ok || !sample.vector) {
        setFeedback({ kind: "error", text: sample.error ?? "Hold face steady and try again." });
        return;
      }
      const saved = await vision.savePersonEnrollment({
        name: cleanName,
        relationship: relationship.trim() || "Friend",
        consentConfirmed: true,
        samples: [
          {
            vector: sample.vector,
            angle: "single",
            qualityScore: sample.qualityScore ?? 0.5,
          },
        ],
      });
      if (!saved.ok) {
        setFeedback({ kind: "error", text: saved.error ?? "Could not save this face." });
        return;
      }
      vision.recheckTracks();
      setFeedback({ kind: "ok", text: `Saved ${cleanName}. Recognizing now.` });
      setEnrollingTrackId(null);
      setPersonName("");
      setConsent(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCamera = () => {
    if (isCameraActive) {
      vision.stopCameraOnly();
      setCheckingFace(false);
    } else {
      setCheckingFace(true);
      void vision.startCameraWithConsent();
    }
  };

  const handleCheckFace = async () => {
    if (checkingFace && isCameraActive) {
      setCheckingFace(false);
      return;
    }
    setCheckingFace(true);
    if (!isCameraActive) {
      await vision.startCameraWithConsent();
    }
  };

  return (
    <section
      data-testid="home-face-recognition-card"
      className="mt-5 w-full max-w-lg rounded-2xl border border-border bg-card/55 p-3.5 text-left"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
            <ScanFace className="size-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-foreground">Face Recognition</h2>
            <p className="text-[11px] text-muted-foreground">
              {!vision.storageHydrated
                ? "Loading saved faces..."
                : vision.ownerProfile
                  ? `${vision.ownerProfile.name} · ${vision.people.length} saved · ${
                      vision.personalDataUnlocked ? "Personal data unlocked" : "Read-only check"
                    }`
                  : "Not set up yet"}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium ${
            isCameraActive
              ? "bg-emerald-500/15 text-emerald-300"
              : "bg-background text-muted-foreground"
          }`}
        >
          {isCameraActive ? "Camera on" : "Camera off"}
        </span>
      </div>

      {vision.storageError && (
        <div
          role="alert"
          className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
          <span>
            {sanitizeUserErrorMessage(
              vision.storageError,
              "Could not save or load face profiles in this browser.",
            )}
          </span>
        </div>
      )}

      {vision.lastLearnedEvent && isCameraActive && (
        <div
          data-testid="home-adaptive-learning-badge"
          className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200"
        >
          <Sparkles className="size-3.5 shrink-0 text-emerald-400" />
          <span>
            {vision.lastLearnedEvent.refreshed ? "Refined" : "Learned"} new angle for{" "}
            <strong>{vision.lastLearnedEvent.name}</strong> ({vision.lastLearnedEvent.totalSamples}/
            {maxGallery})
          </span>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={handleToggleCamera}>
          {isCameraActive ? <CameraOff className="size-3.5" /> : <Camera className="size-3.5" />}
          {isCameraActive ? "Stop" : "Start Camera"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={checkingFace ? "secondary" : "default"}
          onClick={() => void handleCheckFace()}
        >
          <ScanFace className="size-3.5" />
          {checkingFace && isCameraActive ? "Hide Preview" : "Check Face"}
        </Button>
        <Button type="button" size="sm" variant="ghost" asChild>
          <Link to="/vision">
            {vision.ownerProfile && !vision.ownerEditAuthorized ? (
              <Lock className="size-3.5" />
            ) : (
              <Users className="size-3.5" />
            )}
            {vision.ownerProfile ? "Owner Settings" : "Set Up Face"}
          </Link>
        </Button>
      </div>

      {checkingFace && (
        <div className="mt-3 space-y-2" data-testid="home-face-check-preview">
          <CameraView
            cameraState={vision.cameraState}
            cameraStream={vision.cameraStream}
            modelHealth={vision.modelHealth}
            tracks={vision.tracks}
            ownerVerified={vision.ownerVerification.ownerVerified}
            debugScores={vision.debugScores}
            onAttachVideo={vision.attachVideoElement}
            onStartCamera={() => void vision.startCameraWithConsent()}
            onRetry={() => void vision.retryVision()}
          />
          {vision.tracks.length > 0 && (
            <div className="space-y-2" data-testid="home-detected-people-list">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-medium text-muted-foreground">
                  {vision.tracks.length} person{vision.tracks.length === 1 ? "" : "s"} detected
                  separately
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[10px]"
                  onClick={() => {
                    setFeedback(null);
                    vision.recheckTracks();
                  }}
                >
                  <RefreshCw className="size-3" /> Recognize
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {vision.tracks.map((track) => {
                  const matched = track.match.state === "HIGH_CONFIDENCE_MATCH";
                  const unknown =
                    track.confirmed && !matched && track.match.state !== "LOW_QUALITY_FACE";
                  return (
                    <span
                      key={track.trackId}
                      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium ${
                        matched
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                          : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                      }`}
                    >
                      <span>
                        {track.label} · {track.displayStatus} ({track.trackId})
                      </span>
                      {unknown && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-0.5 rounded bg-primary/20 px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/30"
                          onClick={() => {
                            setEnrollingTrackId(track.trackId);
                            setPersonName("");
                            setRelationship("Friend");
                            setConsent(false);
                            setFeedback(null);
                          }}
                        >
                          <UserPlus className="size-2.5" /> Add
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>

              {feedback && (
                <p
                  className={`flex items-center gap-1 text-[11px] ${
                    feedback.kind === "ok" ? "text-emerald-300" : "text-amber-300"
                  }`}
                >
                  {feedback.kind === "ok" && <CheckCircle2 className="size-3 shrink-0" />}
                  <span>{feedback.text}</span>
                </p>
              )}

              {enrollingTrackId && (
                <div className="space-y-2 rounded-xl border border-border bg-background/75 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold">Add new face ({enrollingTrackId})</p>
                    <button
                      type="button"
                      className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                      aria-label="Close add face form"
                      onClick={() => {
                        setEnrollingTrackId(null);
                        setFeedback(null);
                      }}
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                  {vision.ownerProfile && !vision.ownerEditAuthorized ? (
                    <p className="flex items-center gap-1.5 text-[11px] text-amber-200">
                      <Lock className="size-3.5 shrink-0" />
                      <span>
                        Verify {vision.ownerProfile.name}&apos;s face first to add new people.
                      </span>
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Input
                          placeholder="Name"
                          aria-label="Person name"
                          value={personName}
                          onChange={(e) => setPersonName(e.target.value)}
                          className="h-8 text-xs"
                        />
                        <Input
                          placeholder="Relation (Friend)"
                          aria-label="Relationship"
                          value={relationship}
                          onChange={(e) => setRelationship(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                      <label className="flex items-start gap-1.5 text-[10px] text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                          className="mt-0.5 size-3 accent-primary"
                        />
                        <span>I confirm permission to save this face on my device.</span>
                      </label>
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[11px]"
                          onClick={() => setEnrollingTrackId(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={saving}
                          className="h-7 text-[11px]"
                          onClick={() => void handleSaveNewFace()}
                        >
                          {saving ? "Saving…" : "Save face"}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
