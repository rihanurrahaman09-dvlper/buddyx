import { useEffect, useRef } from "react";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import {
  Camera,
  ClipboardPaste,
  ExternalLink,
  ImagePlus,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Pause,
  Phone,
  PhoneOff,
  Play,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { Button } from "@/components/ui/button";
import { readClipboardImageFromNavigator } from "@/lib/vision-capture";
import { readStoredWakeConsent, writeStoredWakeConsent } from "@/lib/wake-word";
import { InlineCameraFacePanel } from "@/vision/components/InlineCameraFacePanel";
import { BuddyAvatar } from "./BuddyAvatar";
import { NewsBriefingCard } from "./NewsBriefingCard";
import { VoiceWave } from "./VoiceWave";

export function AssistantVoice({
  name,
  showAvatar,
  compact = false,
}: {
  name: string;
  showAvatar: boolean;
  compact?: boolean;
}) {
  const {
    voice,
    wake,
    captions,
    draft,
    setDraft,
    liveNews,
    setLiveNews,
    usage,
    thinking,
    ttsSpeaking,
    paused,
    consent,
    setConsent,
    avatarState,
    avatarMood,
    avatarLevel,
    avatarKind,
    animeCharacterId,
    avatarGender,
    avatarStyle,
    avatarColor,
    avatarAccessory,
    wakePhrase,
    canStart,
    autoSleepWakeMode,
    setAutoSleepWakeMode,
    captureState,
    runPendingCaptureAction,
    dismissPendingCapture,
    visualMode,
    visualStream,
    visualCameraFacing,
    visualImagePreview,
    screenFallbackOpen,
    setScreenFallbackOpen,
    startVisualMode,
    flipVisualCamera,
    shareScreenImage,
    stopVisualMode,
    startVoice,
    stopVoice,
    pauseVoice,
    resumeVoice,
    reviewDraft,
  } = useBuddyVoice();

  const visualVideoRef = useRef<HTMLVideoElement>(null);
  const screenFileInputRef = useRef<HTMLInputElement>(null);
  const isEmbeddedFrame = typeof window !== "undefined" && window.self !== window.top;

  useEffect(() => {
    const video = visualVideoRef.current;
    if (!video || !visualStream) return;
    video.srcObject = visualStream;
    void video.play().catch(() => {});
  }, [visualStream]);

  async function handlePasteScreenClick() {
    const image = await readClipboardImageFromNavigator();
    if (image) {
      await shareScreenImage(image);
      return;
    }
    toast.info("Press Ctrl+V (or take a snip with Win+Shift+S then Ctrl+V) to share your screen.");
  }

  const listening = wake.status === "listening";
  const statusText = voice.speaking
    ? "BuddyX is speaking"
    : ttsSpeaking
      ? "Reading reply aloud"
      : paused
        ? "Voice paused"
        : thinking
          ? "Thinking on your request"
          : listening
            ? `Wake mode · Listening for ${wakePhrase}`
            : voice.status === "connecting"
              ? "Connecting voice"
              : voice.status === "stopping"
                ? "Ending voice"
                : voice.status === "connected"
                  ? voice.muted
                    ? "Voice connected · Muted"
                    : "Voice connected · Listening"
                  : `Ready for you, ${name}`;

  const activeStage =
    avatarState === "speaking" || avatarState === "listening" || avatarState === "thinking";

  return (
    <section
      className={`buddy-panel-enter relative flex flex-col items-center text-center ${
        compact ? "gap-2" : "gap-3"
      }`}
    >
      <p role="status" className="text-xs font-medium text-muted-foreground">
        {statusText}
      </p>

      {showAvatar && (
        <div
          className={`relative rounded-3xl border px-5 py-4 transition-all duration-300 ${
            avatarState === "speaking"
              ? "border-primary/45 bg-card/90 shadow-glow"
              : activeStage
                ? "border-primary/25 bg-card/65"
                : "border-border/60 bg-card/45"
          }`}
        >
          <BuddyAvatar
            state={avatarState}
            mood={avatarMood}
            avatarKind={avatarKind}
            animeCharacterId={animeCharacterId}
            gender={avatarGender}
            robotStyle={avatarStyle}
            robotColor={avatarColor}
            accessory={avatarAccessory}
            level={avatarLevel}
            className={compact ? "!h-32 !w-32 sm:!h-36 sm:!w-36" : ""}
          />
          <div className="mt-1.5 flex items-center justify-center">
            <VoiceWave state={avatarState} level={avatarLevel} compact={compact} />
          </div>
        </div>
      )}

      {!showAvatar && activeStage && (
        <div className="my-2 rounded-2xl border border-primary/30 bg-card/80 px-5 py-3 shadow-glow">
          <VoiceWave state={avatarState} level={avatarLevel} compact={compact} />
        </div>
      )}

      {!compact && <h1 className="font-display text-3xl font-semibold">BuddyX</h1>}

      <div className="flex flex-wrap justify-center gap-2">
        {canStart ? (
          <>
            {paused ? (
              <Button size={compact ? "sm" : "default"} onClick={resumeVoice}>
                <Play className="size-3.5" /> Resume voice
              </Button>
            ) : (
              <Button size={compact ? "sm" : "default"} onClick={startVoice}>
                <Phone className="size-3.5" /> Start voice
              </Button>
            )}
            <Button
              size={compact ? "sm" : "default"}
              variant="outline"
              onClick={() => {
                if (listening || wake.status === "starting") {
                  wake.stop();
                } else if (readStoredWakeConsent()) {
                  wake.start();
                } else {
                  setConsent(true);
                }
              }}
            >
              <Mic className="size-3.5" />
              {listening || wake.status === "starting" ? "Disable wake" : "Wake mode"}
            </Button>
          </>
        ) : (
          <>
            <Button
              size={compact ? "sm" : "default"}
              variant="outline"
              disabled={voice.status !== "connected"}
              onClick={() => voice.setMuted(!voice.muted)}
            >
              {voice.muted ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
              {voice.muted ? "Unmute" : "Mute"}
            </Button>
            <Button
              size={compact ? "sm" : "default"}
              variant="outline"
              disabled={voice.status === "stopping"}
              onClick={pauseVoice}
            >
              <Pause className="size-3.5" /> Pause
            </Button>
            <Button
              size={compact ? "sm" : "default"}
              variant={visualMode === "camera" ? "default" : "outline"}
              disabled={voice.status !== "connected"}
              aria-label={visualMode === "camera" ? "Stop live camera" : "Turn on live camera"}
              onClick={() => void startVisualMode("camera")}
            >
              {visualMode === "camera" ? (
                <VideoOff className="size-3.5" />
              ) : (
                <Video className="size-3.5" />
              )}
              {visualMode === "camera" ? "Stop Cam" : "Live Cam"}
            </Button>
            <Button
              size={compact ? "sm" : "default"}
              variant={visualMode === "screen" ? "default" : "outline"}
              disabled={voice.status !== "connected"}
              aria-label={visualMode === "screen" ? "Stop screen share" : "Share screen"}
              onClick={() => void startVisualMode("screen")}
            >
              {visualMode === "screen" ? (
                <MonitorOff className="size-3.5" />
              ) : (
                <Monitor className="size-3.5" />
              )}
              {visualMode === "screen" ? "Stop Screen" : "Screen"}
            </Button>
            <Button
              size={compact ? "sm" : "default"}
              variant="destructive"
              disabled={voice.status === "stopping"}
              onClick={stopVoice}
            >
              <PhoneOff className="size-3.5" /> End
            </Button>
          </>
        )}
      </div>

      <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border/70 bg-card/70 px-3 py-1.5 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-accent/50">
        <input
          type="checkbox"
          checked={autoSleepWakeMode}
          onChange={(e) => setAutoSleepWakeMode(e.target.checked)}
          className="size-3.5 accent-primary"
        />
        <span>Go sleep (Wake mode)</span>
        <span className="text-[11px] text-muted-foreground">
          · {autoSleepWakeMode ? "Sleep when idle" : "Continuous mode"}
        </span>
      </label>

      {captureState.pendingCaptureAction && (
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-primary/35 bg-primary/10 px-3 py-2 text-xs">
          <Camera className="size-3.5 text-primary" />
          <span className="font-medium text-foreground">
            Click to finish{" "}
            {captureState.pendingCaptureAction === "screenshot"
              ? "PC screenshot"
              : captureState.pendingCaptureAction === "screen"
                ? "screen recording"
                : captureState.pendingCaptureAction === "mic"
                  ? "mic recording"
                  : "PC sound recording"}
          </span>
          <Button
            type="button"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={() => void runPendingCaptureAction()}
          >
            Allow &amp; Capture
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-6"
            aria-label="Dismiss pending capture"
            onClick={dismissPendingCapture}
          >
            <X className="size-3" />
          </Button>
        </div>
      )}

      <input
        ref={screenFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="Choose screenshot image to share"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void shareScreenImage(file);
        }}
      />

      {voice.status === "connected" && visualStream && visualMode === "camera" && (
        <InlineCameraFacePanel
          stream={visualStream}
          facingMode={visualCameraFacing}
          onFlipCamera={() => void flipVisualCamera()}
          onStopCamera={stopVisualMode}
        />
      )}

      {voice.status === "connected" &&
        (visualStream || visualImagePreview) &&
        visualMode === "screen" && (
          <div className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-card/85 p-2 shadow-sm">
            <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded-xl border bg-black">
              {visualStream ? (
                <video
                  ref={visualVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="size-full object-cover"
                />
              ) : (
                <img
                  src={visualImagePreview ?? undefined}
                  alt="Shared screen snapshot"
                  className="size-full object-cover"
                />
              )}
              <span className="absolute left-1.5 top-1 inline-flex items-center gap-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-semibold">
                <span className="size-1.5 animate-pulse rounded-full bg-red-500" />
                {visualImagePreview ? "Snapshot" : "Screen"}
              </span>
            </div>
            <div className="text-left">
              <p className="text-xs font-medium">
                {visualImagePreview ? "Screen snapshot shared" : "Screen is shared"}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {visualImagePreview
                  ? "Press Ctrl+V anytime to refresh what BuddyX sees."
                  : "BuddyX can see and guide you live."}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {visualImagePreview && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => void handlePasteScreenClick()}
                    >
                      <ClipboardPaste className="size-3" /> Update (Ctrl+V)
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => screenFileInputRef.current?.click()}
                    >
                      <ImagePlus className="size-3" /> Pick image
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px] text-destructive"
                  onClick={stopVisualMode}
                >
                  Stop sharing
                </Button>
              </div>
            </div>
          </div>
        )}

      {voice.status === "connected" && screenFallbackOpen && (
        <div
          role="region"
          aria-label="Screenshot screen share fallback"
          className="w-full max-w-md rounded-2xl border border-amber-500/35 bg-card/90 p-3 text-left shadow-sm"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Monitor className="size-4 shrink-0 text-amber-500" />
              <p className="text-xs font-semibold">Share your screen with BuddyX</p>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-6 shrink-0"
              aria-label="Dismiss screen share help"
              onClick={() => setScreenFallbackOpen(false)}
            >
              <X className="size-3.5" />
            </Button>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            Live OS screen capture is blocked in this window. Paste a screenshot (Ctrl+V) or pick an
            image file so BuddyX can see your screen live.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => void handlePasteScreenClick()}
            >
              <ClipboardPaste className="size-3.5" /> Paste Screen (Ctrl+V)
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              onClick={() => screenFileInputRef.current?.click()}
            >
              <ImagePlus className="size-3.5" /> Choose Screenshot
            </Button>
            {isEmbeddedFrame && typeof window !== "undefined" && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                <ExternalLink className="size-3" /> Open Full Tab
              </a>
            )}
          </div>
        </div>
      )}

      <audio ref={voice.audioRef} className="hidden" aria-label="BuddyX voice playback" />
      {voice.playbackBlocked && (
        <Button size="sm" variant="outline" onClick={voice.resumePlayback}>
          <Play className="size-3.5" /> Play voice
        </Button>
      )}
      {(voice.error || wake.error) && (
        <p role="alert" className="max-w-lg text-xs text-destructive">
          {sanitizeUserErrorMessage(
            voice.error || wake.error,
            "Voice is unavailable right now. Please try again.",
          )}
        </p>
      )}
      {usage !== null && (
        <p className="text-xs tabular-nums text-muted-foreground">
          Voice usage: {usage.toFixed(0)}s{voice.finalized === false ? " · unconfirmed" : ""}
        </p>
      )}

      {captions.length > 0 && (
        <div
          className="max-h-36 w-full max-w-xl space-y-1.5 overflow-y-auto rounded-xl border border-border/80 bg-card/70 p-3 text-left"
          aria-label="Voice captions"
        >
          {captions.map((c, i) => (
            <p key={i} className="text-xs leading-relaxed">
              <span
                className={
                  c.role === "user"
                    ? "font-medium text-muted-foreground"
                    : "font-semibold text-primary"
                }
              >
                {c.role === "user" ? "You" : "BuddyX"}:{" "}
              </span>
              {c.text}
            </p>
          ))}
        </div>
      )}

      {draft && (
        <div className="w-full max-w-xl space-y-2 rounded-xl border bg-card p-3 text-left">
          <p className="text-xs font-semibold text-primary">Prepared command · not saved yet</p>
          <p className="text-xs">{draft}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => reviewDraft(draft)}>
              <MessageSquare className="size-3.5" /> Review
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {liveNews && liveNews.articles.length > 0 && (
        <div className="w-full max-w-xl">
          <NewsBriefingCard
            region={liveNews.region}
            query={liveNews.query}
            articles={liveNews.articles}
            onDismiss={() => setLiveNews(null)}
          />
        </div>
      )}

      {consent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/90 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wake-title"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-5 text-left">
            <div className="flex items-center justify-between">
              <h2 id="wake-title" className="text-base font-semibold">
                {wakePhrase} listening
              </h2>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Close listening consent"
                onClick={() => setConsent(false)}
              >
                <X className="size-4" />
              </Button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Microphone stays on while this page is open to detect “{wakePhrase}” or “Hey Buddy”
              and start a live voice call. It stops automatically if you close the page.
            </p>
            <Button
              className="w-full"
              size="sm"
              onClick={() => {
                writeStoredWakeConsent(true);
                setConsent(false);
                wake.start();
              }}
            >
              Allow wake listening
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
