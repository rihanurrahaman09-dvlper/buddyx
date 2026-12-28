import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TrackedFace } from "../types/face.types";
import type { VisionCameraState, VisionModelHealth } from "../types/vision.types";
import { CameraUnavailable } from "./CameraUnavailable";
import { FaceOverlay } from "./FaceOverlay";

export interface CameraViewProps {
  cameraState: VisionCameraState;
  cameraStream: MediaStream | null;
  modelHealth: VisionModelHealth;
  tracks: readonly TrackedFace[];
  ownerVerified: boolean;
  debugScores: boolean;
  onAttachVideo: (el: HTMLVideoElement | null) => void;
  onStartCamera: () => void;
  onRetry: () => void;
}

export function CameraView({
  cameraState,
  cameraStream,
  modelHealth,
  tracks,
  ownerVerified,
  debugScores,
  onAttachVideo,
  onStartCamera,
  onRetry,
}: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoNode, setVideoNode] = useState<HTMLVideoElement | null>(null);
  const [nativeRatio, setNativeRatio] = useState<string>("16 / 9");

  useEffect(() => {
    const el = videoRef.current;
    setVideoNode(el);
    onAttachVideo(el);
    if (el && cameraStream) {
      el.srcObject = cameraStream;
      void el.play().catch(() => {});
    } else if (el) {
      el.srcObject = null;
    }
    return () => {
      onAttachVideo(null);
    };
  }, [cameraStream, onAttachVideo]);

  useEffect(() => {
    if (cameraState.width > 0 && cameraState.height > 0) {
      setNativeRatio(`${cameraState.width} / ${cameraState.height}`);
    }
  }, [cameraState.width, cameraState.height]);

  if (
    cameraState.status === "permission_denied" ||
    cameraState.status === "unavailable" ||
    cameraState.status === "error"
  ) {
    return <CameraUnavailable error={cameraState.error} onRetry={onRetry} />;
  }

  const isActive = cameraState.status === "active" && Boolean(cameraStream);
  const isRequesting = cameraState.status === "requesting";
  const mirrored = cameraState.facingMode !== "environment";

  return (
    <div className="relative flex items-center justify-center overflow-hidden rounded-2xl border border-border bg-black/95">
      {isActive ? (
        <div className="relative mx-auto w-full max-h-[65vh]" style={{ aspectRatio: nativeRatio }}>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            aria-label="Live vision camera feed"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setNativeRatio(`${v.videoWidth} / ${v.videoHeight}`);
              }
            }}
            className={`size-full object-contain ${mirrored ? "-scale-x-100" : ""}`}
          />
          <FaceOverlay
            faces={tracks}
            ownerVerified={ownerVerified}
            mirrored={mirrored}
            showDebugScore={debugScores}
            showLandmarks={true}
            videoEl={videoNode}
            fit="contain"
          />
          {modelHealth.detector === "loading" && (
            <div className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-background/85 px-2.5 py-1 text-[11px] font-medium text-foreground">
              <Loader2 className="size-3 animate-spin" /> Starting face detection...
            </div>
          )}
          {modelHealth.detector === "ready" && modelHealth.embedder === "loading" && (
            <div className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-background/85 px-2.5 py-1 text-[11px] font-medium text-foreground">
              <Loader2 className="size-3 animate-spin" /> Loading recognition model...
            </div>
          )}
          {modelHealth.embedder === "unavailable" && (
            <div className="absolute bottom-3 left-3 max-w-sm rounded-lg border border-amber-500/45 bg-background/90 px-2.5 py-1.5 text-[11px] text-amber-300">
              Face detector active, but recognition model failed to load (MODEL_UNAVAILABLE).
              Matching is paused safely.
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-[260px] w-full flex-col items-center justify-center px-6 py-10 text-center">
          <div className="mb-3 flex size-14 items-center justify-center rounded-full border border-border bg-card/80 text-muted-foreground">
            {isRequesting ? (
              <Loader2 className="size-6 animate-spin text-primary" />
            ) : (
              <Camera className="size-6" />
            )}
          </div>
          <h3 className="text-base font-semibold text-foreground">
            {isRequesting ? "Starting camera..." : "Camera is off"}
          </h3>
          <div className="mt-2 flex max-w-md items-start gap-2 rounded-xl border border-border/80 bg-card/60 p-3 text-left text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
            <p>
              Processed live on your device. No raw video or photos are saved. Saved face profiles
              stay encrypted in this browser across refreshes.
            </p>
          </div>
          <Button type="button" className="mt-4" disabled={isRequesting} onClick={onStartCamera}>
            <Camera className="size-4" /> Start Camera
          </Button>
        </div>
      )}
    </div>
  );
}
