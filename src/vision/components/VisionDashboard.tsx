import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CameraOff,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { VISION_CONFIG } from "../config/vision.config";
import { useVisionContext } from "../context/VisionContext";
import { PrivacyGate } from "../privacy/PrivacyGate";
import { CameraView } from "./CameraView";
import { OwnerEnrollment } from "./OwnerEnrollment";
import { PersonEnrollment } from "./PersonEnrollment";
import { PrivacyStatus } from "./PrivacyStatus";
import { RecognitionStatus } from "./RecognitionStatus";
import { SceneMemoryPanel } from "./SceneMemoryPanel";
import { UnknownPersonPrompt } from "./UnknownPersonPrompt";

export function VisionDashboard() {
  const vision = useVisionContext();
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);

  const lockOwnerSettingsRef = useRef(vision.lockOwnerSettings);
  useEffect(() => {
    lockOwnerSettingsRef.current = vision.lockOwnerSettings;
  }, [vision.lockOwnerSettings]);

  // Lock Vision settings when leaving the /vision option (safe under React StrictMode remounts).
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && !window.location.pathname.startsWith("/vision")) {
        lockOwnerSettingsRef.current();
      }
    };
  }, []);

  const cameraActive = vision.cameraState.status === "active";
  const embedderReady = vision.modelHealth.embedder === "ready";
  const hasOwner = Boolean(vision.ownerProfile);
  const settingsLocked = hasOwner && !vision.ownerEditAuthorized;

  if (!vision.storageHydrated) {
    return (
      <div className="flex min-h-[320px] flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin text-primary" /> Loading saved face profiles...
      </div>
    );
  }

  // Strict Owner-Only Lock Screen: when an owner profile is enrolled and the live viewer is NOT
  // verified as the owner alone, keep ALL add/edit/delete/purge controls completely unmounted.
  if (settingsLocked && vision.ownerProfile) {
    const unknownPresent = vision.tracks.some(
      (t) => t.confirmed && t.match.state === "UNKNOWN_PERSON",
    );
    const nonOwnerPresent = vision.tracks.some(
      (t) => t.confirmed && t.match.state === "HIGH_CONFIDENCE_MATCH" && !t.match.isOwner,
    );
    const uncertainPresent = vision.tracks.some((t) => t.match.state === "UNCERTAIN_MATCH");

    let statusText = "Start the camera and look directly at it to unlock settings.";
    if (cameraActive) {
      if (nonOwnerPresent) {
        statusText = `Access locked — only ${vision.ownerProfile.name} can edit face profiles.`;
      } else if (unknownPresent) {
        statusText = `Unknown face detected — editing remains locked to ${vision.ownerProfile.name}.`;
      } else if (uncertainPresent) {
        statusText = "Match uncertain — face the camera clearly in good lighting.";
      } else if (vision.tracks.length > 0) {
        statusText = `Verifying ${vision.ownerProfile.name}...`;
      } else {
        statusText = `Waiting for ${vision.ownerProfile.name} in camera view...`;
      }
    }

    const progressPct = Math.min(
      100,
      Math.round(
        (vision.ownerVerification.consistentFrames /
          Math.max(1, vision.ownerVerification.requiredFrames)) *
          100,
      ),
    );

    return (
      <div
        className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6"
        data-testid="owner-settings-lock"
      >
        <div className="mx-auto w-full max-w-2xl space-y-4">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div>
              <h1 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground sm:text-xl">
                <Lock className="size-5 text-amber-400" /> Owner Settings Locked
              </h1>
              <p className="text-xs text-muted-foreground">
                Unlock once with <strong>{vision.ownerProfile.name}</strong>&apos;s face (
                {vision.people.length} saved). Once unlocked, it stays open even when multiple
                people are on camera until you click Lock, ask BuddyX to lock it, or leave this
                screen.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="ghost" asChild>
                <Link to="/chat">
                  <ArrowLeft className="size-4" /> Home Check
                </Link>
              </Button>
              {cameraActive && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => vision.stopCameraOnly()}
                >
                  <CameraOff className="size-4" /> Stop Camera
                </Button>
              )}
            </div>
          </header>

          <CameraView
            cameraState={vision.cameraState}
            cameraStream={vision.cameraStream}
            modelHealth={vision.modelHealth}
            tracks={vision.tracks}
            ownerVerified={vision.ownerVerification.ownerVerified}
            debugScores={false}
            onAttachVideo={vision.attachVideoElement}
            onStartCamera={() => void vision.startCameraWithConsent()}
            onRetry={() => void vision.retryVision()}
          />

          <div
            className={`space-y-2 rounded-xl border px-3 py-2.5 text-xs ${
              nonOwnerPresent || unknownPresent
                ? "border-red-500/40 bg-red-500/10 text-red-200"
                : "border-amber-500/35 bg-amber-500/10 text-amber-200"
            }`}
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="size-4 shrink-0" />
              <span>{statusText}</span>
            </div>
            {cameraActive && !nonOwnerPresent && !unknownPresent && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] opacity-85">
                  <span>Verification progress</span>
                  <span>
                    {vision.ownerVerification.consistentFrames}/
                    {vision.ownerVerification.requiredFrames}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-background/50">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-all duration-150"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const unknownTracks = vision.tracks.filter(
    (t) =>
      t.confirmed &&
      t.match.state === "UNKNOWN_PERSON" &&
      !vision.dismissedUnknownTrackIds.includes(t.trackId),
  );

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <h1 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground sm:text-xl">
              <ScanFace className="size-5 text-primary" /> Face Recognition
            </h1>
            <p className="text-xs text-muted-foreground">
              {vision.ownerProfile
                ? `Unlocked for ${vision.ownerProfile.name} · ${vision.people.length} saved · Stays open until you lock or leave`
                : "Enroll your face once so BuddyX recognizes you automatically and locks editing to you."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasOwner && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => vision.lockOwnerSettings()}
                data-testid="lock-owner-settings-button"
              >
                <Lock className="size-3.5" /> Lock
              </Button>
            )}
            {!cameraActive ? (
              <Button
                type="button"
                size="sm"
                disabled={vision.purging || vision.cameraState.status === "requesting"}
                onClick={() => void vision.startCameraWithConsent()}
              >
                <Camera className="size-4" /> Start Camera
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={vision.purging}
                onClick={() => vision.stopCameraOnly()}
              >
                <CameraOff className="size-4" /> Stop Camera
              </Button>
            )}
            {confirmPurge ? (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={
                    vision.purging ||
                    !vision.authenticatedSessionValid ||
                    !vision.ownerEditAuthorized
                  }
                  onClick={async () => {
                    await vision.stopCameraAndPurge();
                    setConfirmPurge(false);
                  }}
                  data-testid="confirm-purge-button"
                >
                  <Trash2 className="size-4" /> Confirm Delete All
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={vision.purging}
                  onClick={() => setConfirmPurge(false)}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={
                  vision.purging || !vision.authenticatedSessionValid || !vision.ownerEditAuthorized
                }
                onClick={() => setConfirmPurge(true)}
                data-testid="stop-purge-button"
              >
                <Trash2 className="size-4" /> {vision.purging ? "Clearing..." : "Purge Data"}
              </Button>
            )}
          </div>
        </header>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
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

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-card/50 px-3 py-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                    cameraActive
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-background text-muted-foreground"
                  }`}
                >
                  Camera: {cameraActive ? "On" : "Off"}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                    embedderReady
                      ? "bg-emerald-500/15 text-emerald-300"
                      : vision.modelHealth.embedder === "unavailable"
                        ? "bg-red-500/15 text-red-300"
                        : "bg-background text-muted-foreground"
                  }`}
                >
                  Model: {vision.modelHealth.embedder}
                </span>
                <span className="inline-flex items-center gap-1 rounded bg-background px-1.5 py-0.5 font-medium text-foreground">
                  <ShieldCheck className="size-3 text-primary" />
                  {vision.storageStatus.persistentEncryptionActive
                    ? "Encrypted & permanent"
                    : "Session only"}
                </span>
              </div>
              {vision.tracks.length > 0 && (
                <span className="font-medium text-foreground">
                  {vision.tracks.length} face{vision.tracks.length === 1 ? "" : "s"} in view
                </span>
              )}
            </div>

            {vision.storageError && (
              <div
                role="alert"
                data-testid="vision-storage-error"
                className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-xs text-red-200"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" />
                <span>
                  {sanitizeUserErrorMessage(
                    vision.storageError,
                    "Could not save or load face profiles in this browser.",
                  )}
                </span>
              </div>
            )}

            {vision.lastLearnedEvent && (
              <div
                data-testid="vision-adaptive-learning-banner"
                className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
              >
                <Sparkles className="size-4 shrink-0 text-emerald-400" />
                <span>
                  {vision.lastLearnedEvent.refreshed ? "Refined" : "Learned"} new movement/angle for{" "}
                  <strong>{vision.lastLearnedEvent.name}</strong> (
                  {vision.lastLearnedEvent.totalSamples}/
                  {VISION_CONFIG.adaptiveLearning.maxGallerySize}
                  {vision.sessionLearnedTotal > 1
                    ? ` · ${vision.sessionLearnedTotal} updates this session`
                    : ""}
                  )
                </span>
              </div>
            )}

            {unknownTracks.length > 0 && (
              <div className="space-y-2.5" data-testid="unknown-prompts-container">
                {unknownTracks.map((track) => (
                  <UnknownPersonPrompt
                    key={track.trackId}
                    track={track}
                    authorizedToEnroll={vision.ownerEditAuthorized}
                    embedderReady={embedderReady}
                    onCaptureSample={vision.capturePersonSample}
                    onSavePerson={vision.savePersonEnrollment}
                    onSave={vision.enrollUnknownPerson}
                    onIgnore={vision.dismissUnknownTrack}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <OwnerEnrollment
              cameraActive={cameraActive}
              embedderReady={embedderReady}
              authorized={vision.ownerEditAuthorized}
              ownerProfile={vision.ownerProfile}
              onStartCamera={() => void vision.startCameraWithConsent()}
              onCaptureSample={vision.captureOwnerSample}
              onSaveOwner={vision.saveOwnerEnrollment}
              onDeleteOwner={vision.deleteEnrolledPerson}
            />

            <PersonEnrollment
              people={vision.people}
              incompatibleProfileCount={vision.incompatibleProfileCount}
              storageStatus={vision.storageStatus}
              cameraActive={cameraActive}
              embedderReady={embedderReady}
              authorized={vision.ownerEditAuthorized}
              onCapturePersonSample={vision.capturePersonSample}
              onSavePersonEnrollment={vision.savePersonEnrollment}
              onUpdatePerson={vision.updatePersonDetails}
              onDeletePerson={vision.deleteEnrolledPerson}
            />
          </div>
        </div>

        <div className="rounded-2xl border border-border/70 bg-card/40">
          <button
            type="button"
            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
          >
            <span className="flex items-center gap-2">
              <Lock className="size-3.5" /> Privacy, Scores &amp; Scene Memory
            </span>
            {showAdvanced ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>

          {showAdvanced && (
            <div className="space-y-4 border-t border-border/60 p-4">
              <div className="grid gap-4 lg:grid-cols-2">
                <PrivacyStatus privacy={vision.privacy} />
                <PrivacyGate title="Private Owner Brief">
                  <div
                    className="space-y-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-4"
                    data-testid="sensitive-owner-panel"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <Lock className="size-4 text-emerald-400" /> Sensitive Panel Unlocked
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Unlocks while the verified owner is alone in frame. Hides immediately if an
                      unknown, uncertain, or other person appears.
                    </p>
                  </div>
                </PrivacyGate>
              </div>

              <RecognitionStatus
                modelHealth={vision.modelHealth}
                tracks={vision.tracks}
                ownerVerification={vision.ownerVerification}
                greetings={vision.greetings}
                debugScores={vision.debugScores}
                onToggleDebugScores={vision.setDebugScores}
                onDismissGreeting={vision.dismissGreeting}
              />

              <SceneMemoryPanel
                snapshots={vision.sceneSnapshots}
                events={vision.sceneEvents}
                summary={vision.sceneSummary}
                onClearScene={vision.purgeSceneOnly}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
