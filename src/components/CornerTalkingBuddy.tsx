import { useEffect, useRef, useState } from "react";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import {
  Camera,
  ClipboardPaste,
  ExternalLink,
  ImagePlus,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Music,
  Pause,
  Phone,
  PhoneOff,
  Play,
  Video,
  VideoOff,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { readClipboardImageFromNavigator } from "@/lib/vision-capture";
import { readStoredWakeConsent, writeStoredWakeConsent } from "@/lib/wake-word";
import { InlineCameraFacePanel } from "@/vision/components/InlineCameraFacePanel";
import { BuddyAvatar } from "./BuddyAvatar";
import { MediaPlayer } from "./MediaPlayer";
import { VoiceWave } from "./VoiceWave";
import { Button } from "@/components/ui/button";

export function CornerTalkingBuddy() {
  const {
    voice,
    wake,
    captions,
    draft,
    setDraft,
    thinking,
    ttsSpeaking,
    paused,
    authenticated,
    activeMedia,
    controlActiveMedia,
    handleMediaEnded,
    mediaVolume,
    setMediaVolume,
    likedTracks,
    likeCurrentMedia,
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
    focusActive,
    setQuickCaptureOpen,
    autoSleepWakeMode,
    setAutoSleepWakeMode,
    consent,
    setConsent,
    captureState,
    runPendingCaptureAction,
    dismissPendingCapture,
    canStart,
    isLiveActive,
    fullViewVisible,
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
    dismissPaused,
    reviewDraft,
    openFullVoice,
  } = useBuddyVoice();
  const [collapsed, setCollapsed] = useState(false);
  const miniVisualRef = useRef<HTMLVideoElement>(null);
  const miniScreenFileInputRef = useRef<HTMLInputElement>(null);
  const isEmbeddedFrame = typeof window !== "undefined" && window.self !== window.top;

  useEffect(() => {
    const video = miniVisualRef.current;
    if (!video || !visualStream) return;
    video.srcObject = visualStream;
    void video.play().catch(() => {});
  }, [visualStream]);

  async function handleMiniPasteScreen() {
    const image = await readClipboardImageFromNavigator();
    if (image) {
      await shareScreenImage(image);
      return;
    }
    toast.info("Press Ctrl+V (or take a snip then Ctrl+V) to share your screen.");
  }

  const hasVoiceActivity =
    isLiveActive ||
    paused ||
    Boolean(draft) ||
    Boolean(voice.error) ||
    Boolean(wake.error) ||
    Boolean(captureState.pendingCaptureAction) ||
    Boolean(captureState.recordingKind) ||
    focusActive;
  const showTalkingCard = !fullViewVisible && (hasVoiceActivity || authenticated);
  const showMediaCard = Boolean(activeMedia);
  if (!showTalkingCard && !showMediaCard) return null;

  const isIdleMiniLauncher =
    !fullViewVisible && authenticated && !hasVoiceActivity && !showMediaCard;
  const lastCaption = captions.at(-1);
  const statusLabel = voice.speaking
    ? "BuddyX is talking"
    : ttsSpeaking
      ? "Reading aloud"
      : paused
        ? "BuddyX paused"
        : focusActive
          ? "Studying alongside you"
          : thinking
            ? "Thinking…"
            : voice.status === "connecting"
              ? "Connecting voice…"
              : voice.status === "stopping"
                ? "Ending voice…"
                : voice.status === "connected"
                  ? voice.muted
                    ? "Muted"
                    : "Listening to you"
                  : wake.status === "listening"
                    ? `Wake mode · ${wakePhrase}`
                    : draft
                      ? "Prepared command"
                      : "BuddyX mini voice";

  const wakeConsentDialog =
    !fullViewVisible && consent ? (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-background/90 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mini-wake-title"
      >
        <div className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-5 text-left">
          <div className="flex items-center justify-between">
            <h2 id="mini-wake-title" className="text-base font-semibold">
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
            Microphone stays on while this page is open to detect “{wakePhrase}” or “Hey Buddy” and
            start a live voice call. It stops automatically if you close the page.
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
    ) : null;

  if (isIdleMiniLauncher) {
    return (
      <>
        <div className="buddy-panel-enter fixed right-4 bottom-16 z-40 flex flex-col items-end gap-1.5 md:bottom-4">
          <div className="flex items-center gap-1.5 rounded-full border border-primary/30 bg-card/95 py-1.5 pr-1.5 pl-1.5 shadow-glow backdrop-blur-xl">
            <button
              type="button"
              onClick={startVoice}
              className="flex items-center gap-2 rounded-full px-1.5 py-0.5 text-left transition-colors hover:bg-accent/50"
              aria-label="Talk to BuddyX in mini mode"
            >
              <div className="relative size-8 shrink-0 overflow-hidden rounded-full bg-background/70">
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
                  className="!h-full !w-full"
                />
              </div>
              <span className="pr-1 text-xs font-semibold text-foreground">Talk to BuddyX</span>
            </button>
            <Button
              size="icon"
              variant="ghost"
              className="size-8 shrink-0 rounded-full"
              title={`Enable wake mode (${wakePhrase})`}
              aria-label="Enable wake mode"
              onClick={() => {
                if (readStoredWakeConsent()) {
                  wake.start();
                } else {
                  setConsent(true);
                }
              }}
            >
              <Mic className="size-3.5 text-primary" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-8 shrink-0 rounded-full"
              title="Quick-Capture Task (Alt + B)"
              aria-label="Quick-Capture task"
              onClick={() => setQuickCaptureOpen(true)}
            >
              <Zap className="size-3.5 text-primary" />
            </Button>
            <Button
              size="icon"
              className="size-8 shrink-0 rounded-full"
              aria-label="Start mini voice call"
              onClick={startVoice}
            >
              <Phone className="size-3.5" />
            </Button>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/90 px-2.5 py-1 text-[11px] font-medium text-muted-foreground shadow-sm backdrop-blur-md hover:text-foreground">
            <input
              type="checkbox"
              checked={autoSleepWakeMode}
              onChange={(e) => setAutoSleepWakeMode(e.target.checked)}
              className="size-3 accent-primary"
            />
            <span>Go sleep (Wake mode)</span>
          </label>
        </div>
        {wakeConsentDialog}
      </>
    );
  }

  return (
    <aside
      aria-label="BuddyX talking corner"
      className={`buddy-panel-enter fixed right-4 bottom-16 z-50 rounded-2xl border border-primary/30 bg-card/95 text-card-foreground shadow-glow backdrop-blur-xl md:bottom-4 ${
        collapsed
          ? "flex max-w-[calc(100vw-2rem)] items-center gap-2 p-2"
          : "w-[min(350px,calc(100vw-2rem))] space-y-2.5 p-3"
      }`}
    >
      {showTalkingCard && collapsed && (
        <>
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="flex min-w-0 items-center gap-2 rounded-xl px-1.5 py-1 text-left transition-colors hover:bg-accent/50"
            aria-label="Expand BuddyX corner talking view"
          >
            <div className="relative size-10 shrink-0 overflow-hidden rounded-xl bg-background/60 p-0.5">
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
                className="!h-full !w-full"
              />
            </div>
            <div className="min-w-0 pr-1">
              <p className="truncate text-xs font-semibold text-foreground">{statusLabel}</p>
              <div className="mt-1 flex items-center gap-2">
                <VoiceWave state={avatarState} level={avatarLevel} compact />
              </div>
            </div>
          </button>
          {activeMedia && (
            <div className="flex items-center gap-1 border-l pl-2">
              <Button
                size="icon"
                variant="outline"
                className="size-8 shrink-0"
                aria-label={activeMedia.playback === "playing" ? "Pause media" : "Play media"}
                onClick={() =>
                  void controlActiveMedia(activeMedia.playback === "playing" ? "pause" : "resume")
                }
              >
                {activeMedia.playback === "playing" ? (
                  <Pause className="size-3.5" />
                ) : (
                  <Play className="size-3.5" />
                )}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0"
                aria-label="Close media"
                onClick={() => void controlActiveMedia("close")}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          )}
          {paused ? (
            <Button
              size="sm"
              className="h-8 shrink-0 px-2.5 text-xs"
              aria-label="Resume BuddyX"
              onClick={resumeVoice}
            >
              <Play className="size-3.5" /> Resume
            </Button>
          ) : (
            !canStart && (
              <Button
                size="icon"
                variant="destructive"
                className="size-8 shrink-0"
                aria-label="End voice"
                onClick={stopVoice}
              >
                <PhoneOff className="size-4" />
              </Button>
            )
          )}
        </>
      )}

      {showTalkingCard && !collapsed && (
        <div>
          <div className="flex items-start gap-2.5">
            <div className="relative flex size-14 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-background/70 p-1">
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
                className="!h-full !w-full"
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="truncate text-xs font-semibold text-primary">{statusLabel}</span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    title="Quick-Capture Task (Alt + B)"
                    aria-label="Quick-Capture task"
                    onClick={() => setQuickCaptureOpen(true)}
                  >
                    <Zap className="size-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    title="Expand talking view"
                    aria-label="Expand talking view"
                    onClick={openFullVoice}
                  >
                    <Maximize2 className="size-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    title="Minimize corner buddy"
                    aria-label="Minimize corner buddy"
                    onClick={() => setCollapsed(true)}
                  >
                    <Minimize2 className="size-3.5" />
                  </Button>
                  {canStart && !isLiveActive && (paused || draft) && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label="Dismiss corner buddy"
                      onClick={() => {
                        dismissPaused();
                        setDraft(null);
                      }}
                    >
                      <X className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              <div className="mt-1 flex items-center gap-2">
                <VoiceWave state={avatarState} level={avatarLevel} compact />
              </div>

              {lastCaption && (
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {lastCaption.role === "user" ? "You: " : "BuddyX: "}
                  </span>
                  {lastCaption.text}
                </p>
              )}
            </div>
          </div>

          {(voice.error || wake.error) && (
            <p
              role="alert"
              className="mt-2 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
            >
              {sanitizeUserErrorMessage(
                voice.error || wake.error,
                "Voice is unavailable right now. Please try again.",
              )}
            </p>
          )}

          {draft && (
            <div className="mt-2 rounded-xl border border-border bg-background/70 p-2">
              <p className="text-[11px] font-semibold text-primary">Prepared command</p>
              <p className="mt-0.5 line-clamp-2 text-xs text-foreground">{draft}</p>
              <div className="mt-1.5 flex gap-1.5">
                <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => reviewDraft(draft)}>
                  <MessageSquare className="size-3.5" /> Review
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => setDraft(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {voice.playbackBlocked && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={voice.resumePlayback}
              >
                <Play className="size-3.5" /> Play voice
              </Button>
            )}
            {paused && canStart && !ttsSpeaking && (
              <Button size="sm" className="h-8 flex-1 text-xs" onClick={resumeVoice}>
                <Play className="size-3.5" /> Resume
              </Button>
            )}
            {ttsSpeaking && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 flex-1 text-xs"
                onClick={pauseVoice}
              >
                <Pause className="size-3.5" /> Pause
              </Button>
            )}
            {!canStart && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 flex-1 text-xs"
                  disabled={voice.status !== "connected"}
                  onClick={() => voice.setMuted(!voice.muted)}
                >
                  {voice.muted ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
                  {voice.muted ? "Unmute" : "Mute"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  disabled={voice.status === "stopping"}
                  onClick={pauseVoice}
                >
                  <Pause className="size-3.5" /> Pause
                </Button>
                <Button
                  size="sm"
                  variant={visualMode === "camera" ? "default" : "outline"}
                  className="h-8 px-2 text-xs"
                  disabled={voice.status !== "connected"}
                  aria-label={visualMode === "camera" ? "Stop live camera" : "Start live camera"}
                  onClick={() => void startVisualMode("camera")}
                >
                  {visualMode === "camera" ? (
                    <VideoOff className="size-3.5" />
                  ) : (
                    <Video className="size-3.5" />
                  )}
                </Button>
                <Button
                  size="sm"
                  variant={visualMode === "screen" ? "default" : "outline"}
                  className="h-8 px-2 text-xs"
                  disabled={voice.status !== "connected"}
                  aria-label={visualMode === "screen" ? "Stop screen share" : "Share screen"}
                  onClick={() => void startVisualMode("screen")}
                >
                  {visualMode === "screen" ? (
                    <MonitorOff className="size-3.5" />
                  ) : (
                    <Monitor className="size-3.5" />
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8 text-xs"
                  disabled={voice.status === "stopping"}
                  onClick={stopVoice}
                >
                  <PhoneOff className="size-3.5" /> End
                </Button>
              </>
            )}
            {canStart && (wake.status === "listening" || wake.status === "starting") && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 w-full text-xs"
                onClick={wake.stop}
              >
                <MicOff className="size-3.5" /> Disable wake listening
              </Button>
            )}
            {canStart && wake.status !== "listening" && wake.status !== "starting" && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 flex-1 text-xs"
                onClick={() => {
                  if (readStoredWakeConsent()) {
                    wake.start();
                  } else {
                    setConsent(true);
                  }
                }}
              >
                <Mic className="size-3.5" /> Wake mode
              </Button>
            )}
            {canStart && (!hasVoiceActivity || Boolean(wake.error)) && (
              <Button size="sm" className="h-8 flex-1 text-xs" onClick={startVoice}>
                <Phone className="size-3.5" /> Talk now
              </Button>
            )}
          </div>

          <label className="mt-2 flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/60 px-2.5 py-1.5 text-[11px] font-medium text-foreground">
            <span className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={autoSleepWakeMode}
                onChange={(e) => setAutoSleepWakeMode(e.target.checked)}
                className="size-3.5 accent-primary"
              />
              Go sleep (Wake mode)
            </span>
            <span className="text-[10px] text-muted-foreground">
              {autoSleepWakeMode ? "Sleep" : "Continuous"}
            </span>
          </label>

          {captureState.pendingCaptureAction && (
            <div className="mt-2 flex items-center justify-between gap-1.5 rounded-lg border border-primary/35 bg-primary/10 px-2 py-1.5 text-[11px]">
              <span className="flex items-center gap-1 font-medium">
                <Camera className="size-3 text-primary" /> Finish{" "}
                {captureState.pendingCaptureAction}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => void runPendingCaptureAction()}
                >
                  Allow
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-5"
                  aria-label="Dismiss pending capture"
                  onClick={dismissPendingCapture}
                >
                  <X className="size-3" />
                </Button>
              </div>
            </div>
          )}

          <input
            ref={miniScreenFileInputRef}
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
            <div className="mt-2">
              <InlineCameraFacePanel
                compact
                stream={visualStream}
                facingMode={visualCameraFacing}
                onFlipCamera={() => void flipVisualCamera()}
                onStopCamera={stopVisualMode}
              />
            </div>
          )}

          {voice.status === "connected" &&
            (visualStream || visualImagePreview) &&
            visualMode === "screen" && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-primary/25 bg-background/70 p-1.5">
                <div className="flex items-center gap-2">
                  {visualStream ? (
                    <video
                      ref={miniVisualRef}
                      autoPlay
                      playsInline
                      muted
                      className="h-10 w-16 rounded-lg border bg-black object-cover"
                    />
                  ) : (
                    <img
                      src={visualImagePreview ?? undefined}
                      alt="Shared screen snapshot"
                      className="h-10 w-16 rounded-lg border bg-black object-cover"
                    />
                  )}
                  <span className="text-[11px] font-medium text-primary">
                    {visualImagePreview ? "Snapshot shared" : "Screen shared"}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {visualImagePreview && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => void handleMiniPasteScreen()}
                    >
                      Paste
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px] text-destructive"
                    onClick={stopVisualMode}
                  >
                    Stop
                  </Button>
                </div>
              </div>
            )}

          {voice.status === "connected" && screenFallbackOpen && (
            <div className="mt-2 rounded-xl border border-amber-500/35 bg-background/85 p-2 text-left">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-foreground">
                  Paste or pick screenshot
                </span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-5"
                  aria-label="Dismiss screen share help"
                  onClick={() => setScreenFallbackOpen(false)}
                >
                  <X className="size-3" />
                </Button>
              </div>
              <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                Live capture is blocked here. Press Ctrl+V or pick an image to share.
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => void handleMiniPasteScreen()}
                >
                  <ClipboardPaste className="size-3" /> Paste
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => miniScreenFileInputRef.current?.click()}
                >
                  <ImagePlus className="size-3" /> Image
                </Button>
                {isEmbeddedFrame && typeof window !== "undefined" && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 text-[11px] font-medium text-foreground hover:bg-accent"
                  >
                    <ExternalLink className="size-2.5" /> Full Tab
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {!showTalkingCard && collapsed && activeMedia && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-primary"
          >
            {activeMedia.media === "music" ? (
              <Music className="size-3.5 shrink-0" />
            ) : (
              <Video className="size-3.5 shrink-0" />
            )}
            <span className="max-w-36 truncate">{activeMedia.query}</span>
          </button>
          <Button
            size="icon"
            variant="outline"
            className="size-7 shrink-0"
            aria-label={activeMedia.playback === "playing" ? "Pause media" : "Play media"}
            onClick={() =>
              void controlActiveMedia(activeMedia.playback === "playing" ? "pause" : "resume")
            }
          >
            {activeMedia.playback === "playing" ? (
              <Pause className="size-3.5" />
            ) : (
              <Play className="size-3.5" />
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 shrink-0"
            aria-label="Close media"
            onClick={() => void controlActiveMedia("close")}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      {activeMedia && (
        <div
          data-testid="persistent-media-slot"
          className={
            collapsed
              ? "pointer-events-none fixed -bottom-96 -left-96 size-4 overflow-hidden opacity-0"
              : "space-y-2 border-t border-border/80 pt-2.5 first:border-t-0 first:pt-0"
          }
        >
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-primary">
              {activeMedia.media === "music" ? (
                <Music className="size-3.5 shrink-0" />
              ) : (
                <Video className="size-3.5 shrink-0" />
              )}
              <span className="truncate">
                {activeMedia.media === "music" ? "Audio: " : "Video: "}
                {activeMedia.query}
              </span>
            </p>
            <div className="flex shrink-0 items-center gap-0.5">
              {!showTalkingCard && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6 shrink-0"
                  aria-label="Minimize media player"
                  onClick={() => setCollapsed(true)}
                >
                  <Minimize2 className="size-3.5" />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="size-6 shrink-0"
                aria-label="Close media player"
                onClick={() => void controlActiveMedia("close")}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
          {activeMedia.url ? (
            <MediaPlayer
              key={activeMedia.sessionId}
              url={activeMedia.url}
              title={activeMedia.query}
              kind={activeMedia.media}
              autoPlay
              compact
              playback={activeMedia.playback}
              volume={mediaVolume}
              liked={likedTracks.some((t) => t.toLowerCase() === activeMedia.query.toLowerCase())}
              onLike={() => void likeCurrentMedia(false)}
              onVolumeChange={setMediaVolume}
              onSwitchMode={(target) =>
                void controlActiveMedia(target === "video" ? "switch_to_video" : "switch_to_audio")
              }
              onEnded={handleMediaEnded}
              onTogglePlayback={() =>
                void controlActiveMedia(activeMedia.playback === "playing" ? "pause" : "resume")
              }
              onSearchAnother={() => void controlActiveMedia("next")}
              onClose={() => void controlActiveMedia("close")}
            />
          ) : (
            <Button variant="outline" size="sm" className="w-full text-xs" asChild>
              <a
                href={`https://www.youtube.com/results?search_query=${encodeURIComponent(activeMedia.query)}`}
                target="_blank"
                rel="noreferrer"
              >
                <Play className="size-3.5" /> Open results for {activeMedia.query}
              </a>
            </Button>
          )}
        </div>
      )}

      {wakeConsentDialog}
    </aside>
  );
}
