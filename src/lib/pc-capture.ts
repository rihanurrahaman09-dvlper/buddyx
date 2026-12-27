export type CaptureRecordingKind = "screen" | "camera" | "mic" | "system_audio";
export type CaptureItemKind =
  "screenshot" | "screen_video" | "camera_video" | "mic_audio" | "system_audio";

export type RecordedCaptureItem = {
  id: string;
  kind: CaptureItemKind;
  title: string;
  mimeType: string;
  url: string;
  dataBase64?: string;
  sizeBytes: number;
  durationSec: number;
  createdAt: string;
};

export const SCREENSHOT_MIME = "image/png";

const VIDEO_MIME_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
] as const;

const AUDIO_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
] as const;

export function pickSupportedRecorderMimeType(
  kind: "video" | "audio",
  isTypeSupported?: (mime: string) => boolean,
): string {
  const checker =
    isTypeSupported ??
    (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
      ? (m: string) => MediaRecorder.isTypeSupported(m)
      : () => false);
  const pool = kind === "video" ? VIDEO_MIME_CANDIDATES : AUDIO_MIME_CANDIDATES;
  for (const candidate of pool) {
    if (checker(candidate)) return candidate;
  }
  return "";
}

export function formatCaptureDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function extensionForMime(mimeType: string | undefined, kind: CaptureItemKind): string {
  const clean = (mimeType ?? "").toLowerCase();
  if (clean.includes("png")) return "png";
  if (clean.includes("jpeg") || clean.includes("jpg")) return "jpg";
  if (clean.includes("webp")) return "webp";
  if (clean.includes("mp4") || clean.includes("m4a"))
    return kind === "mic_audio" || kind === "system_audio" ? "m4a" : "mp4";
  if (clean.includes("quicktime")) return "mov";
  if (clean.includes("ogg")) return "ogg";
  if (clean.includes("wav")) return "wav";
  if (clean.includes("mpeg") || clean.includes("mp3")) return "mp3";
  if (clean.includes("webm")) return "webm";
  return kind === "screenshot" ? "png" : "webm";
}

export function buildCaptureFilename(
  kind: CaptureItemKind,
  mimeTypeOrDate?: string | Date,
  maybeNow?: Date,
): string {
  const now = mimeTypeOrDate instanceof Date ? mimeTypeOrDate : (maybeNow ?? new Date());
  const mimeType = typeof mimeTypeOrDate === "string" ? mimeTypeOrDate : undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const ext = extensionForMime(mimeType, kind);
  switch (kind) {
    case "screenshot":
      return `buddyx-screenshot-${stamp}.${ext}`;
    case "screen_video":
      return `buddyx-screen-recording-${stamp}.${ext}`;
    case "camera_video":
      return `buddyx-camera-video-${stamp}.${ext}`;
    case "mic_audio":
      return `buddyx-mic-recording-${stamp}.${ext}`;
    case "system_audio":
      return `buddyx-pc-sound-${stamp}.${ext}`;
  }
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function normalizeCaptureTargetFromAction(
  target: string,
): "screenshot" | CaptureRecordingKind {
  const clean = target.trim().toLowerCase();
  if (clean.includes("screenshot") || clean.includes("snap")) return "screenshot";
  if (clean.includes("camera") || clean.includes("cam_video") || clean.includes("webcam")) {
    return "camera";
  }
  if (clean.includes("mic")) return "mic";
  if (clean.includes("system") || clean.includes("sound") || clean.includes("pc_audio")) {
    return "system_audio";
  }
  return "screen";
}

export type DeviceCaptureCapabilities = {
  isMobile: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isEmbeddedFrame: boolean;
  hasDisplayCapture: boolean;
  hasCameraCapture: boolean;
  hasMicCapture: boolean;
  hasMediaRecorder: boolean;
  hasUserActivation: boolean;
};

export function detectDeviceCaptureCapabilities(env?: {
  userAgent?: string;
  maxTouchPoints?: number;
  hasDisplayMedia?: boolean;
  hasUserMedia?: boolean;
  hasMediaRecorder?: boolean;
  isEmbeddedFrame?: boolean;
  hasUserActivation?: boolean;
  innerWidth?: number;
}): DeviceCaptureCapabilities {
  const ua = env?.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent || "" : "");
  const maxTouchPoints =
    env?.maxTouchPoints ?? (typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0);
  const innerWidth = env?.innerWidth ?? (typeof window !== "undefined" ? window.innerWidth : 1280);

  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMobile =
    isIOS ||
    isAndroid ||
    /webOS|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua) ||
    (maxTouchPoints > 1 && innerWidth < 1024);

  const isEmbeddedFrame =
    env?.isEmbeddedFrame ?? (typeof window !== "undefined" ? window.self !== window.top : false);

  const hasMediaDevices = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices);
  const hasDisplayMedia =
    env?.hasDisplayMedia ??
    (hasMediaDevices && typeof navigator.mediaDevices.getDisplayMedia === "function");
  const hasUserMedia =
    env?.hasUserMedia ??
    (hasMediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");

  // iOS/Android mobile browsers expose no working OS-wide getDisplayMedia; embedded iframes often block it via Permissions-Policy
  const hasDisplayCapture = Boolean(hasDisplayMedia && !isMobile);

  const hasMediaRecorder = env?.hasMediaRecorder ?? typeof MediaRecorder !== "undefined";

  const navActivation =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation
      : undefined;
  const hasUserActivation = env?.hasUserActivation ?? Boolean(navActivation?.isActive);

  return {
    isMobile,
    isIOS,
    isAndroid,
    isEmbeddedFrame,
    hasDisplayCapture,
    hasCameraCapture: Boolean(hasUserMedia),
    hasMicCapture: Boolean(hasUserMedia),
    hasMediaRecorder,
    hasUserActivation,
  };
}

export function requiresUserGestureOrUnsupported(error: unknown): boolean {
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  const message =
    error && typeof error === "object" && "message" in error ? String(error.message) : "";
  const lower = `${name} ${message}`.toLowerCase();
  return (
    name === "InvalidStateError" ||
    name === "NotSupportedError" ||
    name === "SecurityError" ||
    lower.includes("user gesture") ||
    lower.includes("transient activation") ||
    lower.includes("display-capture") ||
    lower.includes("disallowed by permissions policy") ||
    lower.includes("unavailable") ||
    lower.includes("not supported") ||
    lower.includes("not allowed in this context")
  );
}

export type ScreenshotStrategy =
  "live_stream" | "display_media" | "app_view_with_prompt" | "app_view_only";

export function folderForCaptureKind(kind: CaptureItemKind): string {
  switch (kind) {
    case "screenshot":
      return "Captures Pics";
    case "screen_video":
    case "camera_video":
      return "Captures Videos";
    case "mic_audio":
    case "system_audio":
      return "Captures Audio";
  }
}

export function pickScreenshotStrategy(
  caps: DeviceCaptureCapabilities,
  opts: {
    hasActiveVisualStream?: boolean;
    hasPersistedScreenStream?: boolean;
    preferAppView?: boolean;
    fromVoice?: boolean;
  } = {},
): ScreenshotStrategy {
  if (opts.hasPersistedScreenStream || opts.hasActiveVisualStream) return "live_stream";
  if (opts.preferAppView) return "app_view_only";
  if (caps.isMobile || !caps.hasDisplayCapture) {
    return "app_view_only";
  }
  if (opts.fromVoice && !caps.hasUserActivation) {
    return "app_view_with_prompt";
  }
  return "display_media";
}

export type RecordingStrategy =
  | "mic"
  | "camera"
  | "display_media"
  | "prompt_display_media"
  | "app_view_fallback"
  | "camera_fallback";

export function pickRecordingStrategy(
  kind: CaptureRecordingKind,
  caps: DeviceCaptureCapabilities,
  opts: { fromVoice?: boolean; hasActiveVisualStream?: boolean } = {},
): RecordingStrategy {
  if (kind === "mic") return "mic";
  if (kind === "camera") return "camera";

  if (kind === "screen") {
    if (opts.hasActiveVisualStream) return "display_media";
    if (caps.isMobile || !caps.hasDisplayCapture) {
      return caps.hasMediaRecorder ? "app_view_fallback" : "camera_fallback";
    }
    if (opts.fromVoice && !caps.hasUserActivation) {
      return "prompt_display_media";
    }
    return "display_media";
  }

  // system_audio
  if (caps.isMobile || !caps.hasDisplayCapture) {
    return "mic";
  }
  if (opts.fromVoice && !caps.hasUserActivation) {
    return "prompt_display_media";
  }
  return "display_media";
}

export type ExplicitCaptureIntent = {
  target:
    | "screenshot"
    | "screen_recording"
    | "camera_recording"
    | "mic_recording"
    | "system_audio_recording";
  action: "take" | "start" | "stop";
};

export function detectExplicitCaptureIntent(
  rawText: string,
  options: { isMobileHint?: boolean } = {},
): ExplicitCaptureIntent | null {
  const clean = rawText.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();

  // Avoid firing on meta-questions or negative statements
  if (/\b(how do i|how to|can you explain|why isn't|what is a|don't|do not|never)\b/i.test(lower)) {
    return null;
  }

  // 1. Stop recording commands
  const stopMatch =
    /\b(stop|end|finish|save|cancel)\b.{0,24}\b(recording|record|capture|video|audio|mic|screen)\b/i.test(
      lower,
    ) || /(রেকর্ডিং|ভিডিও|অডিও|স্ক্রিন রেকর্ড).{0,15}(বন্ধ|থামাও|সেভ)/i.test(clean);
  if (stopMatch) {
    if (/\b(mic|microphone|voice)\b/i.test(lower)) {
      return { target: "mic_recording", action: "stop" };
    }
    if (/\b(pc sound|system sound|system audio|pc audio|desktop audio)\b/i.test(lower)) {
      return { target: "system_audio_recording", action: "stop" };
    }
    if (/\b(camera|webcam)\b/i.test(lower)) {
      return { target: "camera_recording", action: "stop" };
    }
    return { target: "screen_recording", action: "stop" };
  }

  // 2. Screenshot commands (must distinguish from "share my screen")
  const wantsScreenshot =
    /\b(take|grab|capture|snap|save|make)\b.{0,20}\b(a\s+)?(screen\s*shot|screenshot|screen\s*snap|screen\s*grab|snapshot)\b/i.test(
      lower,
    ) ||
    /^(screen\s*shot|screenshot)(\s+now|\s+please)?[.!?]*$/i.test(lower) ||
    /(স্ক্রিনশট|স্ক্রিন শট).{0,15}(নাও|তুল|তোল|দাও|কর)/i.test(clean) ||
    /^স্ক্রিনশট[.!?]*$/i.test(clean);
  if (wantsScreenshot) {
    return { target: "screenshot", action: "take" };
  }

  // 3. System / PC playing audio recording
  const wantsSystemAudio =
    /\b(record|capture)\b.{0,28}\b(pc sound|pc audio|computer sound|computer audio|system sound|system audio|desktop audio|playing sound|sound playing|audio playing)\b/i.test(
      lower,
    );
  if (wantsSystemAudio) {
    return { target: "system_audio_recording", action: "start" };
  }

  // 4. Mic audio recording
  const wantsMicRecord =
    /\b(record|capture|start)\b.{0,24}\b(my\s+)?(mic|microphone|voice memo|voice note|audio note)\b/i.test(
      lower,
    ) || /(মাইক|ভয়েস).{0,15}রেকর্ড/i.test(clean);
  if (wantsMicRecord) {
    return { target: "mic_recording", action: "start" };
  }

  // 5. Camera video recording (explicit camera video, OR generic "record video" on mobile)
  const wantsCameraVideo =
    /\b(record|start|capture|shoot)\b.{0,20}\b(a\s+)?(camera video|webcam video|camera recording|selfie video|video with camera|video from camera)\b/i.test(
      lower,
    ) || /\bcamera\b.{0,15}\brecord(ing)?\b/i.test(lower);
  if (wantsCameraVideo) {
    return { target: "camera_recording", action: "start" };
  }

  // 6. Screen or generic video recording
  const wantsScreenRecord =
    /\b(record|capture|start)\b.{0,20}\b(my\s+)?(screen|display|desktop|screen recording|screen video)\b/i.test(
      lower,
    ) || /(স্ক্রিন|ভিডিও).{0,15}রেকর্ড/i.test(clean);
  if (wantsScreenRecord) {
    return { target: "screen_recording", action: "start" };
  }

  const wantsGenericVideoRecord =
    /\b(start|begin|take|make|do|record)\b.{0,18}\b(a\s+)?video\s*recording\b/i.test(lower) ||
    /\brecord\s+(a\s+)?video\b/i.test(lower) ||
    /^(video\s*recording|record\s*video)(\s+now|\s+please)?[.!?]*$/i.test(lower);
  if (wantsGenericVideoRecord) {
    return {
      target: options.isMobileHint ? "camera_recording" : "screen_recording",
      action: "start",
    };
  }

  return null;
}
