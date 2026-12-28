import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Camera,
  ClipboardPaste,
  Download,
  FolderOpen,
  FolderPlus,
  ImagePlus,
  Mic,
  Monitor,
  MonitorOff,
  Smartphone,
  Square,
  Trash2,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import { formatBytesCompact, formatCaptureDuration } from "@/lib/pc-capture";
import { extractClipboardImageFile, readClipboardImageFromNavigator } from "@/lib/vision-capture";

export const Route = createFileRoute("/_authenticated/capture")({
  head: () => ({ meta: [{ title: "Capture & Recorder — BuddyX" }] }),
  component: CapturePage,
});

function CapturePage() {
  const {
    deviceCapabilities,
    captureState,
    hasReusableScreenPermission,
    releaseReusableScreenCapture,
    takePcScreenshot,
    startCaptureRecording,
    stopCaptureRecording,
    importCapturedMediaFile,
    runPendingCaptureAction,
    dismissPendingCapture,
    saveCaptureClipboardImage,
    saveCaptureToFiles,
    deleteCaptureEntry,
  } = useBuddyVoice();

  const [elapsedSec, setElapsedSec] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraPhotoInputRef = useRef<HTMLInputElement>(null);
  const nativeVideoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = extractClipboardImageFile(e.clipboardData);
      if (!file) return;
      e.preventDefault();
      void saveCaptureClipboardImage(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [saveCaptureClipboardImage]);

  async function handlePasteScreenshot() {
    const blob = await readClipboardImageFromNavigator();
    if (blob) {
      await saveCaptureClipboardImage(blob);
      return;
    }
    toast.info("Press Ctrl+V (or take a snip with Win+Shift+S then Ctrl+V) to save a screenshot.");
  }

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
  const activeLabel =
    activeKind === "screen"
      ? "Screen"
      : activeKind === "camera"
        ? "Camera Video"
        : activeKind === "mic"
          ? "Mic"
          : "PC Sound";

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary">
              <Video className="size-3.5" /> Any-Device Capture &amp; Recorder
            </p>
            <h1 className="font-display text-2xl font-semibold tracking-tight">
              Screenshots &amp; Video / Audio Recording
            </h1>
            <p className="text-sm text-muted-foreground">
              PNG screenshots auto-save into <strong>Captures Pics</strong> and screen/camera videos
              auto-save into <strong>Captures Videos</strong> — grant screen access once on desktop
              to snap whole-PC screenshots without re-confirming.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasReusableScreenPermission && (
              <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300">
                <Monitor className="size-3.5" />
                <span>Whole-PC Screen Ready</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-[11px] text-emerald-200 hover:bg-emerald-500/20 hover:text-white"
                  onClick={() => releaseReusableScreenCapture()}
                >
                  <MonitorOff className="size-3" /> Stop Screen Access
                </Button>
              </div>
            )}
            <Button type="button" variant="outline" size="sm" className="gap-1.5" asChild>
              <Link to="/files">
                <FolderOpen className="size-3.5" /> Open Captures Folders
              </Link>
            </Button>
            {activeKind && (
              <div className="flex items-center gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 px-3.5 py-2">
                <span className="size-2.5 animate-pulse rounded-full bg-destructive" />
                <span className="text-xs font-semibold text-destructive">
                  Recording {activeLabel} · {formatCaptureDuration(elapsedSec)}
                </span>
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-7 gap-1 px-2.5 text-xs"
                  onClick={() => stopCaptureRecording()}
                >
                  <Square className="size-3" /> Stop
                </Button>
              </div>
            )}
          </div>
        </header>

        {captureState.pendingCaptureAction && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/40 bg-primary/10 px-4 py-3 text-xs">
            <div className="flex items-center gap-2">
              <Camera className="size-4 text-primary" />
              <span className="font-medium text-foreground">
                Tap Allow &amp; Run to complete your voice{" "}
                {captureState.pendingCaptureAction === "screenshot"
                  ? "screenshot"
                  : captureState.pendingCaptureAction === "screen"
                    ? "screen recording"
                    : captureState.pendingCaptureAction === "camera"
                      ? "camera video recording"
                      : captureState.pendingCaptureAction === "mic"
                        ? "mic recording"
                        : "PC sound recording"}
                .
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                className="h-8 px-3 text-xs"
                onClick={() => void runPendingCaptureAction()}
              >
                Allow &amp; Run
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label="Dismiss capture prompt"
                onClick={dismissPendingCapture}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label="Pick screenshot image"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void saveCaptureClipboardImage(file);
          }}
        />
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
          aria-label="Record phone camera video"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importCapturedMediaFile(file, "camera_video");
          }}
        />

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col justify-between gap-3 rounded-2xl border bg-card/80 p-4">
            <div className="space-y-1">
              <div className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Camera className="size-4.5" />
              </div>
              <h2 className="font-display text-sm font-semibold">Screenshot / Photo (PNG)</h2>
              <p className="text-xs text-muted-foreground">
                Captures whole PC screen after one-time permission (or phone/app view) into Captures
                Pics.
              </p>
            </div>
            <div className="space-y-1.5">
              <Button
                type="button"
                className="w-full gap-1.5"
                onClick={() => void takePcScreenshot({ saveToFiles: true })}
              >
                <Camera className="size-4" /> Take PNG Screenshot
              </Button>
              <div className="grid grid-cols-3 gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 px-2 text-[11px]"
                  onClick={() => cameraPhotoInputRef.current?.click()}
                >
                  <Smartphone className="size-3" /> Camera
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 px-2 text-[11px]"
                  onClick={() => void handlePasteScreenshot()}
                >
                  <ClipboardPaste className="size-3" /> Paste
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 px-2 text-[11px]"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus className="size-3" /> Image
                </Button>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-2xl border bg-card/80 p-4">
            <div className="space-y-1">
              <div className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Monitor className="size-4.5" />
              </div>
              <h2 className="font-display text-sm font-semibold">Record Screen</h2>
              <p className="text-xs text-muted-foreground">
                {deviceCapabilities.hasDisplayCapture
                  ? "Record your desktop screen video & audio, or BuddyX view."
                  : "Records live BuddyX app view cleanly on phones & tablets."}
              </p>
            </div>
            {activeKind === "screen" ? (
              <Button
                type="button"
                variant="destructive"
                className="w-full gap-1.5"
                onClick={() => stopCaptureRecording()}
              >
                <Square className="size-4" /> Stop Screen Recording
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(activeKind)}
                className="w-full gap-1.5"
                onClick={() => void startCaptureRecording("screen")}
              >
                <Video className="size-4" /> Start Screen Record
              </Button>
            )}
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-2xl border bg-card/80 p-4">
            <div className="space-y-1">
              <div className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Video className="size-4.5" />
              </div>
              <h2 className="font-display text-sm font-semibold">Record Camera Video</h2>
              <p className="text-xs text-muted-foreground">
                Record live camera video with audio right inside the app on phone or laptop.
              </p>
            </div>
            <div className="space-y-1.5">
              {activeKind === "camera" ? (
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full gap-1.5"
                  onClick={() => stopCaptureRecording()}
                >
                  <Square className="size-4" /> Stop Video Recording
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(activeKind)}
                  className="w-full gap-1.5"
                  onClick={() => void startCaptureRecording("camera")}
                >
                  <Video className="size-4" /> Record Camera Video
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 w-full gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => nativeVideoInputRef.current?.click()}
              >
                <Smartphone className="size-3.5" /> Native Phone Cam App
              </Button>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-2xl border bg-card/80 p-4">
            <div className="space-y-1">
              <div className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Mic className="size-4.5" />
              </div>
              <h2 className="font-display text-sm font-semibold">Record Mic</h2>
              <p className="text-xs text-muted-foreground">
                Record a clean voice memo or note using your phone or PC microphone.
              </p>
            </div>
            {activeKind === "mic" ? (
              <Button
                type="button"
                variant="destructive"
                className="w-full gap-1.5"
                onClick={() => stopCaptureRecording()}
              >
                <Square className="size-4" /> Stop Mic Recording
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(activeKind)}
                className="w-full gap-1.5"
                onClick={() => void startCaptureRecording("mic")}
              >
                <Mic className="size-4" /> Start Mic Record
              </Button>
            )}
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-2xl border bg-card/80 p-4">
            <div className="space-y-1">
              <div className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Volume2 className="size-4.5" />
              </div>
              <h2 className="font-display text-sm font-semibold">Record Device Sound</h2>
              <p className="text-xs text-muted-foreground">
                {deviceCapabilities.hasDisplayCapture
                  ? "Capture audio playing on your PC (tick Share audio in picker)."
                  : "Captures ambient & speaker audio via mic on mobile browsers."}
              </p>
            </div>
            {activeKind === "system_audio" ? (
              <Button
                type="button"
                variant="destructive"
                className="w-full gap-1.5"
                onClick={() => stopCaptureRecording()}
              >
                <Square className="size-4" /> Stop Sound Record
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(activeKind)}
                className="w-full gap-1.5"
                onClick={() => void startCaptureRecording("system_audio")}
              >
                <Volume2 className="size-4" /> Start Sound Record
              </Button>
            )}
          </div>
        </section>

        {captureState.captureError && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            {sanitizeUserErrorMessage(
              captureState.captureError,
              "Could not capture media right now.",
            )}
          </div>
        )}

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold">
              Captured Screenshots &amp; Recordings ({captureState.captures.length})
            </h2>
          </div>

          {captureState.captures.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card/40 p-8 text-center text-sm text-muted-foreground">
              No captures yet. Use any button above or tell BuddyX: “Take a screenshot”, “Start
              video recording”, “Record camera video”, “Record my mic”, or “Record PC sound”.
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {captureState.captures.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-3 rounded-2xl border bg-card/80 p-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{item.title}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {item.kind.replace(/_/g, " ")} · {formatBytesCompact(item.sizeBytes)}
                          {item.durationSec > 0
                            ? ` · ${formatCaptureDuration(item.durationSec)}`
                            : ""}
                        </p>
                      </div>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        aria-label={`Delete ${item.title}`}
                        onClick={() => deleteCaptureEntry(item.id)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>

                    {item.kind === "screenshot" && (
                      <img
                        src={item.url}
                        alt={item.title}
                        className="max-h-56 w-full rounded-xl border bg-black/40 object-contain"
                      />
                    )}
                    {(item.kind === "screen_video" || item.kind === "camera_video") && (
                      <video
                        src={item.url}
                        controls
                        playsInline
                        className="max-h-56 w-full rounded-xl border bg-black"
                      />
                    )}
                    {(item.kind === "mic_audio" || item.kind === "system_audio") && (
                      <audio src={item.url} controls className="w-full" />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t pt-2.5">
                    <a
                      href={item.url}
                      download={item.title}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors hover:bg-accent"
                    >
                      <Download className="size-3.5" /> Download
                    </a>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => {
                        void saveCaptureToFiles(item.id).then((ok) => {
                          if (ok) toast.success(`Saved “${item.title}” into AI Files.`);
                        });
                      }}
                    >
                      <FolderPlus className="size-3.5" /> Save to AI Files
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
