import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getCurrentFirebaseIdToken, waitForFirebaseAuth } from "@/lib/firebase-auth";
import {
  addPlannerTask,
  createMemory,
  fetchWorkspaceSettings,
  patchReminder,
  removeReminder,
} from "@/lib/firestore-client";
import { useLiveVoice, type LiveEvent } from "@/hooks/use-live-voice";
import { useWakeWord } from "@/hooks/use-wake-word";
import { computeFollowUpDueMs, computeSnoozeDueIso } from "@/lib/alarm-commands";
import { resolveAvatarMood, type AvatarMood } from "@/lib/avatar-life";
import { detectWakeWordAudio, sendVoiceTurn } from "@/lib/buddy.functions";
import {
  buildSimilarMediaQuery,
  formatLikedMediaMemory,
  resolveVolumeUpdate,
  type VolumePatch,
} from "@/lib/media-preferences";
import { getDesktopBridge } from "@/lib/desktop-auth";
import {
  buildAlarmConfirmText,
  readStoredPreferredLanguage,
  resolveSpeechRecognitionLang,
  writeStoredPreferredLanguage,
} from "@/lib/language";
import { captureAppViewportToBlob, createAppViewportVideoStream } from "@/lib/app-screenshot";
import {
  buildCaptureFilename,
  detectDeviceCaptureCapabilities,
  folderForCaptureKind,
  formatBytesCompact,
  normalizeCaptureTargetFromAction,
  pickRecordingStrategy,
  pickScreenshotStrategy,
  pickSupportedRecorderMimeType,
  requiresUserGestureOrUnsupported,
  SCREENSHOT_MIME,
  type CaptureItemKind,
  type CaptureRecordingKind,
  type DeviceCaptureCapabilities,
  type RecordedCaptureItem,
} from "@/lib/pc-capture";
import { applyThemeMood } from "@/lib/theme";
import {
  applyMediaCommand,
  createManagedMedia,
  deriveLinkTitle,
  MEDIA_IDLE_TO_WAKE_MS,
  resolveLinkEmbed,
  type ManagedMediaState,
  type MediaCommand,
} from "@/lib/media-state";
import { searchNextMedia } from "@/lib/media.functions";
import { clearOfflineTaskQueue, readOfflineTaskQueue } from "@/lib/offline-store";
import { normalizeTaskKey } from "@/lib/routines";
import { synthesizeBuddySpeech } from "@/lib/tts.functions";
import {
  extractClipboardImageFile,
  formatCameraOrScreenError,
  isScreenCaptureCanceled,
} from "@/lib/vision-capture";
import {
  clampVoiceTuning,
  MEDIA_VOLUME_STORAGE_KEY,
  pauseBuddyTts,
  readStoredVoiceTuning,
  readStoredVolume,
  registerTtsSynthesizer,
  resumeBuddyTts,
  ROBOT_VOLUME_STORAGE_KEY,
  setActiveTtsVolume,
  speakWithBuddyVoice,
  stopBuddyTts,
  writeStoredBotGender,
  writeStoredVoiceTuning,
  writeStoredVolume,
} from "@/lib/voice-tts";
import {
  buildWakeActivationGreeting,
  DEFAULT_WAKE_PHRASE,
  matchesWakePhrase,
  normalizeWakePhrase,
  readStoredWakeConsent,
  readStoredWakePhrase,
  voiceUsage,
  writeStoredWakePhrase,
} from "@/lib/wake-word";
import {
  defaultSettings,
  formatTaggedMemory,
  settingsSchema,
  type AnimeCharacterId,
  type AvatarAccessory,
  type AvatarKind,
  type BotGender,
  type BuddyAction,
  type RobotColor,
  type RobotStyle,
  type ThemeMood,
  type VoiceTuning,
} from "@/lib/workspace";
import { changeWorkspace, saveLibraryItem } from "@/lib/workspace.functions";

export type VoiceCaption = {
  role: "user" | "assistant";
  text: string;
  start: number;
  end: number;
};

export type BuddyAvatarState = "ready" | "listening" | "thinking" | "speaking";

export type ActiveMediaInput = {
  query: string;
  media: "video" | "music";
  url: string;
};

export type ActiveMedia = ManagedMediaState;

export type ActiveAlarmSession = {
  id: string;
  title: string;
  due_at: string;
  recurrence: string;
  mode: "alarm" | "followup";
  triggeredAt: number;
};

export type AlarmFollowUpEntry = {
  id: string;
  title: string;
  dueAtMs: number;
};

const FOLLOWUP_STORAGE_KEY = "buddyx:alarm-followups";
const LIKED_MEDIA_STORAGE_KEY = "buddyx:liked-media";
const AUTO_SLEEP_WAKE_STORAGE_KEY = "buddyx:auto-sleep-wake";

function readStoredAutoSleepWake(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(AUTO_SLEEP_WAKE_STORAGE_KEY);
    // Default ON so BuddyX opens in Wake mode automatically unless the user turned it off.
    return raw !== "false";
  } catch {
    return true;
  }
}

function writeStoredAutoSleepWake(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUTO_SLEEP_WAKE_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // ignore storage errors
  }
}

export function readStoredFollowUps(): AlarmFollowUpEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FOLLOWUP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AlarmFollowUpEntry =>
        Boolean(item) &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        typeof item.dueAtMs === "number",
    );
  } catch {
    return [];
  }
}

export function writeStoredFollowUps(entries: AlarmFollowUpEntry[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FOLLOWUP_STORAGE_KEY, JSON.stringify(entries.slice(0, 25)));
  } catch {
    // ignore storage errors
  }
}

function readStoredLikedMedia(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LIKED_MEDIA_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function writeStoredLikedMedia(titles: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LIKED_MEDIA_STORAGE_KEY, JSON.stringify(titles.slice(0, 40)));
  } catch {
    // ignore storage errors
  }
}

type LiveVoiceContextValue = {
  voice: ReturnType<typeof useLiveVoice>;
  wake: ReturnType<typeof useWakeWord>;
  captions: VoiceCaption[];
  draft: string | null;
  setDraft: (draft: string | null) => void;
  liveNews: Extract<BuddyAction, { kind: "news" }> | null;
  setLiveNews: (news: Extract<BuddyAction, { kind: "news" }> | null) => void;
  usage: number | null;
  thinking: boolean;
  ttsSpeaking: boolean;
  paused: boolean;
  authenticated: boolean;
  setAuthenticated: (authenticated: boolean) => void;
  setUserDisplayName: (name: string) => void;
  isOnline: boolean;
  activeMedia: ActiveMedia | null;
  setActiveMedia: (media: ActiveMediaInput | null) => void;
  playMediaByLink: (rawUrl: string, kind?: "video" | "music", title?: string) => boolean;
  controlActiveMedia: (command: MediaCommand) => Promise<void>;
  handleMediaEnded: () => void;
  mediaVolume: number;
  setMediaVolume: (level: number) => void;
  fadeMediaVolume: (target: number, durationMs?: number) => void;
  robotVolume: number;
  setRobotVolume: (level: number) => void;
  applyVolumePatch: (patch: VolumePatch) => void;
  likedTracks: string[];
  likeCurrentMedia: (
    playSimilar?: boolean,
    override?: { query: string; media: "video" | "music"; url?: string },
  ) => Promise<void>;
  activeAlarm: ActiveAlarmSession | null;
  triggerAlarm: (alarm: ActiveAlarmSession) => void;
  snoozeAlarm: (minutes: number) => Promise<void>;
  startAlarmTask: () => Promise<void>;
  completeAlarmDone: () => Promise<void>;
  dismissAlarm: () => void;
  autoSnoozeToSleep: (minutes: number) => Promise<void>;
  focusControlRequest: {
    id: number;
    command: "start" | "pause" | "reset";
    minutes?: number;
    task?: string;
  } | null;
  dispatchFocusControl: (cmd: {
    command: "start" | "pause" | "reset";
    minutes?: number;
    task?: string;
  }) => void;
  requestVisionMode: (target: "camera" | "screen", action: "start" | "stop") => void;
  executeVoiceControl: (command: "start" | "stop" | "mute" | "unmute" | "sleep") => void;
  consent: boolean;
  setConsent: (open: boolean) => void;
  avatarState: BuddyAvatarState;
  avatarMood: AvatarMood;
  avatarLevel: number;
  avatarKind: AvatarKind;
  setAvatarKind: (kind: AvatarKind) => void;
  animeCharacterId: AnimeCharacterId;
  setAnimeCharacterId: (id: AnimeCharacterId) => void;
  avatarGender: BotGender;
  setAvatarGender: (gender: BotGender) => void;
  avatarStyle: RobotStyle;
  setAvatarStyle: (style: RobotStyle) => void;
  avatarColor: RobotColor;
  setAvatarColor: (color: RobotColor) => void;
  avatarAccessory: AvatarAccessory;
  setAvatarAccessory: (accessory: AvatarAccessory) => void;
  wakePhrase: string;
  setWakePhrase: (phrase: string) => void;
  voiceTuning: VoiceTuning;
  setVoiceTuning: (tuning: VoiceTuning) => void;
  preferredLanguage: string;
  setPreferredLanguage: (language: string) => void;
  focusActive: boolean;
  recentlyCompletedFocus: boolean;
  focusAutoMusic: boolean;
  setFocusAutoMusic: (enabled: boolean) => void;
  startFocusCompanion: () => Promise<void>;
  endFocusCompanion: (completed?: boolean) => void;
  quickCaptureOpen: boolean;
  setQuickCaptureOpen: (open: boolean) => void;
  autoSleepWakeMode: boolean;
  setAutoSleepWakeMode: (enabled: boolean) => void;
  deviceCapabilities: DeviceCaptureCapabilities;
  captureState: {
    recordingKind: CaptureRecordingKind | null;
    recordingStartedAt: number | null;
    captures: RecordedCaptureItem[];
    captureError: string | null;
    pendingCaptureAction: "screenshot" | CaptureRecordingKind | null;
  };
  hasReusableScreenPermission: boolean;
  releaseReusableScreenCapture: () => void;
  takePcScreenshot: (options?: {
    saveToFiles?: boolean;
    preferAppView?: boolean;
    fromVoice?: boolean;
  }) => Promise<boolean>;
  startCaptureRecording: (
    kind: CaptureRecordingKind,
    options?: { fromVoice?: boolean },
  ) => Promise<boolean>;
  stopCaptureRecording: () => void;
  importCapturedMediaFile: (file: File, preferredKind?: CaptureItemKind) => Promise<boolean>;
  runPendingCaptureAction: () => Promise<void>;
  dismissPendingCapture: () => void;
  saveCaptureClipboardImage: (blob: Blob) => Promise<boolean>;
  saveCaptureToFiles: (captureId: string) => Promise<boolean>;
  deleteCaptureEntry: (captureId: string) => void;
  executeCaptureAction: (action: Extract<BuddyAction, { kind: "capture" }>) => Promise<void>;
  executeAppControl: (action: Extract<BuddyAction, { kind: "app_control" }>) => Promise<void>;
  canStart: boolean;
  isLiveActive: boolean;
  fullViewVisible: boolean;
  setFullViewVisible: (visible: boolean) => void;
  visualMode: "camera" | "screen" | null;
  visualStream: MediaStream | null;
  visualCameraFacing: "user" | "environment";
  visualImagePreview: string | null;
  screenFallbackOpen: boolean;
  setScreenFallbackOpen: (open: boolean) => void;
  startVisualMode: (mode: "camera" | "screen") => Promise<void>;
  flipVisualCamera: () => Promise<void>;
  shareScreenImage: (file: Blob) => Promise<boolean>;
  stopVisualMode: () => void;
  activeTopicId: string | null;
  setActiveTopicId: (topicId: string | null) => void;
  startNewConversation: () => void;
  startVoice: () => void;
  stopVoice: () => void;
  pauseVoice: () => void;
  resumeVoice: () => void;
  enterWakeMode: () => void;
  dismissPaused: () => void;
  registerReviewHandler: (handler: ((command: string) => void) | null) => void;
  reviewDraft: (command: string) => void;
  pendingReview: string | null;
  consumePendingReview: () => string | null;
  openFullVoice: () => void;
  registerOpenVoiceHandler: (handler: (() => void) | null) => void;
  sendVideoFrame: (base64Jpeg: string) => boolean;
};

const ALARM_BROADCAST_CHANNEL = "buddyx:alarm-sync";
const VOICE_IDLE_TO_WAKE_MS = 30_000;

const LiveVoiceContext = createContext<LiveVoiceContextValue | null>(null);

export function LiveVoiceProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const nextMediaSearch = useServerFn(searchNextMedia);
  const saveMediaToLibrary = useServerFn(saveLibraryItem);
  const updateWorkspaceFn = useServerFn(changeWorkspace);
  const synthesizeSpeechFn = useServerFn(synthesizeBuddySpeech);
  const sendVoiceTurnFn = useServerFn(sendVoiceTurn);
  const detectWakeAudioFn = useServerFn(detectWakeWordAudio);

  const [consent, setConsent] = useState(false);
  const [captions, setCaptions] = useState<VoiceCaption[]>([]);
  const [draft, setDraft] = useState<string | null>(null);
  const [liveNews, setLiveNews] = useState<Extract<BuddyAction, { kind: "news" }> | null>(null);
  const [usage, setUsage] = useState<number | null>(null);
  const [thinking, setThinking] = useState(false);
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [ttsLevel, setTtsLevel] = useState(0);
  const [paused, setPaused] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [activeMedia, setActiveMediaState] = useState<ActiveMedia | null>(null);
  const [mediaVolume, setMediaVolumeState] = useState<number>(() =>
    readStoredVolume(MEDIA_VOLUME_STORAGE_KEY, 85),
  );
  const [robotVolume, setRobotVolumeState] = useState<number>(() =>
    readStoredVolume(ROBOT_VOLUME_STORAGE_KEY, 85),
  );
  const [likedTracks, setLikedTracks] = useState<string[]>(() => readStoredLikedMedia());
  const [activeAlarm, setActiveAlarm] = useState<ActiveAlarmSession | null>(null);
  const [fullViewVisible, setFullViewVisible] = useState(false);
  const [pendingReview, setPendingReview] = useState<string | null>(null);
  const [avatarKind, setAvatarKind] = useState<AvatarKind>("robot");
  const [animeCharacterId, setAnimeCharacterId] = useState<AnimeCharacterId>("aiko");
  const [avatarGender, setAvatarGenderState] = useState<BotGender>("neutral");
  const [avatarStyle, setAvatarStyle] = useState<RobotStyle>("classic");
  const [avatarColor, setAvatarColor] = useState<RobotColor>("auto");
  const [avatarAccessory, setAvatarAccessory] = useState<AvatarAccessory>("none");
  const [wakePhrase, setWakePhraseState] = useState<string>(() => readStoredWakePhrase());
  const [voiceTuning, setVoiceTuningState] = useState<VoiceTuning>(() => readStoredVoiceTuning());
  const [preferredLanguage, setPreferredLanguageState] = useState<string>(() =>
    readStoredPreferredLanguage(),
  );
  const [focusActive, setFocusActive] = useState(false);
  const [recentlyCompletedFocus, setRecentlyCompletedFocus] = useState(false);
  const [focusAutoMusic, setFocusAutoMusic] = useState(true);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [autoSleepWakeMode, setAutoSleepWakeModeState] = useState<boolean>(() =>
    readStoredAutoSleepWake(),
  );
  const [captureState, setCaptureState] = useState<{
    recordingKind: CaptureRecordingKind | null;
    recordingStartedAt: number | null;
    captures: RecordedCaptureItem[];
    captureError: string | null;
    pendingCaptureAction: "screenshot" | CaptureRecordingKind | null;
  }>({
    recordingKind: null,
    recordingStartedAt: null,
    captures: [],
    captureError: null,
    pendingCaptureAction: null,
  });
  const [hasReusableScreenPermission, setHasReusableScreenPermission] = useState(false);
  const [visualMode, setVisualMode] = useState<"camera" | "screen" | null>(null);
  const [visualStream, setVisualStream] = useState<MediaStream | null>(null);
  const [visualCameraFacing, setVisualCameraFacing] = useState<"user" | "environment">("user");
  const [visualImagePreview, setVisualImagePreview] = useState<string | null>(null);
  const [screenFallbackOpen, setScreenFallbackOpen] = useState(false);
  const [activeTopicId, setActiveTopicIdState] = useState<string | null>(null);
  const [focusControlRequest, setFocusControlRequest] = useState<{
    id: number;
    command: "start" | "pause" | "reset";
    minutes?: number;
    task?: string;
  } | null>(null);

  const reviewHandlerRef = useRef<((command: string) => void) | null>(null);
  const openVoiceHandlerRef = useRef<(() => void) | null>(null);
  const pausedRef = useRef(false);
  const manualVoiceStopRef = useRef(false);
  const transitioningToWakeRef = useRef(false);
  const autoSleepWakeModeRef = useRef(autoSleepWakeMode);
  const isOnlineRef = useRef(isOnline);
  const activeMediaRef = useRef<ActiveMedia | null>(null);
  const mediaVolumeRef = useRef<number>(mediaVolume);
  const robotVolumeRef = useRef<number>(robotVolume);
  const likedTracksRef = useRef<string[]>(likedTracks);
  const avatarGenderRef = useRef<BotGender>("neutral");
  const wakePhraseRef = useRef<string>(DEFAULT_WAKE_PHRASE);
  const userDisplayNameRef = useRef<string>("");
  const voiceTuningRef = useRef<VoiceTuning>(voiceTuning);
  const preferredLanguageRef = useRef<string>(preferredLanguage);
  const activeAlarmRef = useRef<ActiveAlarmSession | null>(null);
  const wasWakeActiveForAlarmRef = useRef(false);
  const alarmChannelRef = useRef<BroadcastChannel | null>(null);
  const alarmNotificationRef = useRef<Notification | null>(null);
  const pendingVisionRef = useRef<"camera" | "screen" | null>(null);
  const startVisualModeRef = useRef<((mode: "camera" | "screen") => Promise<void>) | null>(null);
  const stopVisualModeRef = useRef<(() => void) | null>(null);
  const startVoiceRef = useRef<(() => void) | null>(null);
  const stopVoiceRef = useRef<(() => void) | null>(null);
  const wakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoWakeOnCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sleepActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const celebrateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const visualStreamRef = useRef<MediaStream | null>(null);
  const persistedScreenStreamRef = useRef<MediaStream | null>(null);
  const liveVisualVideoRef = useRef<HTMLVideoElement | null>(null);
  const liveVisualCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const visualModeRef = useRef<"camera" | "screen" | null>(null);
  const visualImageBase64Ref = useRef<string | null>(null);
  const visualCanvasIntervalRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const captureStreamsRef = useRef<MediaStream[]>([]);
  const captureCleanupRef = useRef<(() => void) | null>(null);
  const capturesRef = useRef<RecordedCaptureItem[]>([]);
  const deviceCapabilities = useMemo(() => detectDeviceCaptureCapabilities(), []);
  const voiceRef = useRef<ReturnType<typeof useLiveVoice> | null>(null);
  const voiceTopicIdRef = useRef<string | null>(null);
  const captionsRef = useRef<VoiceCaption[]>([]);
  const visualCameraFacingRef = useRef<"user" | "environment">("user");
  const wakeRef = useRef<ReturnType<typeof useWakeWord> | null>(null);
  const wakeAutoStartedRef = useRef(false);
  const focusAutoMusicRef = useRef(focusAutoMusic);

  autoSleepWakeModeRef.current = autoSleepWakeMode;
  isOnlineRef.current = isOnline;
  activeMediaRef.current = activeMedia;
  mediaVolumeRef.current = mediaVolume;
  robotVolumeRef.current = robotVolume;
  likedTracksRef.current = likedTracks;
  avatarGenderRef.current = avatarGender;
  wakePhraseRef.current = wakePhrase;
  voiceTuningRef.current = voiceTuning;
  preferredLanguageRef.current = preferredLanguage;
  activeAlarmRef.current = activeAlarm;
  visualModeRef.current = visualMode;
  focusAutoMusicRef.current = focusAutoMusic;
  capturesRef.current = captureState.captures;

  const setAvatarGender = useCallback((gender: BotGender) => {
    avatarGenderRef.current = gender;
    setAvatarGenderState(gender);
    writeStoredBotGender(gender);
  }, []);

  const setWakePhrase = useCallback((phrase: string) => {
    const clean = normalizeWakePhrase(phrase);
    wakePhraseRef.current = clean;
    setWakePhraseState(clean);
    writeStoredWakePhrase(clean);
  }, []);

  const setVoiceTuning = useCallback((tuning: VoiceTuning) => {
    const clean = clampVoiceTuning(tuning);
    voiceTuningRef.current = clean;
    setVoiceTuningState(clean);
    writeStoredVoiceTuning(clean);
    voiceRef.current?.setTuning(clean);
  }, []);

  const setPreferredLanguage = useCallback((language: string) => {
    const clean = language.trim() || "English";
    preferredLanguageRef.current = clean;
    setPreferredLanguageState(clean);
    writeStoredPreferredLanguage(clean);
  }, []);

  const setMediaVolume = useCallback((level: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(level)));
    mediaVolumeRef.current = clamped;
    setMediaVolumeState(clamped);
    writeStoredVolume(MEDIA_VOLUME_STORAGE_KEY, clamped);
  }, []);

  const fadeMediaVolume = useCallback(
    (target: number, durationMs = 1100) => {
      if (fadeTimerRef.current) {
        clearInterval(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      const start = mediaVolumeRef.current;
      const end = Math.max(0, Math.min(100, Math.round(target)));
      if (start === end || durationMs <= 0) {
        setMediaVolume(end);
        return;
      }
      const steps = Math.max(4, Math.round(durationMs / 80));
      let step = 0;
      fadeTimerRef.current = setInterval(() => {
        step++;
        const nextVal = start + ((end - start) * step) / steps;
        setMediaVolume(nextVal);
        if (step >= steps && fadeTimerRef.current) {
          clearInterval(fadeTimerRef.current);
          fadeTimerRef.current = null;
        }
      }, 80);
    },
    [setMediaVolume],
  );

  const setRobotVolume = useCallback((level: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(level)));
    robotVolumeRef.current = clamped;
    setRobotVolumeState(clamped);
    writeStoredVolume(ROBOT_VOLUME_STORAGE_KEY, clamped);
    voiceRef.current?.setVolume(clamped);
    setActiveTtsVolume(clamped);
  }, []);

  const applyVolumePatch = useCallback(
    (patch: VolumePatch) => {
      const next = resolveVolumeUpdate(
        { robotVolume: robotVolumeRef.current, mediaVolume: mediaVolumeRef.current },
        patch,
        Boolean(activeMediaRef.current),
      );
      if (next.changedTarget === "robot" || next.changedTarget === "all") {
        setRobotVolume(next.robotVolume);
      }
      if (next.changedTarget === "media" || next.changedTarget === "all") {
        setMediaVolume(next.mediaVolume);
      }
      if (next.changedTarget === "robot") {
        toast.success(`Robot voice volume set to ${next.robotVolume}%`);
      } else if (next.changedTarget === "media") {
        toast.success(`Song/media volume set to ${next.mediaVolume}%`);
      } else {
        toast.success(`All audio set to ${next.mediaVolume}%`);
      }
    },
    [setMediaVolume, setRobotVolume],
  );

  const clearWakeTimer = useCallback(() => {
    if (wakeTimerRef.current) {
      clearTimeout(wakeTimerRef.current);
      wakeTimerRef.current = null;
    }
  }, []);

  const clearVoiceIdleTimer = useCallback(() => {
    if (voiceIdleTimerRef.current) {
      clearTimeout(voiceIdleTimerRef.current);
      voiceIdleTimerRef.current = null;
    }
  }, []);

  const clearAutoWakeTimer = useCallback(() => {
    if (autoWakeOnCloseTimerRef.current) {
      clearTimeout(autoWakeOnCloseTimerRef.current);
      autoWakeOnCloseTimerRef.current = null;
    }
    if (sleepActionTimerRef.current) {
      clearTimeout(sleepActionTimerRef.current);
      sleepActionTimerRef.current = null;
    }
  }, []);

  const enterWakeMode = useCallback(() => {
    clearWakeTimer();
    clearVoiceIdleTimer();
    clearAutoWakeTimer();
    manualVoiceStopRef.current = false;
    transitioningToWakeRef.current = true;
    pausedRef.current = false;
    setPaused(false);
    stopVisualModeRef.current?.();
    stopBuddyTts();
    setTtsSpeaking(false);
    const activeVoice = voiceRef.current;
    const wasRunning =
      Boolean(activeVoice) && activeVoice?.status !== "idle" && activeVoice?.status !== "closed";
    if (wasRunning) {
      activeVoice?.stop();
    }
    if (!autoWakeOnCloseTimerRef.current && !manualVoiceStopRef.current) {
      autoWakeOnCloseTimerRef.current = setTimeout(
        () => {
          autoWakeOnCloseTimerRef.current = null;
          transitioningToWakeRef.current = false;
          if (!manualVoiceStopRef.current && !activeAlarmRef.current) {
            wakeRef.current?.start();
          }
        },
        wasRunning ? 380 : 40,
      );
    }
    toast.info(`Wake mode active — say '${wakePhraseRef.current}' anytime.`);
  }, [clearAutoWakeTimer, clearVoiceIdleTimer, clearWakeTimer]);

  const scheduleVoiceIdleWake = useCallback(() => {
    clearVoiceIdleTimer();
    if (!autoSleepWakeModeRef.current) return;
    voiceIdleTimerRef.current = setTimeout(() => {
      if (!autoSleepWakeModeRef.current || manualVoiceStopRef.current) return;
      const currentVoice = voiceRef.current;
      if (!currentVoice || currentVoice.status !== "connected") return;
      if (currentVoice.speaking || activeAlarmRef.current) {
        // Still talking or alarm ringing — retry shortly so the 30s idle timer is never dropped.
        scheduleVoiceIdleWake();
        return;
      }
      enterWakeMode();
    }, VOICE_IDLE_TO_WAKE_MS);
  }, [clearVoiceIdleTimer, enterWakeMode]);

  const scheduleWakeTransition = useCallback(
    (sessionId: number) => {
      clearWakeTimer();
      if (!autoSleepWakeModeRef.current) return;
      wakeTimerRef.current = setTimeout(() => {
        if (!autoSleepWakeModeRef.current) return;
        const current = activeMediaRef.current;
        if (!current || current.sessionId !== sessionId || current.playback !== "playing") {
          return;
        }
        enterWakeMode();
      }, MEDIA_IDLE_TO_WAKE_MS);
    },
    [clearWakeTimer, enterWakeMode],
  );

  const setAutoSleepWakeMode = useCallback(
    (enabled: boolean) => {
      autoSleepWakeModeRef.current = enabled;
      setAutoSleepWakeModeState(enabled);
      writeStoredAutoSleepWake(enabled);
      if (enabled) {
        manualVoiceStopRef.current = false;
        const status = voiceRef.current?.status;
        if (status && status !== "idle" && status !== "closed") {
          enterWakeMode();
        } else if (readStoredWakeConsent() && wakeRef.current?.status === "off") {
          wakeRef.current?.start();
        }
      } else {
        manualVoiceStopRef.current = true;
        clearWakeTimer();
        clearVoiceIdleTimer();
        clearAutoWakeTimer();
        wakeRef.current?.stop();
        // Never auto-start the full voice mic when disabling wake mode; wait for explicit Start voice.
        toast.info("Wake mode disabled — tap Start voice whenever you want to talk.");
      }
    },
    [clearAutoWakeTimer, clearVoiceIdleTimer, clearWakeTimer, enterWakeMode],
  );

  const setActiveMedia = useCallback(
    (input: ActiveMediaInput | null) => {
      clearWakeTimer();
      if (!input) {
        setActiveMediaState(null);
        return;
      }
      const next = createManagedMedia(
        input.query,
        input.media,
        input.url,
        activeMediaRef.current?.sessionId ?? 0,
      );
      setActiveMediaState(next);
      scheduleWakeTransition(next.sessionId);
    },
    [clearWakeTimer, scheduleWakeTransition],
  );

  const playMediaByLink = useCallback(
    (rawUrl: string, kind?: "video" | "music", title?: string) => {
      const resolved = resolveLinkEmbed(rawUrl);
      if (!resolved) {
        toast.error("Please enter a valid video or audio URL starting with https:// or http://.");
        return false;
      }
      const mediaKind: "video" | "music" = kind ?? (resolved.kind === "audio" ? "music" : "video");
      setActiveMedia({
        query: title?.trim() || deriveLinkTitle(rawUrl),
        media: mediaKind,
        url: rawUrl.trim(),
      });
      return true;
    },
    [setActiveMedia],
  );

  const startFocusCompanion = useCallback(async () => {
    setFocusActive(true);
    setRecentlyCompletedFocus(false);
    if (!focusAutoMusicRef.current || !isOnline) return;
    if (activeMediaRef.current?.playback === "playing") {
      fadeMediaVolume(25, 800);
      return;
    }
    const seedQuery =
      likedTracksRef.current[0] || "lofi hip hop beats to study chill focus instrumental";
    setMediaVolume(25);
    try {
      const found = await nextMediaSearch({
        data: {
          query: seedQuery,
          media: "music",
          excludeUrls: [],
        },
      });
      if (found.url) {
        setActiveMedia({
          query: likedTracksRef.current[0] ? `${seedQuery} (Focus Mix)` : "Focus Lo-Fi Playlist",
          media: "music",
          url: found.url,
        });
      }
    } catch {
      // silent fallback if offline or search unavailable
    }
  }, [fadeMediaVolume, isOnline, nextMediaSearch, setActiveMedia, setMediaVolume]);

  const endFocusCompanion = useCallback(
    (completed = false) => {
      setFocusActive(false);
      if (completed) {
        setRecentlyCompletedFocus(true);
        if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current);
        celebrateTimerRef.current = setTimeout(() => setRecentlyCompletedFocus(false), 9000);
        if (activeMediaRef.current?.playback === "playing") {
          fadeMediaVolume(0, 1200);
        }
      }
    },
    [fadeMediaVolume],
  );

  const likeCurrentMedia = useCallback(
    async (
      playSimilar = false,
      override?: { query: string; media: "video" | "music"; url?: string },
    ) => {
      const target = activeMediaRef.current
        ? {
            query: override?.query || activeMediaRef.current.query,
            media: override?.media ?? activeMediaRef.current.media,
            url: override?.url ?? activeMediaRef.current.url,
          }
        : override?.query
          ? { query: override.query, media: override.media, url: override.url ?? "" }
          : null;

      if (!target) {
        toast.info("Nothing is playing to like right now.");
        return;
      }

      const nextLiked = Array.from(new Set([target.query, ...likedTracksRef.current])).slice(0, 40);
      likedTracksRef.current = nextLiked;
      setLikedTracks(nextLiked);
      writeStoredLikedMedia(nextLiked);

      try {
        if (target.url) {
          await saveMediaToLibrary({
            data: {
              title: target.query,
              folder: "Favorites",
              kind: target.media,
              content: "",
              url: target.url,
            },
          });
        }
        const user = await waitForFirebaseAuth();
        if (user) {
          await createMemory(
            formatTaggedMemory("CHAT_LEARNED", formatLikedMediaMemory(target.query, target.media)),
          );
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["library"] }),
          queryClient.invalidateQueries({ queryKey: ["folders"] }),
          queryClient.invalidateQueries({ queryKey: ["memories"] }),
        ]);
        toast.success(`Saved “${target.query}” to Favorites & learned your taste!`);
      } catch {
        toast.success(`Liked “${target.query}”`);
      }

      if (playSimilar) {
        const similarQuery = buildSimilarMediaQuery(target.query, target.media, nextLiked);
        const excludeUrls = activeMediaRef.current
          ? Array.from(
              new Set(
                [...activeMediaRef.current.triedUrls, activeMediaRef.current.url]
                  .map((u) => u.trim())
                  .filter(Boolean),
              ),
            )
          : [];
        toast.info(`Finding ${target.media === "music" ? "similar songs" : "similar videos"}…`);
        try {
          const found = await nextMediaSearch({
            data: {
              query: similarQuery,
              media: target.media,
              excludeUrls,
            },
          });
          if (found.url) {
            const next = createManagedMedia(
              `${target.query} Mix`,
              target.media,
              found.url,
              activeMediaRef.current?.sessionId ?? 0,
            );
            setActiveMediaState({
              ...next,
              triedUrls: Array.from(new Set([...excludeUrls, found.url])),
            });
            scheduleWakeTransition(next.sessionId);
          } else {
            toast.error("Could not find a similar track right now.");
          }
        } catch {
          toast.error("Could not search similar media right now.");
        }
      }
    },
    [nextMediaSearch, queryClient, saveMediaToLibrary, scheduleWakeTransition],
  );

  const controlActiveMedia = useCallback(
    async (command: MediaCommand) => {
      const current = activeMediaRef.current;
      const result = applyMediaCommand(current, command);

      if (command === "close") {
        clearWakeTimer();
        setActiveMediaState(null);
        return;
      }

      if (command === "pause") {
        clearWakeTimer();
        setActiveMediaState(result.next);
        return;
      }

      if (command === "resume" || command === "switch_to_audio" || command === "switch_to_video") {
        setActiveMediaState(result.next);
        if (result.next) {
          scheduleWakeTransition(result.next.sessionId);
        }
        return;
      }

      if (result.needsNextSearch && current) {
        clearWakeTimer();
        const isCurrentLiked = likedTracksRef.current.some(
          (t) => t.toLowerCase() === current.query.toLowerCase(),
        );
        const searchQuery = isCurrentLiked
          ? buildSimilarMediaQuery(current.query, current.media, likedTracksRef.current)
          : current.query;
        toast.info(
          isCurrentLiked
            ? `Playing something similar to ${current.query}…`
            : `Searching another ${current.media === "music" ? "audio track" : "video"}…`,
        );
        try {
          const found = await nextMediaSearch({
            data: {
              query: searchQuery,
              media: current.media,
              excludeUrls: result.excludeUrls,
            },
          });
          if (!found.url) {
            toast.error("No more alternate results found.");
            return;
          }
          const updated: ActiveMedia = {
            ...current,
            url: found.url,
            playback: "playing",
            triedUrls: Array.from(new Set([...result.excludeUrls, found.url])),
            sessionId: current.sessionId + 1,
          };
          setActiveMediaState(updated);
          scheduleWakeTransition(updated.sessionId);
        } catch {
          toast.error("Could not find another result right now.");
        }
      }
    },
    [clearWakeTimer, nextMediaSearch, scheduleWakeTransition],
  );

  const restoreWakeIfNeededAfterAlarm = useCallback(() => {
    if (!wasWakeActiveForAlarmRef.current) return;
    wasWakeActiveForAlarmRef.current = false;
    setTimeout(() => {
      if (!activeAlarmRef.current && voiceRef.current?.status !== "connected") {
        wakeRef.current?.start();
      }
    }, 1500);
  }, []);

  const closeAlarmOsChrome = useCallback(() => {
    if (alarmNotificationRef.current) {
      try {
        alarmNotificationRef.current.close();
      } catch {
        // ignore close errors
      }
      alarmNotificationRef.current = null;
    }
    try {
      getDesktopBridge()?.hideAlarmPopup?.();
    } catch {
      // ignore desktop bridge errors
    }
  }, []);

  const broadcastAlarmSync = useCallback(
    (payload: { type: "ALARM_SHOW"; alarm: ActiveAlarmSession } | { type: "ALARM_HIDE" }) => {
      try {
        alarmChannelRef.current?.postMessage(payload);
      } catch {
        // ignore channel errors
      }
    },
    [],
  );

  const triggerAlarmInternal = useCallback(
    (alarm: ActiveAlarmSession, isRemote: boolean) => {
      const wakeStatus = wakeRef.current?.status;
      if (wakeStatus === "listening" || wakeStatus === "starting") {
        wasWakeActiveForAlarmRef.current = true;
        wakeRef.current?.stop();
      }
      setActiveAlarm((prev) => {
        if (prev && prev.id === alarm.id && prev.mode === alarm.mode) return prev;
        return alarm;
      });
      if (!isRemote && typeof window !== "undefined") {
        try {
          window.focus?.();
        } catch {
          // ignore focus restrictions
        }
        try {
          getDesktopBridge()?.showAlarmPopup?.({
            id: alarm.id,
            title: alarm.title,
            mode: alarm.mode,
          });
        } catch {
          // ignore desktop bridge errors
        }
        if ("Notification" in window && Notification.permission === "granted") {
          try {
            alarmNotificationRef.current?.close();
            const note = new Notification(
              alarm.mode === "followup"
                ? `1-Hour Check-In: ${alarm.title}`
                : `BuddyX Alarm: ${alarm.title}`,
              {
                body:
                  alarm.mode === "followup"
                    ? "Did you finish? Tap or speak to BuddyX."
                    : "BuddyX woke up for this reminder. Tap to respond.",
                tag: `buddyx-alarm-${alarm.id}`,
                requireInteraction: true,
              },
            );
            note.onclick = () => {
              try {
                window.focus();
                note.close();
              } catch {
                // ignore
              }
            };
            alarmNotificationRef.current = note;
          } catch {
            // ignore notification errors
          }
        }
        broadcastAlarmSync({ type: "ALARM_SHOW", alarm });
      }
    },
    [broadcastAlarmSync],
  );

  const triggerAlarm = useCallback(
    (alarm: ActiveAlarmSession) => {
      triggerAlarmInternal(alarm, false);
    },
    [triggerAlarmInternal],
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(ALARM_BROADCAST_CHANNEL);
    alarmChannelRef.current = ch;
    ch.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        { type?: "ALARM_SHOW"; alarm?: ActiveAlarmSession } | { type?: "ALARM_HIDE" } | undefined;
      if (msg?.type === "ALARM_SHOW" && msg.alarm) {
        triggerAlarmInternal(msg.alarm, true);
      } else if (msg?.type === "ALARM_HIDE") {
        closeAlarmOsChrome();
        setActiveAlarm(null);
      }
    };
    return () => {
      ch.close();
      alarmChannelRef.current = null;
      closeAlarmOsChrome();
    };
  }, [closeAlarmOsChrome, triggerAlarmInternal]);

  const dismissAlarm = useCallback(() => {
    setActiveAlarm(null);
    closeAlarmOsChrome();
    broadcastAlarmSync({ type: "ALARM_HIDE" });
    restoreWakeIfNeededAfterAlarm();
  }, [broadcastAlarmSync, closeAlarmOsChrome, restoreWakeIfNeededAfterAlarm]);

  const snoozeAlarm = useCallback(
    async (minutes: number) => {
      const current = activeAlarmRef.current;
      if (!current) return;
      const nextDue = computeSnoozeDueIso(minutes);
      setActiveAlarm(null);
      closeAlarmOsChrome();
      broadcastAlarmSync({ type: "ALARM_HIDE" });
      const filtered = readStoredFollowUps().filter((entry) => entry.id !== current.id);
      writeStoredFollowUps(filtered);

      try {
        const parsedWs = await fetchWorkspaceSettings();
        const key = normalizeTaskKey(current.title);
        if (key) {
          const nextCount = (parsedWs.taskSnoozeCounts[key] ?? 0) + 1;
          await updateWorkspaceFn({
            data: {
              settings: {
                taskSnoozeCounts: { [key]: nextCount },
              },
              undo: false,
            },
          });
        }
      } catch {
        // non-blocking snooze counter update
      }

      if (!current.id.startsWith("offline-")) {
        try {
          await patchReminder(current.id, { due_at: nextDue, done: false });
        } catch {
          toast.error("Could not reschedule alarm.");
          return;
        }
        await queryClient.invalidateQueries({ queryKey: ["reminders"] });
        await queryClient.invalidateQueries({ queryKey: ["workspace"] });
      }

      const label =
        minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} hour(s)` : `${minutes} min`;
      toast.success(`Snoozed "${current.title}" for ${label}`);
      speakWithBuddyVoice(
        buildAlarmConfirmText("snooze", current.title, label, preferredLanguageRef.current),
        {
          gender: avatarGenderRef.current,
          volumePercent: robotVolumeRef.current,
          tuning: voiceTuningRef.current,
          language: preferredLanguageRef.current,
          maxDurationMs: 6000,
        },
      );
      restoreWakeIfNeededAfterAlarm();
    },
    [
      broadcastAlarmSync,
      closeAlarmOsChrome,
      queryClient,
      restoreWakeIfNeededAfterAlarm,
      updateWorkspaceFn,
    ],
  );

  const autoSnoozeToSleep = useCallback(
    async (minutes: number) => {
      wasWakeActiveForAlarmRef.current = true;
      await snoozeAlarm(minutes);
      setTimeout(() => {
        if (!activeAlarmRef.current) {
          enterWakeMode();
        }
      }, 2200);
    },
    [enterWakeMode, snoozeAlarm],
  );

  const startAlarmTask = useCallback(async () => {
    const current = activeAlarmRef.current;
    if (!current) return;
    setActiveAlarm(null);
    closeAlarmOsChrome();
    broadcastAlarmSync({ type: "ALARM_HIDE" });
    const existing = readStoredFollowUps().filter((entry) => entry.id !== current.id);
    const dueAtMs = computeFollowUpDueMs(60);
    writeStoredFollowUps([...existing, { id: current.id, title: current.title, dueAtMs }]);
    if (!current.id.startsWith("offline-")) {
      await patchReminder(current.id, { due_at: computeSnoozeDueIso(65), done: false });
      await queryClient.invalidateQueries({ queryKey: ["reminders"] });
    }
    toast.success(`Started "${current.title}" — I'll check in after 1 hour.`);
    speakWithBuddyVoice(
      buildAlarmConfirmText("start", current.title, "", preferredLanguageRef.current),
      {
        gender: avatarGenderRef.current,
        volumePercent: robotVolumeRef.current,
        tuning: voiceTuningRef.current,
        language: preferredLanguageRef.current,
        maxDurationMs: 6000,
      },
    );
    restoreWakeIfNeededAfterAlarm();
  }, [broadcastAlarmSync, closeAlarmOsChrome, queryClient, restoreWakeIfNeededAfterAlarm]);

  const completeAlarmDone = useCallback(async () => {
    const current = activeAlarmRef.current;
    if (!current) return;
    setActiveAlarm(null);
    closeAlarmOsChrome();
    broadcastAlarmSync({ type: "ALARM_HIDE" });
    writeStoredFollowUps(readStoredFollowUps().filter((entry) => entry.id !== current.id));
    if (!current.id.startsWith("offline-")) {
      try {
        await removeReminder(current.id);
      } catch {
        toast.error("Could not delete completed alarm.");
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ["reminders"] });
    }
    toast.success(`Okay! Completed & removed "${current.title}".`);
    speakWithBuddyVoice(
      buildAlarmConfirmText("done", current.title, "", preferredLanguageRef.current),
      {
        gender: avatarGenderRef.current,
        volumePercent: robotVolumeRef.current,
        tuning: voiceTuningRef.current,
        language: preferredLanguageRef.current,
        maxDurationMs: 6000,
      },
    );
    restoreWakeIfNeededAfterAlarm();
  }, [broadcastAlarmSync, closeAlarmOsChrome, queryClient, restoreWakeIfNeededAfterAlarm]);

  const saveCaptureBlobInternal = useCallback(
    async (
      kind: CaptureItemKind,
      blob: Blob,
      durationSec: number,
      saveToFiles = false,
      libraryDataUrlOverride?: string,
    ): Promise<RecordedCaptureItem | null> => {
      try {
        const mimeType =
          blob.type ||
          (kind === "screenshot"
            ? SCREENSHOT_MIME
            : kind === "screen_video" || kind === "camera_video"
              ? "video/webm"
              : "audio/webm");
        const url = URL.createObjectURL(blob);
        const filename = buildCaptureFilename(kind, mimeType);
        let dataBase64: string | undefined;
        if (blob.size <= 4_200_000) {
          dataBase64 = await new Promise<string | undefined>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => {
              const res = String(reader.result ?? "");
              const comma = res.indexOf(",");
              resolve(comma >= 0 ? res.slice(comma + 1) : undefined);
            };
            reader.onerror = () => resolve(undefined);
            reader.readAsDataURL(blob);
          });
        }

        const item: RecordedCaptureItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          kind,
          title: filename,
          mimeType,
          url,
          ...(dataBase64 ? { dataBase64 } : {}),
          sizeBytes: blob.size,
          durationSec,
          createdAt: new Date().toISOString(),
        };

        // Update local capture list FIRST so cloud save issues never drop a local capture
        setCaptureState((prev) => ({
          ...prev,
          captures: [item, ...prev.captures].slice(0, 20),
          captureError: null,
          pendingCaptureAction: null,
        }));

        const targetFolder = folderForCaptureKind(kind);
        const libraryUrl =
          libraryDataUrlOverride ||
          (dataBase64 ? `data:${item.mimeType};base64,${dataBase64}` : "");
        if (saveToFiles && libraryUrl) {
          const libKind: "image" | "video" | "music" =
            kind === "screenshot"
              ? "image"
              : kind === "screen_video" || kind === "camera_video"
                ? "video"
                : "music";
          void saveMediaToLibrary({
            data: {
              title: filename,
              folder: targetFolder,
              kind: libKind,
              content:
                kind === "screenshot"
                  ? `PNG screenshot captured on ${new Date().toLocaleString()}`
                  : `Recorded ${kind.replace(/_/g, " ")} (${durationSec}s)`,
              url: libraryUrl,
            },
          })
            .then(() =>
              Promise.all([
                queryClient.invalidateQueries({ queryKey: ["library"] }),
                queryClient.invalidateQueries({ queryKey: ["folders"] }),
              ]),
            )
            .catch(() => {
              // Local capture in /capture remains downloadable even if remote library insert fails
            });
        } else if (saveToFiles && !libraryUrl) {
          toast.info(
            `Saved locally (${formatBytesCompact(blob.size)}) — download from Capture to keep a copy.`,
          );
        }
        return item;
      } catch {
        return null;
      }
    },
    [queryClient, saveMediaToLibrary],
  );

  const saveCaptureToFiles = useCallback(
    async (captureId: string): Promise<boolean> => {
      const target = capturesRef.current.find((c) => c.id === captureId);
      if (!target) return false;
      if (!target.dataBase64) {
        toast.info("File is larger than inline library storage — click Download instead.");
        return false;
      }
      const libKind: "image" | "video" | "music" =
        target.kind === "screenshot"
          ? "image"
          : target.kind === "screen_video" || target.kind === "camera_video"
            ? "video"
            : "music";
      const targetFolder = folderForCaptureKind(target.kind);
      await saveMediaToLibrary({
        data: {
          title: target.title,
          folder: targetFolder,
          kind: libKind,
          content: `Captured ${target.kind.replace(/_/g, " ")} on ${new Date(target.createdAt).toLocaleString()}`,
          url: `data:${target.mimeType};base64,${target.dataBase64}`,
        },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["library"] }),
        queryClient.invalidateQueries({ queryKey: ["folders"] }),
      ]);
      return true;
    },
    [queryClient, saveMediaToLibrary],
  );

  const deleteCaptureEntry = useCallback((captureId: string) => {
    setCaptureState((prev) => {
      const found = prev.captures.find((c) => c.id === captureId);
      if (found?.url?.startsWith("blob:")) {
        try {
          URL.revokeObjectURL(found.url);
        } catch {
          // ignore
        }
      }
      return {
        ...prev,
        captures: prev.captures.filter((c) => c.id !== captureId),
      };
    });
  }, []);

  const dismissPendingCapture = useCallback(() => {
    setCaptureState((prev) => ({ ...prev, pendingCaptureAction: null }));
  }, []);

  const releaseReusableScreenCapture = useCallback(() => {
    if (persistedScreenStreamRef.current) {
      persistedScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      persistedScreenStreamRef.current = null;
    }
    setHasReusableScreenPermission(false);
  }, []);

  const acquireDesktopScreenStream = useCallback(
    async (mode: "screenshot" | "screen" | "system_audio"): Promise<MediaStream> => {
      let stream: MediaStream | null = null;
      let lastErr: unknown = null;
      const wantsAudio = mode === "screen" || mode === "system_audio";

      if (navigator.mediaDevices?.getDisplayMedia) {
        try {
          const videoConstraint: MediaTrackConstraints | boolean =
            mode === "screenshot"
              ? ({
                  displaySurface: "monitor",
                  frameRate: { ideal: 15, max: 30 },
                } as MediaTrackConstraints)
              : true;
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: videoConstraint,
            audio: wantsAudio,
          });
        } catch (err) {
          lastErr = err;
          if (!isScreenCaptureCanceled(err)) {
            try {
              stream = await navigator.mediaDevices.getDisplayMedia({
                video: true,
                audio: false,
              });
            } catch (err2) {
              lastErr = err2;
            }
          }
        }
      }

      if (!stream && !isScreenCaptureCanceled(lastErr) && navigator.mediaDevices?.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: wantsAudio
              ? ({
                  mandatory: { chromeMediaSource: "desktop" },
                } as unknown as MediaTrackConstraints)
              : false,
            video: {
              mandatory: { chromeMediaSource: "desktop" },
            } as unknown as MediaTrackConstraints,
          });
        } catch (err3) {
          if (!lastErr) lastErr = err3;
        }
      }

      if (!stream) {
        throw lastErr ?? new Error("Screen capture unavailable in this browser.");
      }
      return stream;
    },
    [],
  );

  const saveCanvasScreenshot = useCallback(
    async (canvas: HTMLCanvasElement, saveToFiles: boolean): Promise<boolean> => {
      const encodePng = (src: HTMLCanvasElement) =>
        new Promise<Blob | null>((resolve) => src.toBlob(resolve, SCREENSHOT_MIME));

      let pngBlob = await encodePng(canvas);
      if (!pngBlob) throw new Error("Could not encode PNG screenshot.");

      // Always stay PNG — gently scale down only if exceeding inline library upload cap
      for (const maxW of [1440, 1080, 800]) {
        if (pngBlob.size <= 2_400_000 || canvas.width <= maxW) break;
        const ratio = maxW / canvas.width;
        const resized = document.createElement("canvas");
        resized.width = Math.max(320, Math.round(canvas.width * ratio));
        resized.height = Math.max(180, Math.round(canvas.height * ratio));
        const rCtx = resized.getContext("2d");
        if (!rCtx) break;
        rCtx.drawImage(canvas, 0, 0, resized.width, resized.height);
        const nextBlob = await encodePng(resized);
        if (nextBlob) pngBlob = nextBlob;
      }

      const saved = await saveCaptureBlobInternal("screenshot", pngBlob, 0, saveToFiles);
      if (saved) {
        toast.success(
          `PNG screenshot saved to ${folderForCaptureKind("screenshot")}: ${saved.title}`,
        );
        return true;
      }
      return false;
    },
    [saveCaptureBlobInternal],
  );

  const saveCaptureClipboardImage = useCallback(
    async (file: Blob): Promise<boolean> => {
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("Could not read screenshot image."));
          reader.readAsDataURL(file);
        });
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("Could not decode image."));
          el.src = dataUrl;
        });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(160, Math.min(1920, img.naturalWidth || 1280));
        canvas.height = Math.max(90, Math.min(1080, img.naturalHeight || 720));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable.");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return await saveCanvasScreenshot(canvas, true);
      } catch {
        toast.error("Could not save pasted screenshot image.");
        return false;
      }
    },
    [saveCanvasScreenshot],
  );

  const takePcScreenshot = useCallback(
    async (
      options: { saveToFiles?: boolean; preferAppView?: boolean; fromVoice?: boolean } = {},
    ): Promise<boolean> => {
      const saveToFiles = options.saveToFiles ?? true;
      let attachedVideo: HTMLVideoElement | null = null;
      try {
        setCaptureState((prev) => ({ ...prev, captureError: null, pendingCaptureAction: null }));

        const existingLiveStream =
          visualModeRef.current === "screen" ? visualStreamRef.current : null;
        const liveTrack = existingLiveStream?.getVideoTracks().find((t) => t.readyState === "live");

        // 1. If static snapshot already shared via Ctrl+V / file, save it directly
        if (!liveTrack && visualImagePreview && visualModeRef.current === "screen") {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("Snapshot unavailable."));
            el.src = visualImagePreview;
          });
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(320, Math.min(1920, img.naturalWidth || 1280));
          canvas.height = Math.max(180, Math.min(1080, img.naturalHeight || 720));
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            return await saveCanvasScreenshot(canvas, saveToFiles);
          }
        }

        const persistedTrack = persistedScreenStreamRef.current
          ?.getVideoTracks()
          .find((t) => t.readyState === "live");

        const caps = detectDeviceCaptureCapabilities();
        const strategy = pickScreenshotStrategy(caps, {
          hasActiveVisualStream: Boolean(liveTrack),
          hasPersistedScreenStream: Boolean(persistedTrack),
          preferAppView: options.preferAppView,
          fromVoice: options.fromVoice,
        });

        // 2. App-view instant capture when mobile, no OS screen picker, preferAppView, or voice without cached permission
        if (strategy === "app_view_only" || strategy === "app_view_with_prompt") {
          const { canvas } = await captureAppViewportToBlob();
          const saved = await saveCanvasScreenshot(canvas, saveToFiles);
          if (strategy === "app_view_with_prompt" && caps.hasDisplayCapture) {
            setCaptureState((prev) => ({
              ...prev,
              pendingCaptureAction: "screenshot",
            }));
          }
          return saved;
        }

        // 3. Reuse active screen stream or one-time persisted whole-PC stream, else prompt once and keep alive
        let sourceStream: MediaStream;
        if (liveTrack && existingLiveStream) {
          sourceStream = existingLiveStream;
        } else if (persistedTrack && persistedScreenStreamRef.current) {
          sourceStream = persistedScreenStreamRef.current;
        } else {
          try {
            const acquiredStream = await acquireDesktopScreenStream("screenshot");
            persistedScreenStreamRef.current = acquiredStream;
            setHasReusableScreenPermission(true);
            const [firstTrack] = acquiredStream.getVideoTracks();
            firstTrack?.addEventListener("ended", () => {
              if (persistedScreenStreamRef.current === acquiredStream) {
                persistedScreenStreamRef.current = null;
                setHasReusableScreenPermission(false);
              }
            });
            sourceStream = acquiredStream;
          } catch (dispErr) {
            if (requiresUserGestureOrUnsupported(dispErr) || !caps.hasDisplayCapture) {
              const { canvas } = await captureAppViewportToBlob();
              const saved = await saveCanvasScreenshot(canvas, saveToFiles);
              if (caps.hasDisplayCapture) {
                setCaptureState((prev) => ({
                  ...prev,
                  pendingCaptureAction: "screenshot",
                }));
              }
              return saved;
            }
            throw dispErr;
          }
        }

        const videoTrack = sourceStream.getVideoTracks()[0];
        if (!videoTrack) throw new Error("No video frame returned from screen capture.");

        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable.");

        let capturedViaImageCapture = false;
        const ImageCaptureCtor = (
          window as unknown as {
            ImageCapture?: new (track: MediaStreamTrack) => { grabFrame(): Promise<ImageBitmap> };
          }
        ).ImageCapture;

        if (typeof ImageCaptureCtor === "function") {
          try {
            const ic = new ImageCaptureCtor(videoTrack);
            const bitmap = await ic.grabFrame();
            const scale = Math.min(1, 1920 / Math.max(1, bitmap.width || 1280));
            canvas.width = Math.max(320, Math.round((bitmap.width || 1280) * scale));
            canvas.height = Math.max(180, Math.round((bitmap.height || 720) * scale));
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close?.();
            capturedViaImageCapture = true;
          } catch {
            capturedViaImageCapture = false;
          }
        }

        if (!capturedViaImageCapture) {
          attachedVideo = document.createElement("video");
          attachedVideo.muted = true;
          attachedVideo.playsInline = true;
          attachedVideo.autoplay = true;
          attachedVideo.style.position = "fixed";
          attachedVideo.style.left = "-9999px";
          attachedVideo.style.top = "0";
          attachedVideo.style.width = "16px";
          attachedVideo.style.height = "16px";
          attachedVideo.style.opacity = "0";
          attachedVideo.style.pointerEvents = "none";
          document.body.appendChild(attachedVideo);
          attachedVideo.srcObject = sourceStream;
          await attachedVideo.play().catch(() => {});

          await new Promise<void>((resolve) => {
            if (attachedVideo && attachedVideo.readyState >= 2 && attachedVideo.videoWidth > 0) {
              resolve();
              return;
            }
            const timer = window.setTimeout(resolve, 1200);
            const done = () => {
              window.clearTimeout(timer);
              resolve();
            };
            if (attachedVideo) {
              attachedVideo.onloadeddata = done;
              attachedVideo.oncanplay = done;
            }
          });
          await new Promise((r) => window.setTimeout(r, 90));

          const vw = attachedVideo.videoWidth || 1280;
          const vh = attachedVideo.videoHeight || 720;
          const scale = Math.min(1, 1920 / Math.max(1, vw));
          canvas.width = Math.max(320, Math.round(vw * scale));
          canvas.height = Math.max(180, Math.round(vh * scale));
          ctx.drawImage(attachedVideo, 0, 0, canvas.width, canvas.height);
        }

        return await saveCanvasScreenshot(canvas, saveToFiles);
      } catch (err) {
        const msg = formatCameraOrScreenError(err, "screen");
        const needsClickRetry = !isScreenCaptureCanceled(err);
        setCaptureState((prev) => ({
          ...prev,
          captureError: msg,
          pendingCaptureAction: needsClickRetry ? "screenshot" : prev.pendingCaptureAction,
        }));
        if (needsClickRetry) {
          toast.error(msg);
        }
        return false;
      } finally {
        if (attachedVideo) {
          attachedVideo.srcObject = null;
          attachedVideo.remove();
        }
      }
    },
    [acquireDesktopScreenStream, saveCanvasScreenshot, visualImagePreview],
  );

  const importCapturedMediaFile = useCallback(
    async (file: File, preferredKind?: CaptureItemKind): Promise<boolean> => {
      try {
        const typeLower = (file.type || "").toLowerCase();
        if (typeLower.startsWith("image/") && preferredKind !== "camera_video") {
          return await saveCaptureClipboardImage(file);
        }
        const resolvedKind: CaptureItemKind =
          preferredKind ??
          (typeLower.startsWith("video/")
            ? "camera_video"
            : typeLower.startsWith("audio/")
              ? "mic_audio"
              : "screenshot");
        const saved = await saveCaptureBlobInternal(resolvedKind, file, 0, true);
        if (saved) {
          toast.success(`Saved capture: ${saved.title}`);
          return true;
        }
        return false;
      } catch {
        toast.error("Could not import captured media file.");
        return false;
      }
    },
    [saveCaptureBlobInternal, saveCaptureClipboardImage],
  );

  const stopCaptureRecording = useCallback(() => {
    captureCleanupRef.current?.();
    captureCleanupRef.current = null;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        // ignore stop error
      }
    } else {
      captureStreamsRef.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      captureStreamsRef.current = [];
      mediaRecorderRef.current = null;
      setCaptureState((prev) => ({
        ...prev,
        recordingKind: null,
        recordingStartedAt: null,
      }));
    }
  }, []);

  const acquireCameraVideoStream = useCallback(async (): Promise<MediaStream> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera video recording unavailable on this device.");
    }
    const attempts: MediaStreamConstraints[] = [
      {
        video: { facingMode: "environment" },
        audio: { echoCancellation: true, noiseSuppression: true },
      },
      { video: true, audio: true },
      { video: { facingMode: "environment" }, audio: false },
      { video: true, audio: false },
    ];
    let lastErr: unknown = null;
    for (const constraints of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        lastErr = err;
        if (isScreenCaptureCanceled(err)) break;
      }
    }
    throw lastErr ?? new Error("Camera unavailable.");
  }, []);

  const startCaptureRecording = useCallback(
    async (kind: CaptureRecordingKind, options: { fromVoice?: boolean } = {}): Promise<boolean> => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        stopCaptureRecording();
      }
      setCaptureState((prev) => ({ ...prev, captureError: null, pendingCaptureAction: null }));

      const existingLive = visualStreamRef.current;
      const liveTrack = existingLive?.getVideoTracks().find((t) => t.readyState === "live");
      const caps = detectDeviceCaptureCapabilities();
      const strategy = pickRecordingStrategy(kind, caps, {
        fromVoice: options.fromVoice,
        hasActiveVisualStream: Boolean(liveTrack),
      });

      // Pause wake listener temporarily when acquiring mobile/desktop mic or camera hardware
      if (
        (kind === "mic" || kind === "camera" || strategy === "mic" || strategy === "camera") &&
        (wakeRef.current?.status === "listening" || wakeRef.current?.status === "starting")
      ) {
        wakeRef.current?.stop();
      }

      if (strategy === "prompt_display_media") {
        setCaptureState((prev) => ({
          ...prev,
          captureError: null,
          pendingCaptureAction: kind,
        }));
        toast.info(
          kind === "screen"
            ? "Tap Allow & Start in the bar below to pick your screen, or record App View."
            : "Tap Allow & Start in the bar below to pick which tab/screen audio to record.",
        );
        return false;
      }

      const ownedStreams: MediaStream[] = [];
      let effectiveKind: CaptureRecordingKind = kind;
      try {
        let recordStream: MediaStream;

        if (strategy === "mic") {
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Microphone recording unavailable.");
          }
          const mic = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
            video: false,
          });
          ownedStreams.push(mic);
          recordStream = mic;
          if (kind === "system_audio") {
            effectiveKind = "mic";
            toast.info(
              "System audio capture isn't exposed on mobile — recording microphone instead.",
            );
          }
        } else if (strategy === "camera" || strategy === "camera_fallback") {
          const camStream = await acquireCameraVideoStream();
          ownedStreams.push(camStream);
          recordStream = camStream;
          effectiveKind = "camera";
        } else if (strategy === "app_view_fallback") {
          const appStream = createAppViewportVideoStream(12);
          captureCleanupRef.current = appStream.stop;
          ownedStreams.push(appStream.stream);
          recordStream = appStream.stream;
          toast.info("Recording BuddyX app screen view.");
        } else if (kind === "screen") {
          if (existingLive && liveTrack) {
            recordStream = existingLive;
          } else {
            try {
              const display = await acquireDesktopScreenStream("screen");
              ownedStreams.push(display);
              recordStream = display;
            } catch (err) {
              if (requiresUserGestureOrUnsupported(err)) {
                const appStream = createAppViewportVideoStream(12);
                captureCleanupRef.current = appStream.stop;
                ownedStreams.push(appStream.stream);
                recordStream = appStream.stream;
                toast.info(
                  "Desktop picker needs a direct click — recording BuddyX app view instead.",
                );
              } else {
                throw err;
              }
            }
          }
        } else {
          const display = await acquireDesktopScreenStream("system_audio");
          ownedStreams.push(display);
          const audioTracks = display.getAudioTracks();
          if (audioTracks.length === 0) {
            display.getTracks().forEach((t) => t.stop());
            const msg =
              "No PC sound track was shared — pick Chrome Tab or Entire Screen and tick 'Share audio'.";
            setCaptureState((prev) => ({
              ...prev,
              captureError: msg,
              pendingCaptureAction: "system_audio",
            }));
            toast.error(msg);
            return false;
          }
          recordStream = new MediaStream(audioTracks);
        }

        const isVideo = effectiveKind === "screen" || effectiveKind === "camera";
        const mimeType = pickSupportedRecorderMimeType(isVideo ? "video" : "audio");
        let recorder: MediaRecorder;
        try {
          recorder = new MediaRecorder(recordStream, mimeType ? { mimeType } : undefined);
        } catch {
          recorder = new MediaRecorder(recordStream);
        }
        const chunks: BlobPart[] = [];
        const startedAt = Date.now();

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        recorder.onstop = () => {
          captureCleanupRef.current?.();
          captureCleanupRef.current = null;
          const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          ownedStreams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
          captureStreamsRef.current = [];
          mediaRecorderRef.current = null;
          setCaptureState((prev) => ({
            ...prev,
            recordingKind: null,
            recordingStartedAt: null,
          }));

          const outType = recorder.mimeType || mimeType || (isVideo ? "video/webm" : "audio/webm");
          const finalBlob = new Blob(chunks, { type: outType });
          if (finalBlob.size > 0) {
            const itemKind: CaptureItemKind =
              effectiveKind === "screen"
                ? "screen_video"
                : effectiveKind === "camera"
                  ? "camera_video"
                  : effectiveKind === "mic"
                    ? "mic_audio"
                    : "system_audio";
            void saveCaptureBlobInternal(itemKind, finalBlob, durationSec, true).then((saved) => {
              if (saved) {
                toast.success(`Saved to ${folderForCaptureKind(itemKind)}: ${saved.title}`);
              }
            });
          }
        };

        recordStream.getTracks()[0]?.addEventListener("ended", () => {
          if (mediaRecorderRef.current === recorder && recorder.state !== "inactive") {
            recorder.stop();
          }
        });

        captureStreamsRef.current = ownedStreams;
        mediaRecorderRef.current = recorder;
        recorder.start(1000);
        setCaptureState((prev) => ({
          ...prev,
          recordingKind: effectiveKind,
          recordingStartedAt: startedAt,
          captureError: null,
          pendingCaptureAction: null,
        }));
        toast.info(
          effectiveKind === "screen"
            ? "Screen recording started."
            : effectiveKind === "camera"
              ? "Camera video recording started."
              : effectiveKind === "mic"
                ? "Microphone recording started."
                : "PC sound recording started.",
        );
        return true;
      } catch (err) {
        captureCleanupRef.current?.();
        captureCleanupRef.current = null;
        ownedStreams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
        const msg = formatCameraOrScreenError(
          err,
          effectiveKind === "mic" || effectiveKind === "camera" ? "camera" : "screen",
        );
        const needsClickRetry = !isScreenCaptureCanceled(err);
        setCaptureState((prev) => ({
          ...prev,
          captureError: msg,
          pendingCaptureAction: needsClickRetry ? effectiveKind : prev.pendingCaptureAction,
        }));
        if (needsClickRetry) {
          toast.error(msg);
        }
        return false;
      }
    },
    [
      acquireCameraVideoStream,
      acquireDesktopScreenStream,
      saveCaptureBlobInternal,
      stopCaptureRecording,
    ],
  );

  const runPendingCaptureAction = useCallback(async () => {
    const pending = captureState.pendingCaptureAction;
    if (!pending) return;
    setCaptureState((prev) => ({ ...prev, pendingCaptureAction: null }));
    if (pending === "screenshot") {
      await takePcScreenshot({ saveToFiles: true, fromVoice: false });
    } else {
      await startCaptureRecording(pending, { fromVoice: false });
    }
  }, [captureState.pendingCaptureAction, startCaptureRecording, takePcScreenshot]);

  const executeCaptureAction = useCallback(
    async (action: Extract<BuddyAction, { kind: "capture" }>) => {
      const normalized = normalizeCaptureTargetFromAction(action.target);
      if (normalized === "screenshot" || action.action === "take") {
        await takePcScreenshot({ saveToFiles: true, fromVoice: true });
        return;
      }
      if (action.action === "stop") {
        stopCaptureRecording();
        return;
      }
      await startCaptureRecording(normalized, { fromVoice: true });
    },
    [startCaptureRecording, stopCaptureRecording, takePcScreenshot],
  );

  const dispatchFocusControl = useCallback(
    (cmd: { command: "start" | "pause" | "reset"; minutes?: number; task?: string }) => {
      setFocusControlRequest({ id: Date.now(), ...cmd });
      if (cmd.command === "start") {
        void navigate({ to: "/focus" });
      }
    },
    [navigate],
  );

  const executeAppControl = useCallback(
    async (action: Extract<BuddyAction, { kind: "app_control" }>) => {
      const payload = action.payload ?? {};
      const op = action.operation.toLowerCase();

      if (op === "set_theme" && typeof payload["theme"] === "string") {
        applyThemeMood(payload["theme"] as ThemeMood);
      } else if (op === "set_language" && typeof payload["preferredLanguage"] === "string") {
        setPreferredLanguage(payload["preferredLanguage"]);
      } else if (op === "set_bot_gender" && typeof payload["botGender"] === "string") {
        setAvatarGender(payload["botGender"] as BotGender);
      } else if (op === "set_avatar_kind" && typeof payload["avatarKind"] === "string") {
        setAvatarKind(payload["avatarKind"] as AvatarKind);
      } else if (op === "set_anime_character" && typeof payload["animeCharacterId"] === "string") {
        setAnimeCharacterId(payload["animeCharacterId"] as AnimeCharacterId);
        setAvatarKind("anime");
      } else if (op === "set_robot_style" && typeof payload["robotStyle"] === "string") {
        setAvatarStyle(payload["robotStyle"] as RobotStyle);
      } else if (op === "set_robot_color" && typeof payload["robotColor"] === "string") {
        setAvatarColor(payload["robotColor"] as RobotColor);
      } else if (op === "set_accessory" && typeof payload["avatarAccessory"] === "string") {
        setAvatarAccessory(payload["avatarAccessory"] as AvatarAccessory);
      } else if (op === "set_wake_word" && typeof payload["customWakeWord"] === "string") {
        setWakePhrase(payload["customWakeWord"]);
      } else if (op === "set_voice_tuning" && payload["voiceTuning"]) {
        setVoiceTuning(payload["voiceTuning"] as VoiceTuning);
      } else if (op === "set_sleep_mode" || op === "set_continuous_mode") {
        setAutoSleepWakeMode(op === "set_continuous_mode" ? false : Boolean(payload["sleepMode"]));
      } else if (op === "toggle_focus_music" && typeof payload["enabled"] === "boolean") {
        setFocusAutoMusic(payload["enabled"]);
      } else if (op === "set_robot_volume" && typeof payload["level"] === "number") {
        setRobotVolume(payload["level"]);
      } else if (op === "set_media_volume" && typeof payload["level"] === "number") {
        setMediaVolume(payload["level"]);
      } else if (op === "open_quick_capture") {
        setQuickCaptureOpen(true);
      } else if (action.menu === "focus") {
        const mins = typeof payload["minutes"] === "number" ? payload["minutes"] : undefined;
        const task = typeof payload["task"] === "string" ? payload["task"] : undefined;
        if (op === "start" || op === "pause" || op === "reset") {
          dispatchFocusControl({
            command: op,
            ...(typeof mins === "number" ? { minutes: mins } : {}),
            ...(task ? { task } : {}),
          });
        }
      } else if (action.menu === "capture") {
        if (op === "screenshot") await takePcScreenshot({ saveToFiles: true, fromVoice: true });
        else if (op === "stop_recording") stopCaptureRecording();
        else if (op === "record_screen") await startCaptureRecording("screen", { fromVoice: true });
        else if (op === "record_camera") await startCaptureRecording("camera", { fromVoice: true });
        else if (op === "record_mic") await startCaptureRecording("mic", { fromVoice: true });
        else if (op === "record_pc_sound") {
          await startCaptureRecording("system_audio", { fromVoice: true });
        }
      }

      if (payload["navigate"] === true) {
        void navigate({ to: `/${action.menu}` });
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace"] }),
        queryClient.invalidateQueries({ queryKey: ["planner"] }),
        queryClient.invalidateQueries({ queryKey: ["reminders"] }),
        queryClient.invalidateQueries({ queryKey: ["library"] }),
        queryClient.invalidateQueries({ queryKey: ["folders"] }),
        queryClient.invalidateQueries({ queryKey: ["memories"] }),
        queryClient.invalidateQueries({ queryKey: ["flashcards"] }),
        queryClient.invalidateQueries({ queryKey: ["profile"] }),
      ]);
    },
    [
      dispatchFocusControl,
      navigate,
      queryClient,
      setAutoSleepWakeMode,
      setAvatarGender,
      setMediaVolume,
      setPreferredLanguage,
      setRobotVolume,
      setVoiceTuning,
      setWakePhrase,
      startCaptureRecording,
      stopCaptureRecording,
      takePcScreenshot,
    ],
  );

  const requestVisionMode = useCallback((target: "camera" | "screen", action: "start" | "stop") => {
    if (action === "stop") {
      pendingVisionRef.current = null;
      stopVisualModeRef.current?.();
      return;
    }
    if (voiceRef.current?.status === "connected") {
      if (visualModeRef.current !== target) {
        void startVisualModeRef.current?.(target);
      }
      return;
    }
    pendingVisionRef.current = target;
    startVoiceRef.current?.();
  }, []);

  const executeVoiceControl = useCallback(
    (command: "start" | "stop" | "mute" | "unmute" | "sleep") => {
      if (command === "start") startVoiceRef.current?.();
      else if (command === "stop") stopVoiceRef.current?.();
      else if (command === "mute") voiceRef.current?.setMuted(true);
      else if (command === "unmute") voiceRef.current?.setMuted(false);
      else if (command === "sleep") enterWakeMode();
    },
    [enterWakeMode],
  );

  // Global Alt+B quick-capture shortcut + Online/Offline sync
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "b" || e.key === "B")) {
        e.preventDefault();
        setQuickCaptureOpen((prev) => !prev);
      }
    };
    const onOnline = async () => {
      setIsOnline(true);
      const queued = readOfflineTaskQueue();
      if (queued.length > 0) {
        try {
          for (const t of queued) {
            await addPlannerTask({ title: t.title, day: t.day });
          }
          clearOfflineTaskQueue();
          void queryClient.invalidateQueries({ queryKey: ["planner"] });
          toast.success(`Synced ${queued.length} offline captured task(s) to Planner.`);
        } catch {
          // keep queued until next reconnect
        }
      }
    };
    const onOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [queryClient]);

  useEffect(() => {
    registerTtsSynthesizer(async ({ text, gender, tuning, language }) => {
      return await synthesizeSpeechFn({
        data: {
          text,
          gender,
          tuning,
          language: language ?? preferredLanguageRef.current,
        },
      });
    });
    return () => registerTtsSynthesizer(null);
  }, [synthesizeSpeechFn]);

  useEffect(() => {
    return () => {
      clearWakeTimer();
      clearVoiceIdleTimer();
      clearAutoWakeTimer();
      captureCleanupRef.current?.();
      captureCleanupRef.current = null;
      visualStreamRef.current?.getTracks().forEach((t) => t.stop());
      persistedScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
      persistedScreenStreamRef.current = null;
      captureStreamsRef.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      if (fadeTimerRef.current) clearInterval(fadeTimerRef.current);
      if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current);
    };
  }, [clearAutoWakeTimer, clearWakeTimer, clearVoiceIdleTimer]);

  useEffect(() => {
    function onTts(event: Event) {
      const detail = (event as CustomEvent<{ speaking?: boolean; level?: number }>).detail;
      const speaking = Boolean(detail?.speaking);
      setTtsSpeaking(speaking);
      if (speaking) {
        if (typeof detail?.level === "number" && Number.isFinite(detail.level)) {
          setTtsLevel(Math.max(0, Math.min(1, detail.level)));
        } else {
          setTtsLevel(0.42);
        }
        pausedRef.current = false;
        setPaused(false);
      } else {
        setTtsLevel(0);
      }
    }
    window.addEventListener("buddyx:tts", onTts);
    return () => window.removeEventListener("buddyx:tts", onTts);
  }, []);

  const onEvent = useCallback(
    (event: LiveEvent) => {
      if (event.type === "gateway.session.created") setUsage(0);
      if (
        (event.type === "session.usage.updated" || event.type === "session.closed") &&
        typeof event.usage?.seconds === "number"
      ) {
        setUsage(voiceUsage(event.usage.seconds));
      }
      if (event.type === "app.connected") {
        voiceRef.current?.setVolume(robotVolumeRef.current);
        voiceRef.current?.setTuning(voiceTuningRef.current);
        scheduleVoiceIdleWake();
        const queuedVision = pendingVisionRef.current;
        if (queuedVision) {
          pendingVisionRef.current = null;
          setTimeout(() => {
            void startVisualModeRef.current?.(queuedVision);
          }, 250);
        }
      }
      if (event.type === "app.delegation.pending") {
        setDraft(null);
        setThinking(true);
      }
      if (event.type === "app.turn.idle") {
        setThinking(false);
        scheduleVoiceIdleWake();
      }
      if (event.type === "app.speaking" && !event["active"]) {
        scheduleVoiceIdleWake();
      }
      if (event.type === "app.action") {
        const action = event["action"] as BuddyAction | undefined;
        if (action?.kind === "reminder") {
          void queryClient.invalidateQueries({ queryKey: ["reminders"] });
          toast.success(
            `Alarm set: ${action.title} · ${new Date(action.due_at).toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            })}`,
          );
        } else if (action?.kind === "memory") {
          if (action.tag !== "UNIVERSAL") {
            void queryClient.invalidateQueries({ queryKey: ["memories"] });
            void queryClient.invalidateQueries({ queryKey: ["workspace"] });
            toast.success(`Learned & saved: ${action.content}`);
          }
        } else if (action?.kind === "profile") {
          void queryClient.invalidateQueries({ queryKey: ["profile"] });
          void queryClient.invalidateQueries({ queryKey: ["workspace"] });
          toast.success(action.message);
        } else if (action?.kind === "library") {
          void queryClient.invalidateQueries({ queryKey: ["library"] });
          void queryClient.invalidateQueries({ queryKey: ["folders"] });
          toast.success(`Saved “${action.title}” in ${action.folder}`);
        } else if (action?.kind === "planner") {
          void queryClient.invalidateQueries({ queryKey: ["planner"] });
        } else if (action?.kind === "deleted") {
          void queryClient.invalidateQueries();
          toast.success(`Deleted: ${action.target}`);
        } else if (action?.kind === "media") {
          setActiveMedia({
            query: action.query,
            media: action.media,
            url: action.url ?? "",
          });
        } else if (action?.kind === "media_control") {
          void controlActiveMedia(action.command);
        } else if (action?.kind === "like_media") {
          void likeCurrentMedia(Boolean(action.play_similar), {
            query: action.title,
            media: action.media,
          });
        } else if (action?.kind === "volume") {
          applyVolumePatch({
            ...(typeof action.level === "number" ? { level: action.level } : {}),
            ...(typeof action.delta === "number" ? { delta: action.delta } : {}),
            ...(typeof action.muted === "boolean" ? { muted: action.muted } : {}),
            ...(action.target ? { target: action.target } : {}),
          });
        } else if (action?.kind === "wake_mode") {
          clearAutoWakeTimer();
          sleepActionTimerRef.current = setTimeout(() => {
            sleepActionTimerRef.current = null;
            if (!manualVoiceStopRef.current) enterWakeMode();
          }, 950);
        } else if (action?.kind === "vision") {
          requestVisionMode(action.target, action.action);
        } else if (action?.kind === "capture") {
          void executeCaptureAction(action);
        } else if (action?.kind === "app_control") {
          void executeAppControl(action);
        } else if (action?.kind === "workspace") {
          void queryClient.invalidateQueries({ queryKey: ["workspace"] });
        } else if (action?.kind === "navigate") {
          void navigate({ to: action.path });
        } else if (action?.kind === "focus") {
          dispatchFocusControl({
            command: action.command,
            ...(typeof action.minutes === "number" ? { minutes: action.minutes } : {}),
            ...(action.task ? { task: action.task } : {}),
          });
        } else if (action?.kind === "voice_control") {
          if (action.command === "sleep") {
            clearAutoWakeTimer();
            sleepActionTimerRef.current = setTimeout(() => {
              sleepActionTimerRef.current = null;
              if (!manualVoiceStopRef.current) enterWakeMode();
            }, 850);
          } else if (action.command === "stop") {
            clearAutoWakeTimer();
            sleepActionTimerRef.current = setTimeout(() => {
              sleepActionTimerRef.current = null;
              executeVoiceControl("stop");
            }, 850);
          } else {
            executeVoiceControl(action.command);
          }
        } else if (action?.kind === "topic_sync") {
          if (action.topicId) {
            voiceTopicIdRef.current = action.topicId;
            setActiveTopicIdState(action.topicId);
            void queryClient.invalidateQueries({ queryKey: ["topics"] });
            void queryClient.invalidateQueries({ queryKey: ["messages", action.topicId] });
          }
        } else if (action?.kind === "new_conversation") {
          voiceTopicIdRef.current = null;
          setActiveTopicIdState(null);
          setCaptions([]);
          captionsRef.current = [];
          setDraft(null);
          setLiveNews(null);
          toast.info("Started a fresh conversation.");
        } else if (action?.kind === "news") {
          setLiveNews(action);
          if (action.articles.length > 0) {
            toast.info(`${action.region} news: ${action.articles[0]?.title ?? "Updated"}`);
          }
        }
      }
      if (event.type === "app.assistant.draft") {
        const plan = event["plan"];
        if (
          plan &&
          typeof plan === "object" &&
          "command" in plan &&
          typeof plan.command === "string"
        ) {
          setDraft(plan.command);
          setThinking(false);
        }
      }
      if (event.type === "session.output_transcript.delta") {
        setThinking(false);
        scheduleVoiceIdleWake();
      }
      if (event.type === "app.closed") {
        setThinking(false);
        clearVoiceIdleTimer();
        // When entering Wake mode intentionally ("go sleep" / 30s idle), activeVoice.stop()
        // emits app.closed with reason: "manual" — keep Wake mode transition alive!
        if (
          transitioningToWakeRef.current &&
          !manualVoiceStopRef.current &&
          !activeAlarmRef.current
        ) {
          if (autoWakeOnCloseTimerRef.current) {
            clearTimeout(autoWakeOnCloseTimerRef.current);
            autoWakeOnCloseTimerRef.current = null;
          }
          autoWakeOnCloseTimerRef.current = setTimeout(() => {
            autoWakeOnCloseTimerRef.current = null;
            transitioningToWakeRef.current = false;
            const currentStatus = voiceRef.current?.status;
            if (
              !manualVoiceStopRef.current &&
              !activeAlarmRef.current &&
              (currentStatus === "idle" || currentStatus === "closed")
            ) {
              wakeRef.current?.start();
            }
          }, 220);
        } else if (
          // Return to Wake mode if a call drops unexpectedly — NEVER restart after red-button stop/pause.
          autoSleepWakeModeRef.current &&
          !manualVoiceStopRef.current &&
          !pausedRef.current &&
          !activeAlarmRef.current &&
          isOnlineRef.current &&
          event.reason !== "manual"
        ) {
          clearAutoWakeTimer();
          autoWakeOnCloseTimerRef.current = setTimeout(() => {
            autoWakeOnCloseTimerRef.current = null;
            const currentStatus = voiceRef.current?.status;
            if (
              autoSleepWakeModeRef.current &&
              !manualVoiceStopRef.current &&
              !pausedRef.current &&
              !activeAlarmRef.current &&
              (currentStatus === "idle" || currentStatus === "closed")
            ) {
              wakeRef.current?.start();
            }
          }, 420);
        } else {
          clearAutoWakeTimer();
        }
      }
      if (event.type === "session.input_transcript.delta") {
        scheduleVoiceIdleWake();
        if (activeMediaRef.current) {
          scheduleWakeTransition(activeMediaRef.current.sessionId);
        }
        if (visualModeRef.current) {
          const fresh = captureFreshLiveFrame();
          if (fresh) voiceRef.current?.sendVideoFrame(fresh);
        }
      }
      if (
        event.type === "session.input_transcript.delta" ||
        event.type === "session.output_transcript.delta"
      ) {
        if (typeof event["delta"] !== "string") return;
        const role = event.type === "session.input_transcript.delta" ? "user" : "assistant";
        const text = event["delta"];
        const start = typeof event["start_ms"] === "number" ? event["start_ms"] : 0;
        const end = typeof event["end_ms"] === "number" ? event["end_ms"] : start;
        setCaptions((previous) => {
          const rows = [...previous];
          let index = -1;
          for (let i = rows.length - 1; i >= 0; i--) {
            const candidate = rows[i];
            if (
              candidate &&
              candidate.role === role &&
              start <= candidate.end + 1200 &&
              end >= candidate.start
            ) {
              index = i;
              break;
            }
          }
          const row = index >= 0 ? rows[index] : undefined;
          if (row) {
            rows[index] = {
              ...row,
              text: row.text + text,
              end: Math.max(row.end, end),
              start: Math.min(row.start, start),
            };
          } else {
            rows.push({ role, text, start, end });
          }
          return rows.slice(-30);
        });
      }
    },
    [
      applyVolumePatch,
      clearAutoWakeTimer,
      clearVoiceIdleTimer,
      controlActiveMedia,
      dispatchFocusControl,
      enterWakeMode,
      executeAppControl,
      executeCaptureAction,
      executeVoiceControl,
      likeCurrentMedia,
      navigate,
      queryClient,
      requestVisionMode,
      scheduleVoiceIdleWake,
      scheduleWakeTransition,
      setActiveMedia,
    ],
  );

  const captureFreshLiveFrame = useCallback((): string | undefined => {
    const video = liveVisualVideoRef.current;
    if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      let canvas = liveVisualCanvasRef.current;
      if (!canvas) {
        canvas = document.createElement("canvas");
        liveVisualCanvasRef.current = canvas;
      }
      const scale = Math.min(1, 960 / video.videoWidth);
      const w = Math.max(160, Math.round(video.videoWidth * scale));
      const h = Math.max(90, Math.round(video.videoHeight * scale));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(video, 0, 0, w, h);
        for (const quality of [0.8, 0.62]) {
          const dataUrl = canvas.toDataURL("image/jpeg", quality);
          const comma = dataUrl.indexOf(",");
          const raw = comma >= 0 ? dataUrl.slice(comma + 1) : "";
          if (raw && raw.length <= 225_000) {
            return raw;
          }
        }
      }
    }
    return visualImageBase64Ref.current ?? undefined;
  }, []);

  useEffect(() => {
    captionsRef.current = captions;
  }, [captions]);

  const setActiveTopicId = useCallback((nextTopicId: string | null) => {
    const normalized = nextTopicId && nextTopicId.trim().length > 0 ? nextTopicId.trim() : null;
    const changed = voiceTopicIdRef.current !== normalized;
    voiceTopicIdRef.current = normalized;
    setActiveTopicIdState(normalized);
    if (changed) {
      setCaptions([]);
      captionsRef.current = [];
    }
  }, []);

  const startNewConversation = useCallback(() => {
    voiceTopicIdRef.current = null;
    setActiveTopicIdState(null);
    setCaptions([]);
    captionsRef.current = [];
    setDraft(null);
    setLiveNews(null);
  }, []);

  const voice = useLiveVoice({
    onEvent,
    captureFreshVideoFrame: captureFreshLiveFrame,
    startData: async () => {
      const user = await waitForFirebaseAuth();
      if (!user) throw new Error("Please sign in again.");
      const token = await getCurrentFirebaseIdToken();
      if (!token) throw new Error("Please sign in again.");
      const recentTurns = captionsRef.current
        .slice(-12)
        .filter((c) => c.text.trim().length > 0)
        .map((c) => ({
          role: c.speaker === "user" ? ("user" as const) : ("assistant" as const),
          text: c.text.trim().slice(0, 400),
        }));
      return {
        token,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(voiceTopicIdRef.current ? { topicId: voiceTopicIdRef.current } : {}),
        ...(recentTurns.length > 0 ? { recentTurns } : {}),
      };
    },
    sendAudioTurn: async ({ audioBase64, tz, imageBase64 }) => {
      const res = await sendVoiceTurnFn({
        data: {
          audioBase64,
          tz,
          topicId: voiceTopicIdRef.current,
          ...(imageBase64 ? { imageBase64 } : {}),
        },
      });
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      if (res.topicId) {
        voiceTopicIdRef.current = res.topicId;
        setActiveTopicIdState(res.topicId);
        void queryClient.invalidateQueries({ queryKey: ["topics"] });
        void queryClient.invalidateQueries({ queryKey: ["messages", res.topicId] });
      }
      return {
        ok: true,
        transcript: res.transcript,
        reply: res.reply,
        actions: res.actions,
      };
    },
    speakReply: (replyText, handlers) => {
      speakWithBuddyVoice(replyText, {
        gender: avatarGenderRef.current,
        volumePercent: robotVolumeRef.current,
        tuning: voiceTuningRef.current,
        language: preferredLanguageRef.current,
        maxDurationMs: Math.min(45_000, Math.max(8_000, replyText.length * 140)),
        ...handlers,
      });
    },
    stopSpeech: stopBuddyTts,
  });
  voiceRef.current = voice;

  const startVoice = useCallback(() => {
    clearAutoWakeTimer();
    transitioningToWakeRef.current = false;
    wakeRef.current?.stop();
    manualVoiceStopRef.current = false;
    pausedRef.current = false;
    setPaused(false);
    // Preserve active conversation topic & recent captions across sleep -> wake!
    // Only startNewConversation() or explicit "start a new conversation" resets them.
    setDraft(null);
    setLiveNews(null);
    setUsage(null);
    if (!isOnline) {
      toast.info("Offline mode active — use Offline Alarm, Focus Timer, or Wake Word locally.");
      return;
    }
    voice.start();
  }, [clearAutoWakeTimer, isOnline, voice]);
  startVoiceRef.current = startVoice;

  const handleMediaEnded = useCallback(() => {
    clearWakeTimer();
    const endedQuery = activeMediaRef.current?.query;
    speakWithBuddyVoice(
      endedQuery
        ? `${endedQuery} has ended. Would you like me to play another song?`
        : "That track has ended. Would you like me to play another song?",
      {
        gender: avatarGenderRef.current,
        volumePercent: robotVolumeRef.current,
        tuning: voiceTuningRef.current,
        language: preferredLanguageRef.current,
        maxDurationMs: 6500,
      },
    );
  }, [clearWakeTimer]);

  const checkWakeAudio = useCallback(
    async (audioBase64: string, phrase: string) => {
      if (!isOnline) return false;
      try {
        const res = await detectWakeAudioFn({
          data: { audioBase64, wakePhrase: phrase },
        });
        return Boolean(res.ok && res.matched && matchesWakePhrase(res.transcript ?? "", phrase));
      } catch {
        return false;
      }
    },
    [detectWakeAudioFn, isOnline],
  );

  const setUserDisplayName = useCallback((name: string) => {
    userDisplayNameRef.current = name.trim();
  }, []);

  const activateFromWake = useCallback(() => {
    const greeting = buildWakeActivationGreeting(userDisplayNameRef.current);
    startVoice();
    if (!isOnline) return;
    setCaptions([{ role: "assistant", text: greeting, start: 0, end: 1200 }]);
    speakWithBuddyVoice(greeting, {
      gender: avatarGenderRef.current,
      volumePercent: robotVolumeRef.current,
      tuning: voiceTuningRef.current,
      language: preferredLanguageRef.current,
      maxDurationMs: 4500,
    });
  }, [isOnline, startVoice]);

  const rawWake = useWakeWord(activateFromWake, wakePhrase, {
    checkWakeAudio,
    lang: resolveSpeechRecognitionLang(preferredLanguage),
  });

  // Wrap wake.start / wake.stop so clicking any "Disable wake" button shuts Wake mode off cleanly
  // and prevents automatic restart until the user explicitly turns it back on.
  const wake = useMemo(
    () => ({
      ...rawWake,
      start: () => {
        manualVoiceStopRef.current = false;
        clearAutoWakeTimer();
        rawWake.start();
      },
      stop: () => {
        manualVoiceStopRef.current = true;
        clearWakeTimer();
        clearVoiceIdleTimer();
        clearAutoWakeTimer();
        rawWake.stop();
      },
    }),
    [clearAutoWakeTimer, clearVoiceIdleTimer, clearWakeTimer, rawWake],
  );
  wakeRef.current = wake;

  // Automatically enter Wake mode when the app starts / user is signed in (never starts full call mic).
  useEffect(() => {
    if (!authenticated) {
      wakeAutoStartedRef.current = false;
      return;
    }
    if (
      wakeAutoStartedRef.current ||
      manualVoiceStopRef.current ||
      !autoSleepWakeModeRef.current ||
      activeAlarmRef.current
    ) {
      return;
    }
    const status = voiceRef.current?.status;
    if (status && status !== "idle" && status !== "closed") return;

    if (readStoredWakeConsent()) {
      wakeAutoStartedRef.current = true;
      wakeRef.current?.start();
      return;
    }

    // Also auto-start silently if the browser/Electron already granted microphone permission.
    if (typeof navigator !== "undefined" && navigator.permissions?.query) {
      let active = true;
      void navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((perm) => {
          if (
            active &&
            perm.state === "granted" &&
            !wakeAutoStartedRef.current &&
            !manualVoiceStopRef.current &&
            autoSleepWakeModeRef.current &&
            !activeAlarmRef.current
          ) {
            wakeAutoStartedRef.current = true;
            wakeRef.current?.start();
          }
        })
        .catch(() => {
          // Permission API unavailable — wait for explicit user click.
        });
      return () => {
        active = false;
      };
    }
    return undefined;
  }, [authenticated]);

  const stopVisualMode = useCallback(() => {
    if (visualCanvasIntervalRef.current) {
      window.clearInterval(visualCanvasIntervalRef.current);
      visualCanvasIntervalRef.current = null;
    }
    visualStreamRef.current?.getTracks().forEach((t) => t.stop());
    visualStreamRef.current = null;
    visualModeRef.current = null;
    visualImageBase64Ref.current = null;
    setVisualStream(null);
    setVisualImagePreview(null);
    setVisualMode(null);
    setScreenFallbackOpen(false);
  }, []);
  stopVisualModeRef.current = stopVisualMode;

  const shareScreenImage = useCallback(
    async (file: Blob): Promise<boolean> => {
      if (voice.status !== "connected") {
        toast.info("Start continuous voice chat first to share your screen.");
        return false;
      }
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("Could not read screenshot."));
          reader.readAsDataURL(file);
        });
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("Could not decode screenshot."));
          el.src = dataUrl;
        });

        const scale = Math.min(1, 1280 / Math.max(1, img.naturalWidth || 1280));
        const w = Math.max(320, Math.round((img.naturalWidth || 1280) * scale));
        const h = Math.max(180, Math.round((img.naturalHeight || 720) * scale));

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable.");
        ctx.drawImage(img, 0, 0, w, h);

        const jpegUrl = canvas.toDataURL("image/jpeg", 0.78);
        const comma = jpegUrl.indexOf(",");
        const base64 = comma >= 0 ? jpegUrl.slice(comma + 1) : "";
        if (!base64) throw new Error("Failed to encode screenshot.");

        if (visualCanvasIntervalRef.current) {
          window.clearInterval(visualCanvasIntervalRef.current);
          visualCanvasIntervalRef.current = null;
        }
        visualStreamRef.current?.getTracks().forEach((t) => t.stop());
        visualStreamRef.current = null;

        let stream: MediaStream | null = null;
        const captureFn = (
          canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }
        ).captureStream;
        if (typeof captureFn === "function") {
          stream = captureFn.call(canvas, 2);
          // Repaint gently every 800ms so MediaStream stays active
          visualCanvasIntervalRef.current = window.setInterval(() => {
            ctx.drawImage(img, 0, 0, w, h);
          }, 800);
        }

        visualStreamRef.current = stream;
        visualModeRef.current = "screen";
        visualImageBase64Ref.current = base64;
        setVisualStream(stream);
        setVisualImagePreview(jpegUrl);
        setVisualMode("screen");
        setScreenFallbackOpen(false);
        voice.sendVideoFrame(base64);
        toast.success("Screenshot shared live — press Ctrl+V anytime to update it.");
        return true;
      } catch {
        toast.error("Could not share that image as a screen capture.");
        return false;
      }
    },
    [voice],
  );

  const startVisualMode = useCallback(
    async (mode: "camera" | "screen") => {
      if (visualModeRef.current === mode) {
        stopVisualMode();
        return;
      }
      if (voice.status !== "connected") {
        toast.info("Start continuous voice chat first to share camera or screen.");
        return;
      }
      stopVisualMode();
      try {
        let stream: MediaStream;
        if (mode === "camera") {
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Camera unavailable in this browser.");
          }
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: visualCameraFacingRef.current },
              audio: false,
            });
          } catch {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          }
        } else {
          let captured: MediaStream | null = null;
          let lastErr: unknown = null;

          if (navigator.mediaDevices?.getDisplayMedia) {
            try {
              captured = await navigator.mediaDevices.getDisplayMedia({
                video: { frameRate: { ideal: 10, max: 15 } },
                audio: false,
              });
            } catch (err) {
              lastErr = err;
              if (!isScreenCaptureCanceled(err)) {
                try {
                  captured = await navigator.mediaDevices.getDisplayMedia({
                    video: true,
                    audio: false,
                  });
                } catch (err2) {
                  lastErr = err2;
                }
              }
            }
          }

          if (
            !captured &&
            !isScreenCaptureCanceled(lastErr) &&
            navigator.mediaDevices?.getUserMedia
          ) {
            try {
              captured = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: {
                  mandatory: { chromeMediaSource: "desktop" },
                } as unknown as MediaTrackConstraints,
              });
            } catch (err3) {
              if (!lastErr) lastErr = err3;
            }
          }

          if (!captured) {
            throw lastErr ?? new Error("Screen sharing unavailable in this browser.");
          }
          stream = captured;
        }
        const [track] = stream.getVideoTracks();
        track?.addEventListener("ended", () => stopVisualMode());
        visualStreamRef.current = stream;
        visualModeRef.current = mode;
        visualImageBase64Ref.current = null;
        setVisualImagePreview(null);
        setVisualStream(stream);
        setVisualMode(mode);
        setScreenFallbackOpen(false);
        toast.success(
          mode === "camera"
            ? "Live camera active in voice conversation."
            : "Screen share streaming to voice conversation.",
        );
      } catch (err) {
        if (mode === "screen" && !isScreenCaptureCanceled(err)) {
          setScreenFallbackOpen(true);
        }
        toast.error(formatCameraOrScreenError(err, mode));
      }
    },
    [stopVisualMode, voice.status],
  );
  startVisualModeRef.current = startVisualMode;

  const flipVisualCamera = useCallback(async () => {
    const nextFacing = visualCameraFacingRef.current === "user" ? "environment" : "user";
    visualCameraFacingRef.current = nextFacing;
    setVisualCameraFacing(nextFacing);
    if (visualModeRef.current !== "camera") return;
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
        audio: false,
      });
      const prevStream = visualStreamRef.current;
      const [track] = nextStream.getVideoTracks();
      track?.addEventListener("ended", () => stopVisualMode());
      visualStreamRef.current = nextStream;
      setVisualStream(nextStream);
      prevStream?.getTracks().forEach((t) => t.stop());
    } catch {
      toast.error("Could not switch camera on this device.");
    }
  }, [stopVisualMode]);

  // Auto-stop visual stream if voice disconnects
  useEffect(() => {
    if (voice.status !== "connected" && (visualStreamRef.current || visualModeRef.current)) {
      stopVisualMode();
    }
  }, [stopVisualMode, voice.status]);

  // Keepalive live frame streamer (2s idle cadence + immediate bursts captured while user speaks)
  useEffect(() => {
    if (!visualMode || voice.status !== "connected") return;
    if (!visualStream && !visualImageBase64Ref.current) return;

    if (!visualStream && visualImageBase64Ref.current) {
      const staticTimer = window.setInterval(() => {
        if (visualImageBase64Ref.current) {
          voice.sendVideoFrame(visualImageBase64Ref.current);
        }
      }, 2000);
      return () => window.clearInterval(staticTimer);
    }

    if (!visualStream) return;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = visualStream;
    void video.play().catch(() => {});
    liveVisualVideoRef.current = video;

    const timer = window.setInterval(() => {
      const frame = captureFreshLiveFrame();
      if (frame) {
        voice.sendVideoFrame(frame);
      }
    }, 2000);

    return () => {
      window.clearInterval(timer);
      if (liveVisualVideoRef.current === video) {
        liveVisualVideoRef.current = null;
      }
      video.srcObject = null;
    };
  }, [captureFreshLiveFrame, visualMode, visualStream, voice]);

  // Allow Ctrl+V screenshot paste anytime while voice is connected in screen mode or fallback panel
  useEffect(() => {
    if (voice.status !== "connected") return;
    if (!screenFallbackOpen && visualMode !== "screen") return;
    const onPaste = (event: ClipboardEvent) => {
      const file = extractClipboardImageFile(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      void shareScreenImage(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [screenFallbackOpen, shareScreenImage, visualMode, voice.status]);

  const stopVoice = useCallback(() => {
    clearWakeTimer();
    clearVoiceIdleTimer();
    clearAutoWakeTimer();
    transitioningToWakeRef.current = false;
    manualVoiceStopRef.current = true;
    stopVisualMode();
    pausedRef.current = false;
    setPaused(false);
    wake.stop();
    voice.stop();
    stopBuddyTts();
    setTtsSpeaking(false);
  }, [clearAutoWakeTimer, clearVoiceIdleTimer, clearWakeTimer, stopVisualMode, wake, voice]);
  stopVoiceRef.current = stopVoice;

  const pauseVoice = useCallback(() => {
    clearVoiceIdleTimer();
    clearAutoWakeTimer();
    transitioningToWakeRef.current = false;
    manualVoiceStopRef.current = true;
    pausedRef.current = true;
    setPaused(true);
    wake.stop();
    if (voice.status !== "idle" && voice.status !== "closed") {
      stopVisualMode();
      voice.stop();
    }
    pauseBuddyTts();
    setTtsSpeaking(false);
  }, [clearAutoWakeTimer, clearVoiceIdleTimer, stopVisualMode, wake, voice]);

  const resumeVoice = useCallback(() => {
    clearAutoWakeTimer();
    manualVoiceStopRef.current = false;
    pausedRef.current = false;
    setPaused(false);
    if (resumeBuddyTts()) {
      setTtsSpeaking(true);
      return;
    }
    setCaptions([]);
    setDraft(null);
    setUsage(null);
    voice.start();
  }, [clearAutoWakeTimer, voice]);

  const dismissPaused = useCallback(() => {
    pausedRef.current = false;
    setPaused(false);
    stopBuddyTts();
  }, []);

  const registerReviewHandler = useCallback((handler: ((command: string) => void) | null) => {
    reviewHandlerRef.current = handler;
  }, []);

  const registerOpenVoiceHandler = useCallback((handler: (() => void) | null) => {
    openVoiceHandlerRef.current = handler;
  }, []);

  const reviewDraft = useCallback(
    (command: string) => {
      setDraft(null);
      if (reviewHandlerRef.current) {
        reviewHandlerRef.current(command);
        return;
      }
      setPendingReview(command);
      void navigate({ to: "/chat" });
    },
    [navigate],
  );

  const consumePendingReview = useCallback(() => {
    const value = pendingReview;
    if (value) setPendingReview(null);
    return value;
  }, [pendingReview]);

  const openFullVoice = useCallback(() => {
    if (openVoiceHandlerRef.current) {
      openVoiceHandlerRef.current();
      return;
    }
    void navigate({ to: "/chat" });
  }, [navigate]);

  const canStart = voice.status === "idle" || voice.status === "closed";
  const listening = wake.status === "listening";
  const isLiveActive =
    voice.status === "connecting" ||
    voice.status === "connected" ||
    voice.status === "stopping" ||
    listening ||
    wake.status === "starting" ||
    ttsSpeaking;

  const avatarState: BuddyAvatarState =
    voice.speaking || ttsSpeaking
      ? "speaking"
      : thinking
        ? "thinking"
        : voice.status === "connected" || listening
          ? "listening"
          : "ready";

  const avatarMood = resolveAvatarMood({
    focusActive,
    recentlyCompletedFocus,
    sleeping: listening,
    voiceState: avatarState,
  });

  const avatarLevel = Math.max(voice.audioLevel, ttsSpeaking ? Math.max(ttsLevel, 0.25) : 0);

  const value = useMemo<LiveVoiceContextValue>(
    () => ({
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
      authenticated,
      setAuthenticated,
      setUserDisplayName,
      isOnline,
      activeMedia,
      setActiveMedia,
      playMediaByLink,
      controlActiveMedia,
      handleMediaEnded,
      mediaVolume,
      setMediaVolume,
      fadeMediaVolume,
      robotVolume,
      setRobotVolume,
      applyVolumePatch,
      likedTracks,
      likeCurrentMedia,
      activeAlarm,
      triggerAlarm,
      snoozeAlarm,
      startAlarmTask,
      completeAlarmDone,
      dismissAlarm,
      autoSnoozeToSleep,
      focusControlRequest,
      dispatchFocusControl,
      requestVisionMode,
      executeVoiceControl,
      consent,
      setConsent,
      avatarState,
      avatarMood,
      avatarLevel,
      avatarKind,
      setAvatarKind,
      animeCharacterId,
      setAnimeCharacterId,
      avatarGender,
      setAvatarGender,
      avatarStyle,
      setAvatarStyle,
      avatarColor,
      setAvatarColor,
      avatarAccessory,
      setAvatarAccessory,
      wakePhrase,
      setWakePhrase,
      voiceTuning,
      setVoiceTuning,
      preferredLanguage,
      setPreferredLanguage,
      focusActive,
      recentlyCompletedFocus,
      focusAutoMusic,
      setFocusAutoMusic,
      startFocusCompanion,
      endFocusCompanion,
      quickCaptureOpen,
      setQuickCaptureOpen,
      autoSleepWakeMode,
      setAutoSleepWakeMode,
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
      executeCaptureAction,
      executeAppControl,
      canStart,
      isLiveActive,
      fullViewVisible,
      setFullViewVisible,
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
      activeTopicId,
      setActiveTopicId,
      startNewConversation,
      startVoice,
      stopVoice,
      pauseVoice,
      resumeVoice,
      enterWakeMode,
      dismissPaused,
      registerReviewHandler,
      reviewDraft,
      pendingReview,
      consumePendingReview,
      openFullVoice,
      registerOpenVoiceHandler,
      sendVideoFrame: voice.sendVideoFrame,
    }),
    [
      voice,
      wake,
      captions,
      draft,
      liveNews,
      usage,
      thinking,
      ttsSpeaking,
      paused,
      authenticated,
      setUserDisplayName,
      isOnline,
      activeMedia,
      setActiveMedia,
      playMediaByLink,
      controlActiveMedia,
      handleMediaEnded,
      mediaVolume,
      setMediaVolume,
      fadeMediaVolume,
      robotVolume,
      setRobotVolume,
      applyVolumePatch,
      likedTracks,
      likeCurrentMedia,
      activeAlarm,
      triggerAlarm,
      snoozeAlarm,
      startAlarmTask,
      completeAlarmDone,
      dismissAlarm,
      autoSnoozeToSleep,
      focusControlRequest,
      dispatchFocusControl,
      requestVisionMode,
      executeVoiceControl,
      consent,
      avatarState,
      avatarMood,
      avatarLevel,
      avatarKind,
      animeCharacterId,
      avatarGender,
      setAvatarGender,
      avatarStyle,
      avatarColor,
      avatarAccessory,
      wakePhrase,
      setWakePhrase,
      voiceTuning,
      setVoiceTuning,
      preferredLanguage,
      setPreferredLanguage,
      focusActive,
      recentlyCompletedFocus,
      focusAutoMusic,
      startFocusCompanion,
      endFocusCompanion,
      quickCaptureOpen,
      autoSleepWakeMode,
      setAutoSleepWakeMode,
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
      executeCaptureAction,
      executeAppControl,
      canStart,
      isLiveActive,
      fullViewVisible,
      visualMode,
      visualStream,
      visualCameraFacing,
      visualImagePreview,
      screenFallbackOpen,
      startVisualMode,
      flipVisualCamera,
      shareScreenImage,
      stopVisualMode,
      activeTopicId,
      setActiveTopicId,
      startNewConversation,
      startVoice,
      stopVoice,
      pauseVoice,
      resumeVoice,
      enterWakeMode,
      dismissPaused,
      registerReviewHandler,
      reviewDraft,
      pendingReview,
      consumePendingReview,
      openFullVoice,
      registerOpenVoiceHandler,
    ],
  );

  return <LiveVoiceContext.Provider value={value}>{children}</LiveVoiceContext.Provider>;
}

export function useBuddyVoice(): LiveVoiceContextValue {
  const ctx = useContext(LiveVoiceContext);
  if (!ctx) {
    throw new Error("useBuddyVoice must be used inside LiveVoiceProvider");
  }
  return ctx;
}
