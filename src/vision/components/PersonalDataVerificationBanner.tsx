import { Camera, Lock, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useVisionContext } from "../context/VisionContext";
import { CameraView } from "./CameraView";

/**
 * Compact one-time-per-login verification banner rendered when the user asks
 * for personal/sensitive information (e.g., CA results, private info).
 * Asking for permission first, then opening the camera once they say/click "Okay, Verify".
 */
export function PersonalDataVerificationBanner() {
  const vision = useVisionContext();

  if (!vision.personalDataPromptOpen || !vision.ownerProfile || vision.personalDataUnlocked) {
    return null;
  }

  const cameraActive = vision.cameraState.status === "active";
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
      data-testid="personal-data-verify-banner"
      className="mx-auto mb-2 w-full max-w-3xl space-y-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-left"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <Lock className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-foreground">
              One-time face verification needed for personal data
            </p>
            <p className="text-[11px] text-muted-foreground">
              {cameraActive
                ? `Looking for ${vision.ownerProfile.name} to unlock personal data for this login session...`
                : `Open the camera to verify it's ${vision.ownerProfile.name}? You only need to do this once after logging in.`}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-6 shrink-0"
          aria-label="Cancel verification"
          onClick={() => vision.cancelPersonalDataVerification()}
        >
          <X className="size-3.5" />
        </Button>
      </div>

      {vision.pendingSensitiveQuery && (
        <p className="truncate rounded-lg bg-background/50 px-2.5 py-1 text-[11px] text-muted-foreground">
          Pending request: <span className="text-foreground">{vision.pendingSensitiveQuery}</span>
        </p>
      )}

      {!cameraActive ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => void vision.confirmPersonalDataVerification()}
            data-testid="okay-verify-button"
          >
            <Camera className="size-3.5" /> Okay, Verify
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => vision.cancelPersonalDataVerification()}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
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
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] text-amber-200">
              <span className="flex items-center gap-1">
                <ShieldCheck className="size-3" /> Verification progress
              </span>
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
        </div>
      )}
    </div>
  );
}
