import { useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  FolderPlus,
  Heart,
  Music,
  Pause,
  Play,
  SkipForward,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isAudioMode, resolveLinkEmbed, type MediaPlaybackStatus } from "@/lib/media-state";
import { saveLibraryItem } from "@/lib/workspace.functions";
import { safeMediaUrl, youtubeId } from "@/lib/workspace";

export function MediaPlayer({
  url,
  title,
  kind = "video",
  large = false,
  autoPlay = false,
  compact = false,
  playback,
  volume = 85,
  liked = false,
  onLike,
  onVolumeChange,
  onSwitchMode,
  onEnded,
  onTogglePlayback,
  onClose,
  onSearchAnother,
}: {
  url: string;
  title: string;
  kind?: "video" | "music";
  large?: boolean;
  autoPlay?: boolean;
  compact?: boolean;
  playback?: MediaPlaybackStatus;
  volume?: number;
  liked?: boolean;
  onLike?: () => void;
  onVolumeChange?: (level: number) => void;
  onSwitchMode?: (target: "music" | "video") => void;
  onEnded?: () => void;
  onTogglePlayback?: () => void;
  onClose?: () => void;
  onSearchAnother?: () => void;
}) {
  const safe = safeMediaUrl(url);
  const resolved = resolveLinkEmbed(safe);
  const id = youtubeId(safe);
  const isExternalIframe = !id && resolved?.kind === "iframe";
  const audioMode = isAudioMode(kind);
  const isAudioOnlyFile =
    !id &&
    !isExternalIframe &&
    (safe.startsWith("data:audio/") ||
      resolved?.kind === "audio" ||
      /\.(?:mp3|wav|ogg|m4a|aac|flac|opus)(?:[?#].*)?$/i.test(safe));

  const [folder, setFolder] = useState("Media");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [localPaused, setLocalPaused] = useState(!autoPlay);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const endedFiredRef = useRef(false);
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;

  const save = useServerFn(saveLibraryItem);
  const qc = useQueryClient();

  const isPaused = playback ? playback === "paused" : localPaused;

  useEffect(() => {
    setFailed(false);
    endedFiredRef.current = false;
  }, [url]);

  // Listen to YouTube player state events (0 = ENDED)
  useEffect(() => {
    if (!id) return;
    function handleYtMessage(event: MessageEvent) {
      if (typeof event.data !== "string") return;
      if (!event.origin.includes("youtube")) return;
      try {
        const payload = JSON.parse(event.data) as {
          event?: string;
          info?: number | { playerState?: number };
        };
        const stateCode =
          payload.event === "onStateChange" && typeof payload.info === "number"
            ? payload.info
            : payload.event === "infoDelivery" &&
                typeof payload.info === "object" &&
                payload.info !== null &&
                typeof payload.info.playerState === "number"
              ? payload.info.playerState
              : null;
        if (stateCode === 0 && !endedFiredRef.current) {
          endedFiredRef.current = true;
          onEndedRef.current?.();
        }
      } catch {
        // ignore non-JSON postMessage frames
      }
    }
    window.addEventListener("message", handleYtMessage);
    return () => window.removeEventListener("message", handleYtMessage);
  }, [id]);

  // Apply play / pause transitions without touching src or unmounting elements
  useEffect(() => {
    if (id && iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({
          event: "command",
          func: isPaused ? "pauseVideo" : "playVideo",
          args: [],
        }),
        "*",
      );
      return;
    }
    const element = isAudioOnlyFile ? audioRef.current : videoRef.current;
    if (!element) return;
    if (isPaused && !element.paused) {
      element.pause();
    } else if (!isPaused && element.paused) {
      void element.play().catch(() => setFailed(true));
    }
  }, [id, isAudioOnlyFile, isPaused, url]);

  // Apply volume updates cleanly to both YouTube iframe and HTML5 media elements
  useEffect(() => {
    const clamped = Math.max(0, Math.min(100, Math.round(volume)));
    if (id && iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({
          event: "command",
          func: clamped === 0 ? "mute" : "unMute",
          args: [],
        }),
        "*",
      );
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({
          event: "command",
          func: "setVolume",
          args: [clamped],
        }),
        "*",
      );
      return;
    }
    const element = isAudioOnlyFile ? audioRef.current : videoRef.current;
    if (element) {
      element.volume = clamped / 100;
      element.muted = clamped === 0;
    }
  }, [id, isAudioOnlyFile, volume, url]);

  if (!safe) return null;

  const embedSrc = id
    ? `https://www.youtube.com/embed/${id}?rel=0&enablejsapi=1&playsinline=1${autoPlay ? "&autoplay=1" : ""}`
    : "";

  function handleIframeLoad() {
    if (!iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.postMessage(
      JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
      "*",
    );
    iframeRef.current.contentWindow.postMessage(
      JSON.stringify({
        event: "command",
        func: "setVolume",
        args: [Math.max(0, Math.min(100, Math.round(volume)))],
      }),
      "*",
    );
  }

  function handlePlayPause() {
    if (onTogglePlayback) {
      onTogglePlayback();
      return;
    }
    setLocalPaused((prev) => !prev);
  }

  function handleClose() {
    if (id && iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({ event: "command", func: "stopVideo", args: [] }),
        "*",
      );
    }
    const element = isAudioOnlyFile ? audioRef.current : videoRef.current;
    if (element && !element.paused) {
      element.pause();
    }
    if (onClose) onClose();
  }

  return (
    <div className={`w-full space-y-2 ${large ? "" : "max-w-xl"}`}>
      {audioMode ? (
        <div className="rounded-xl border border-primary/25 bg-background/85 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <Music className="size-4" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-foreground">{title}</p>
                <p className="text-[11px] text-muted-foreground">
                  {isPaused ? "Audio paused" : "Playing audio track"}
                </p>
              </div>
            </div>
            <div className="flex h-5 items-end gap-0.5" aria-hidden="true">
              {[0.55, 0.95, 0.7, 1, 0.6].map((h, i) => (
                <span
                  key={i}
                  className={`w-1 rounded-full bg-primary transition-all ${
                    isPaused ? "h-1.5 opacity-40" : "animate-pulse"
                  }`}
                  style={!isPaused ? { height: `${Math.round(h * 18)}px` } : undefined}
                />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Video className="size-3.5 text-primary" />
          <span className="truncate">Video · {title}</span>
        </div>
      )}

      {/* Single persistent media element so switching Audio <-> Video continues seamlessly without restarting */}
      {id ? (
        <iframe
          key={id}
          ref={iframeRef}
          onLoad={handleIframeLoad}
          title={title}
          className={
            audioMode
              ? "pointer-events-none fixed -bottom-96 -left-96 size-4 opacity-0"
              : "aspect-video w-full rounded-xl border bg-black/85 shadow-sm"
          }
          src={embedSrc}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
        />
      ) : isExternalIframe && resolved ? (
        <iframe
          key={resolved.src}
          title={title}
          className={
            audioMode
              ? "pointer-events-none fixed -bottom-96 -left-96 size-4 opacity-0"
              : "aspect-video w-full rounded-xl border bg-black/85 shadow-sm"
          }
          src={resolved.src}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
          allowFullScreen
        />
      ) : isAudioOnlyFile ? (
        <audio
          key={safe}
          ref={audioRef}
          className="w-full"
          src={safe}
          controls
          autoPlay={autoPlay}
          preload={autoPlay ? "auto" : "none"}
          onPlay={() => playback === undefined && setLocalPaused(false)}
          onPause={() => playback === undefined && setLocalPaused(true)}
          onEnded={() => {
            if (!endedFiredRef.current) {
              endedFiredRef.current = true;
              onEndedRef.current?.();
            }
          }}
          onError={() => setFailed(true)}
        />
      ) : (
        <video
          key={safe}
          ref={videoRef}
          className={
            audioMode
              ? "pointer-events-none fixed -bottom-96 -left-96 size-4 opacity-0"
              : "aspect-video w-full rounded-xl bg-muted shadow-sm"
          }
          src={safe}
          controls
          autoPlay={autoPlay}
          preload="metadata"
          onPlay={() => playback === undefined && setLocalPaused(false)}
          onPause={() => playback === undefined && setLocalPaused(true)}
          onEnded={() => {
            if (!endedFiredRef.current) {
              endedFiredRef.current = true;
              onEndedRef.current?.();
            }
          }}
          onError={() => setFailed(true)}
        />
      )}

      {failed && (
        <p role="alert" className="text-xs text-destructive">
          This media could not play here. Try next track.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" variant="outline" size="sm" onClick={handlePlayPause}>
          {isPaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          {isPaused ? "Play" : "Pause"}
        </Button>
        {onSwitchMode && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onSwitchMode(audioMode ? "video" : "music")}
          >
            {audioMode ? <Video className="size-3.5" /> : <Music className="size-3.5" />}
            {audioMode ? "Video mode" : "Audio mode"}
          </Button>
        )}
        {onLike && (
          <Button
            type="button"
            variant={liked ? "default" : "outline"}
            size="sm"
            aria-label={liked ? "Liked in Favorites" : "Like this track"}
            onClick={onLike}
          >
            <Heart className={`size-3.5 ${liked ? "fill-current" : ""}`} />
            {liked ? "Liked" : "Like"}
          </Button>
        )}
        {onSearchAnother && (
          <Button type="button" variant="ghost" size="sm" onClick={onSearchAnother}>
            <SkipForward className="size-3.5" /> Next
          </Button>
        )}
        {onClose && (
          <Button type="button" variant="ghost" size="sm" onClick={handleClose}>
            <X className="size-3.5" /> Close
          </Button>
        )}
        {onVolumeChange && (
          <div className="flex items-center gap-1.5 rounded-lg border bg-background/70 px-2 py-1">
            <button
              type="button"
              aria-label={volume === 0 ? "Unmute song volume" : "Mute song volume"}
              onClick={() => onVolumeChange(volume === 0 ? 85 : 0)}
              className="text-muted-foreground hover:text-foreground"
            >
              {volume === 0 ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              aria-label="Volume"
              value={volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              className="h-1.5 w-16 accent-primary"
            />
          </div>
        )}
        {!compact && (
          <>
            {!safe.startsWith("data:") && (
              <Button variant="ghost" size="sm" asChild>
                <a href={safe} target="_blank" rel="noreferrer">
                  <ExternalLink className="size-3.5" /> Open
                </a>
              </Button>
            )}
            <Input
              aria-label="Save media folder"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              className="h-8 w-28"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={saving || !folder.trim()}
              onClick={async () => {
                setSaving(true);
                try {
                  await save({
                    data: { title, folder: folder.trim(), kind, content: "", url: safe },
                  });
                  await qc.invalidateQueries({ queryKey: ["library"] });
                  await qc.invalidateQueries({ queryKey: ["folders"] });
                  toast.success("Saved to " + folder);
                } catch {
                  toast.error("Could not save media");
                } finally {
                  setSaving(false);
                }
              }}
            >
              <FolderPlus className="size-3.5" /> Save
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
