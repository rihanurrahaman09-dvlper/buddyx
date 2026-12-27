import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, Mic, Monitor, Square, Video, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { formatCaptureDuration, type CaptureRecordingKind } from "@/lib/pc-capture";

function formatRecordingLabel(kind: CaptureRecordingKind): string {
  switch (kind) {
    case "screen":
      return "Recording Screen";
    case "camera":
      return "Recording Camera Video";
    case "mic":
      return "Recording Mic";
    case "system_audio":
      return "Recording PC Sound";
  }
}

export function GlobalCaptureBar() {
  const {
    authenticated,
    captureState,
    takePcScreenshot,
    startCaptureRecording,
    stopCaptureRecording,
    importCapturedMediaFile,
    runPendingCaptureAction,
    dismissPendingCapture,
  } = useBuddyVoice();

  const [elapsedSec, setElapsedSec] = useState(0);
  const cameraPhotoInputRef = useRef<HTMLInputElement>(null);
  const nativeVideoInputRef = useRef<HTMLInputElement>(null);
  const uploadImageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const startedAt = captureState.recordingStartedAt;
    if (!captureState.recordingKind || !startedAt) {
      setElapsedSec(0);
      return;
    }
    const update = () => setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [captureState.recordingKind, captureState.recordingStartedAt]);

  const activeKind = captureState.recordingKind;
  const pending = captureState.pendingCaptureAction;

  if (!authenticated || (!activeKind && !pending)) {
    return null;
  }

  return (
    <div
      className="pointer-events-none fixed inset-x-3 top-3 z-[70] flex flex-col items-center gap-2"
      role="region"
      aria-label="Active capture controls"
    >
      <input
        ref={cameraPhotoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-label="Take camera photo"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importCapturedMediaFile(file, "screenshot");
        }}
      />
      <input
        ref={nativeVideoInputRef}
        type="file"
        accept="video/*"
        capture="environment"
        className="hidden"
        aria-label="Record native camera video"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importCapturedMediaFile(file, "camera_video");
        }}
      />
      <input
        ref={uploadImageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="Pick image file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importCapturedMediaFile(file, "screenshot");
        }}
      />

      {activeKind && (
        <div
          data-testid="global-recording-bar"
          className="pointer-events-auto flex w-full max-w-md flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/45 bg-card/95 px-3.5 py-2.5 shadow-lg backdrop-blur-xl"
        >
          <div className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-destructive" />
            <span className="text-xs font-semibold text-foreground">
              {formatRecordingLabel(activeKind)} · {formatCaptureDuration(elapsedSec)}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            className="h-8 gap-1.5 px-3 text-xs"
            onClick={stopCaptureRecording}
          >
            <Square className="size-3.5" /> Stop &amp; Save
          </Button>
        </div>
      )}

      {pending && (
        <div
          data-testid="global-pending-capture-bar"
          className="pointer-events-auto flex w-full max-w-lg flex-wrap items-center justify-between gap-2 rounded-2xl border border-primary/45 bg-card/95 px-3.5 py-2.5 shadow-lg backdrop-blur-xl"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Camera className="size-4 shrink-0 text-primary" />
            <p className="text-xs font-medium text-foreground">
              {pending === "screenshot"
                ? "Tap Allow to capture a PC window or pick a photo:"
                : pending === "screen"
                  ? "Tap Allow to pick your screen, or start camera/app video:"
                  : pending === "camera"
                    ? "Tap Allow to start camera video recording:"
                    : pending === "mic"
                      ? "Tap Allow to start microphone recording:"
                      : "Tap Allow to pick tab/screen sound (or record mic):"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              className="h-8 px-3 text-xs"
              onClick={() => void runPendingCaptureAction()}
            >
              Allow &amp; Run
            </Button>
            {pending === "screenshot" && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 px-2.5 text-xs"
                  onClick={() => void takePcScreenshot({ saveToFiles: true, preferAppView: true })}
                >
                  <Monitor className="size-3.5" /> App View
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 px-2.5 text-xs"
                  onClick={() => cameraPhotoInputRef.current?.click()}
                >
                  <Camera className="size-3.5" /> Camera
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 px-2.5 text-xs"
                  onClick={() => uploadImageInputRef.current?.click()}
                >
                  <ImagePlus className="size-3.5" /> Image
                </Button>
              </>
            )}
            {(pending === "screen" || pending === "camera") && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 px-2.5 text-xs"
                  onClick={() => void startCaptureRecording("camera")}
                >
                  <Video className="size-3.5" /> Camera Video
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 px-2.5 text-xs"
                  onClick={() => nativeVideoInputRef.current?.click()}
                >
                  <Camera className="size-3.5" /> Phone Cam
                </Button>
              </>
            )}
            {pending === "system_audio" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1 px-2.5 text-xs"
                onClick={() => void startCaptureRecording("mic")}
              >
                <Mic className="size-3.5" /> Record Mic
              </Button>
            )}
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7 shrink-0"
              aria-label="Dismiss capture prompt"
              onClick={dismissPendingCapture}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
