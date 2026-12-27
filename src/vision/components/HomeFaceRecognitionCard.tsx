import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Camera, CameraOff, Lock, ScanFace, Sparkles, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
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

  const isCameraActive = vision.cameraState.status === "active";
  const maxGallery = VISION_CONFIG.adaptiveLearning.maxGallerySize;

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
          <span>{vision.storageError}</span>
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
            <div className="space-y-1.5" data-testid="home-detected-people-list">
              <p className="text-[10px] font-medium text-muted-foreground">
                {vision.tracks.length} person{vision.tracks.length === 1 ? "" : "s"} detected
                separately
              </p>
              <div className="flex flex-wrap gap-1.5">
                {vision.tracks.map((track) => (
                  <span
                    key={track.trackId}
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                      track.match.state === "HIGH_CONFIDENCE_MATCH"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                        : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                    }`}
                  >
                    {track.label} · {track.displayStatus} ({track.trackId})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
