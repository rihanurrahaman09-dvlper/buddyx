import { useEffect, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import ReactMarkdown from "react-markdown";
import {
  Bell,
  Brain,
  CalendarDays,
  Camera,
  Download,
  FileText,
  Folder,
  History,
  ImagePlus,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  Music,
  Navigation,
  Paperclip,
  Play,
  Plus,
  Search,
  Send,
  Sparkles,
  Timer,
  Trash2,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AssistantVoice } from "@/components/AssistantVoice";
import { BriefingModal } from "@/components/BriefingCard";
import { MediaPlayer } from "@/components/MediaPlayer";
import { NewsBriefingCard } from "@/components/NewsBriefingCard";
import { HomeFaceRecognitionCard } from "@/vision/components/HomeFaceRecognitionCard";
import { PersonalDataVerificationBanner } from "@/vision/components/PersonalDataVerificationBanner";
import { useVisionContext } from "@/vision/context/VisionContext";
import {
  isLockVisionCommand,
  isSensitivePersonalDataQuery,
  isVerifyConsentReply,
} from "@/vision/services/sensitiveDataPolicy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { downloadText } from "@/components/WorkspacePanels";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { useAdaptiveVoice } from "@/hooks/useAdaptiveVoice";
import { useDeviceMode } from "@/hooks/use-device";
import { getCurrentFirebaseIdToken, waitForFirebaseAuth } from "@/lib/firebase-auth";
import { getUserProfile } from "@/lib/firebase-profile";
import {
  fetchMessagesByTopic,
  fetchTopics,
  fetchWorkspaceSettings,
  removeMessage,
  removeTopic,
} from "@/lib/firestore-client";
import { sendToBuddy, transcribeSpeechAudio } from "@/lib/buddy.functions";
import type { ChatAttachment } from "@/lib/buddy.server";
import { parseGameNavigationFromText } from "@/lib/buddy-games";
import {
  cleanTopicTitle,
  formatCompactRelativeTime,
  groupTopicsByRecency,
} from "@/lib/chat-history";
import type { WorkspaceMatchResult } from "@/lib/embeddings.server";
import { smartSearchWorkspace } from "@/lib/search.functions";
import { resolveSpeechRecognitionLang, resolveTurnLanguage } from "@/lib/language";
import { speakWithBuddyVoice } from "@/lib/voice-tts";
import { buildImageAttachmentName, extractClipboardImageFile } from "@/lib/vision-capture";
import {
  computeSilenceAutoSendDelayMs,
  createBargeInMonitor,
  endsWithTrailingFiller,
} from "@/lib/voice-loop";
import {
  createSpeechSegmentDetector,
  DEFAULT_VOICE_SAMPLE_RATE,
  downsampleTo16kHz,
  encodePcm16WavBase64,
} from "@/lib/voice-turn";
import { stopBuddyTts } from "@/lib/voice-tts";
import { shouldFallbackToMicWake } from "@/lib/wake-word";
import { defaultSettings, type BuddyAction } from "@/lib/workspace";

export const Route = createFileRoute("/_authenticated/chat")({
  head: () => ({
    meta: [
      { title: "BuddyX — personal assistant workspace" },
      {
        name: "description",
        content:
          "All-in-one voice & text personal assistant for real-time answers, reminders, planner, media, and smart search.",
      },
      { property: "og:title", content: "BuddyX — personal assistant workspace" },
      {
        property: "og:description",
        content:
          "An assistant that listens, plans, searches, and remembers in one compact workspace.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AssistantChatPage,
});

type Msg = { id: string; role: string; content: string; created_at?: string };
const ACT_RE = /\n<!--actions:(.*)-->$/s;

function splitActions(content: string): { text: string; actions: BuddyAction[] } {
  const match = content.match(ACT_RE);
  if (!match) return { text: content, actions: [] };
  try {
    return {
      text: content.replace(ACT_RE, ""),
      actions: JSON.parse(match[1] ?? "[]") as BuddyAction[],
    };
  } catch {
    return { text: content, actions: [] };
  }
}

type BrowserSpeechRec = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function sampleVideoFrame(
  video: HTMLVideoElement | null,
  maxWidth = 1024,
  quality = 0.85,
): { base64: string } | null {
  if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const w = Math.max(160, Math.round(video.videoWidth * scale));
  const h = Math.max(90, Math.round(video.videoHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  return { base64: dataUrl.slice(comma + 1) };
}

function AssistantChatPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const send = useServerFn(sendToBuddy);
  const transcribeAudioFn = useServerFn(transcribeSpeechAudio);
  const runSmartSearch = useServerFn(smartSearchWorkspace);
  const voiceCtx = useBuddyVoice();
  const kokoro = useAdaptiveVoice();
  const device = useDeviceMode();
  const vision = useVisionContext();

  const topicId = voiceCtx.activeTopicId;
  const setTopicId = voiceCtx.setActiveTopicId;
  const [text, setText] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [view, setView] = useState<"hub" | "history" | "match">("hub");
  const [topicSearch, setTopicSearch] = useState("");
  const [attachment, setAttachment] = useState<ChatAttachment | null>(null);
  const [dictating, setDictating] = useState(false);
  const [transcribingMic, setTranscribingMic] = useState(false);
  const [silenceCountdownMs, setSilenceCountdownMs] = useState<number | null>(null);
  const [silenceWaitReason, setSilenceWaitReason] = useState<"filler" | "ready" | null>(null);
  const [briefingOpen, setBriefingOpen] = useState(false);

  // Camera 2-option menu (Take Picture / Upload Picture) in Chat Composer
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [quickCamOpen, setQuickCamOpen] = useState(false);
  const [quickCamStream, setQuickCamStream] = useState<MediaStream | null>(null);

  const [matchQuery, setMatchQuery] = useState("");
  const [matchResults, setMatchResults] = useState<WorkspaceMatchResult[]>([]);
  const [matchMode, setMatchMode] = useState<"semantic" | "keyword" | null>(null);
  const [matching, setMatching] = useState(false);
  const [matchFile, setMatchFile] = useState<ChatAttachment | null>(null);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const uploadPictureInputRef = useRef<HTMLInputElement>(null);
  const matchFileInputRef = useRef<HTMLInputElement>(null);
  const quickCamVideoRef = useRef<HTMLVideoElement>(null);
  const quickCamStreamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<BrowserSpeechRec | null>(null);
  const dictationMicStopRef = useRef<((flush?: boolean) => void) | null>(null);
  const lastSubmittedRef = useRef<{ text: string; file?: ChatAttachment | undefined } | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const silenceTickRef = useRef<number | null>(null);
  const dictationPrefixRef = useRef("");
  const latestSpokenRef = useRef("");
  const bargeStopRef = useRef<(() => void) | null>(null);
  const kokoroSpeakingRef = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);

  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: async () => {
      const user = await waitForFirebaseAuth();
      if (!user) return null;
      return getUserProfile(user.uid);
    },
  });

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: fetchWorkspaceSettings,
  });

  const topics = useQuery({
    queryKey: ["topics"],
    queryFn: () => fetchTopics(100),
  });

  const messages = useQuery({
    queryKey: ["messages", topicId],
    enabled: Boolean(topicId),
    queryFn: async () => {
      if (!topicId) return [];
      return (await fetchMessagesByTopic(topicId)) as Msg[];
    },
  });

  const mutation = useMutation({
    mutationFn: async (payload: { text: string; file?: ChatAttachment | undefined }) => {
      const idToken = await getCurrentFirebaseIdToken();

      const bodyData = {
        text: payload.text,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        topicId,
        attachment: payload.file,
      };

      try {
        return await send({ data: bodyData });
      } catch (serverFnErr) {
        if (!idToken) {
          throw serverFnErr;
        }
        const res = await fetch("/api/buddy-chat", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify(bodyData),
        });
        const json = (await res.json().catch(() => null)) as Awaited<
          ReturnType<typeof send>
        > | null;
        if (!json || typeof json.ok !== "boolean") {
          throw serverFnErr;
        }
        return json;
      }
    },
    onMutate: (payload) => {
      setChatError(null);
      lastSubmittedRef.current = payload;
      setPending(payload.text);
    },
    onSuccess: (r, payload) => {
      if (!r.ok) {
        const cleanError = sanitizeUserErrorMessage(
          r.error,
          "BuddyX could not finish this answer. Your saved items are still available.",
        );
        setChatError(cleanError);
        setText((prev) => (prev.trim() ? prev : payload.text));
        if (payload.file && !attachment) setAttachment(payload.file);
        toast.error(cleanError);
        return;
      }
      setChatError(null);
      const userLine = payload.file
        ? `${payload.text}\n[Attachment: ${payload.file.name}]`
        : payload.text;
      const meta = r.actions.length ? `\n<!--actions:${JSON.stringify(r.actions)}-->` : "";
      const nowIso = new Date().toISOString();
      const startedNewChat = r.actions.some((a) => a.kind === "new_conversation");
      if (startedNewChat) {
        voiceCtx.startNewConversation();
      } else {
        qc.setQueryData<Msg[]>(["messages", r.topicId], (old) => [
          ...(old ?? []),
          { id: `local-u-${Date.now()}`, role: "user", content: userLine, created_at: nowIso },
          {
            id: `local-a-${Date.now()}`,
            role: "assistant",
            content: r.reply + meta,
            created_at: nowIso,
          },
        ]);
        setTopicId(r.topicId);
      }
      const mediaAction = r.actions.find(
        (a): a is Extract<BuddyAction, { kind: "media" }> => a.kind === "media",
      );
      if (mediaAction) {
        voiceCtx.setActiveMedia({
          query: mediaAction.query,
          media: mediaAction.media,
          url: mediaAction.url ?? "",
        });
      }
      const controlAction = r.actions.find(
        (a): a is Extract<BuddyAction, { kind: "media_control" }> => a.kind === "media_control",
      );
      if (controlAction) {
        void voiceCtx.controlActiveMedia(controlAction.command);
      }
      const volumeAction = r.actions.find(
        (a): a is Extract<BuddyAction, { kind: "volume" }> => a.kind === "volume",
      );
      if (volumeAction) {
        voiceCtx.applyVolumePatch({
          ...(typeof volumeAction.level === "number" ? { level: volumeAction.level } : {}),
          ...(typeof volumeAction.delta === "number" ? { delta: volumeAction.delta } : {}),
          ...(typeof volumeAction.muted === "boolean" ? { muted: volumeAction.muted } : {}),
          ...(volumeAction.target ? { target: volumeAction.target } : {}),
        });
      }
      const likeAction = r.actions.find(
        (a): a is Extract<BuddyAction, { kind: "like_media" }> => a.kind === "like_media",
      );
      if (likeAction) {
        void voiceCtx.likeCurrentMedia(Boolean(likeAction.play_similar), {
          query: likeAction.title,
          media: likeAction.media,
        });
      }
      if (r.actions.some((a) => a.kind === "wake_mode")) {
        voiceCtx.enterWakeMode();
      }
      if (r.actions.some((a) => a.kind === "briefing")) {
        setBriefingOpen(true);
      }
      for (const action of r.actions) {
        if (action.kind === "vision") {
          voiceCtx.requestVisionMode(action.target, action.action);
        } else if (action.kind === "capture") {
          void voiceCtx.executeCaptureAction(action);
        } else if (action.kind === "app_control") {
          void voiceCtx.executeAppControl(action);
        } else if (action.kind === "navigate") {
          if (action.path === "/games") {
            const requestedGame = parseGameNavigationFromText(payload.text);
            void navigate({
              to: "/games",
              ...(requestedGame ? { search: { game: requestedGame } } : {}),
            });
          } else {
            void navigate({ to: action.path });
          }
        } else if (action.kind === "focus") {
          voiceCtx.dispatchFocusControl({
            command: action.command,
            ...(typeof action.minutes === "number" ? { minutes: action.minutes } : {}),
            ...(action.task ? { task: action.task } : {}),
          });
        } else if (action.kind === "voice_control") {
          voiceCtx.executeVoiceControl(action.command);
        }
      }
      if (r.reply && !kokoro.muted && voiceCtx.voice.status !== "connected") {
        const currentSettings = workspace.data ?? defaultSettings;
        const lang =
          voiceCtx.preferredLanguage || currentSettings.userInfo.preferredLanguage || "English";
        const effectiveLang = resolveTurnLanguage(lang, r.reply);
        if (effectiveLang !== "English") {
          speakWithBuddyVoice(r.reply, {
            gender: currentSettings.botGender,
            volumePercent: voiceCtx.robotVolume,
            tuning: currentSettings.voiceTuning,
            language: effectiveLang,
          });
        } else {
          void kokoro.speak(r.reply, {
            speed: currentSettings.voiceTuning.speed,
            volume: voiceCtx.robotVolume,
            genderFallback: currentSettings.botGender,
          });
        }
      }
      void qc.invalidateQueries({ queryKey: ["topics"] });
      void qc.invalidateQueries({ queryKey: ["messages", r.topicId] });
      void qc.invalidateQueries({ queryKey: ["reminders"] });
      void qc.invalidateQueries({ queryKey: ["memories"] });
      void qc.invalidateQueries({ queryKey: ["planner"] });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      void qc.invalidateQueries({ queryKey: ["profile"] });
      void qc.invalidateQueries({ queryKey: ["library"] });
      void qc.invalidateQueries({ queryKey: ["folders"] });
      void qc.invalidateQueries({ queryKey: ["flashcards"] });
    },
    onError: (err, payload) => {
      const msg = sanitizeUserErrorMessage(
        err,
        "Could not reach BuddyX right now. Check connection and retry.",
      );
      setChatError(msg);
      setText((prev) => (prev.trim() ? prev : payload.text));
      if (payload.file && !attachment) setAttachment(payload.file);
      toast.error(msg);
    },
    onSettled: () => {
      setPending(null);
      inputRef.current?.focus();
    },
  });

  const settings = workspace.data ?? defaultSettings;
  const name = profile.data?.nickname || profile.data?.name || "friend";
  const isCenteredVoiceHome = view === "hub" && !topicId && !pending;

  const {
    setFullViewVisible,
    registerReviewHandler,
    registerOpenVoiceHandler,
    consumePendingReview,
  } = voiceCtx;

  const stopQuickCam = () => {
    quickCamStreamRef.current?.getTracks().forEach((t) => t.stop());
    quickCamStreamRef.current = null;
    if (quickCamVideoRef.current) quickCamVideoRef.current.srcObject = null;
    setQuickCamStream(null);
    setQuickCamOpen(false);
  };

  useEffect(() => {
    setFullViewVisible(isCenteredVoiceHome);
    return () => setFullViewVisible(false);
  }, [isCenteredVoiceHome, setFullViewVisible]);

  useEffect(() => {
    const onReview = (command: string) => {
      setText(command);
      setView("hub");
      setTimeout(() => inputRef.current?.focus(), 0);
    };
    registerReviewHandler(onReview);
    registerOpenVoiceHandler(() => {
      setView("hub");
    });
    const queued = consumePendingReview();
    if (queued) onReview(queued);
    return () => {
      registerReviewHandler(null);
      registerOpenVoiceHandler(null);
    };
  }, [registerReviewHandler, registerOpenVoiceHandler, consumePendingReview]);

  useEffect(() => {
    if (view === "hub" && (messages.data?.length || pending)) {
      endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages.data, pending, view]);

  useEffect(() => {
    kokoroSpeakingRef.current = kokoro.speaking;
  }, [kokoro.speaking]);

  useEffect(() => {
    return () => {
      if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current);
      if (silenceTickRef.current) window.clearInterval(silenceTickRef.current);
      bargeStopRef.current?.();
      dictationMicStopRef.current?.(false);
      recognitionRef.current?.stop();
      quickCamStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    const video = quickCamVideoRef.current;
    if (!video || !quickCamStream) return;
    video.srcObject = quickCamStream;
    void video.play().catch(() => {});
  }, [quickCamStream]);

  async function acquireCameraStream(): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera unavailable in this browser.");
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
    } catch {
      return await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
    }
  }

  async function openQuickPhotoCamera() {
    setCameraMenuOpen(false);
    if (quickCamOpen) {
      stopQuickCam();
      return;
    }
    try {
      const stream = await acquireCameraStream();
      const [track] = stream.getVideoTracks();
      track?.addEventListener("ended", () => stopQuickCam());
      quickCamStreamRef.current = stream;
      setQuickCamStream(stream);
      setQuickCamOpen(true);
    } catch {
      // Fall back cleanly to native device camera file capture
      photoInputRef.current?.click();
    }
  }

  function snapQuickCamPhoto() {
    const frame = sampleVideoFrame(quickCamVideoRef.current, 1024, 0.85);
    if (!frame) {
      toast.error("Camera is still warming up — try again in a second.");
      return;
    }
    setAttachment({
      name: `camera-photo-${Date.now()}.jpg`,
      mimeType: "image/jpeg",
      dataBase64: frame.base64,
    });
    stopQuickCam();
    toast.success("Photo ready in chat box.");
    inputRef.current?.focus();
  }

  function ask(command: string, file?: ChatAttachment | undefined) {
    if (mutation.isPending) return;
    if (isLockVisionCommand(command)) {
      vision.lockOwnerSettings();
      toast.success("Face recognition system locked.");
      if (!kokoro.muted && voiceCtx.voice.status !== "connected") {
        void kokoro.speak("Face recognition system is now locked.", {
          speed: settings.voiceTuning.speed,
          volume: voiceCtx.robotVolume,
          genderFallback: settings.botGender,
        });
      }
      return;
    }
    if (vision.personalDataPromptOpen && isVerifyConsentReply(command)) {
      void vision.confirmPersonalDataVerification();
      return;
    }
    if (
      vision.ownerProfile &&
      !vision.personalDataUnlocked &&
      isSensitivePersonalDataQuery(command)
    ) {
      vision.requestPersonalDataVerification(command);
      setView("hub");
      toast.info("Face verification required once for this login session to access personal data.");
      if (!kokoro.muted && voiceCtx.voice.status !== "connected") {
        void kokoro.speak(
          "This asks for personal sensitive data. Please verify your face once for this session. Say okay verify or tap the button to open the camera.",
          {
            speed: settings.voiceTuning.speed,
            volume: voiceCtx.robotVolume,
            genderFallback: settings.botGender,
          },
        );
      }
      return;
    }
    setView("hub");
    mutation.mutate({ text: command, file });
  }

  // Once the owner verifies their face for this login session, automatically run the held query.
  useEffect(() => {
    if (!vision.personalDataUnlocked || !vision.pendingSensitiveQuery || mutation.isPending) {
      return;
    }
    const query = vision.clearPendingSensitiveQuery();
    if (!query) return;
    toast.success("Face verified — personal data unlocked for this session.");
    setView("hub");
    mutation.mutate({ text: query });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vision.personalDataUnlocked, vision.pendingSensitiveQuery, mutation.isPending]);

  function submit() {
    const value = text.trim();
    if ((!value && !attachment) || mutation.isPending) return;
    const currentFile = attachment ?? undefined;
    setText("");
    setAttachment(null);
    ask(value || "Look closely at this picture and help me step by step.", currentFile);
  }

  function loadRawFileAsAttachment(
    file: File,
    onLoaded: (att: ChatAttachment) => void,
    label?: string,
  ) {
    if (file.size > 4 * 1024 * 1024) {
      toast.error("Please choose a file under 4 MB.");
      return;
    }
    const isTextLike =
      file.type.startsWith("text/") ||
      /\.(txt|md|csv|json|ts|tsx|js|py|html|css)$/i.test(file.name);
    const reader = new FileReader();
    if (isTextLike) {
      reader.onload = () => {
        onLoaded({
          name: file.name || "note.txt",
          mimeType: file.type || "text/plain",
          textContent: String(reader.result ?? "").slice(0, 50_000),
        });
        toast.success(label ?? `Attached ${file.name}`);
      };
      reader.readAsText(file);
    } else {
      reader.onload = () => {
        const result = String(reader.result ?? "");
        const comma = result.indexOf(",");
        const dataBase64 = comma >= 0 ? result.slice(comma + 1) : result;
        const mimeType = file.type || "image/png";
        const safeName = buildImageAttachmentName(file.name, mimeType);
        onLoaded({
          name: safeName,
          mimeType,
          dataBase64,
        });
        toast.success(label ?? `Attached ${safeName}`);
      };
      reader.readAsDataURL(file);
    }
  }

  function readAttachmentFile(
    e: React.ChangeEvent<HTMLInputElement>,
    onLoaded: (att: ChatAttachment) => void,
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    loadRawFileAsAttachment(file, onLoaded);
  }

  function handleComposerPaste(e: React.ClipboardEvent) {
    const imageFile = extractClipboardImageFile(e.clipboardData);
    if (!imageFile) return;
    e.preventDefault();
    loadRawFileAsAttachment(
      imageFile,
      (att) => setAttachment(att),
      "Picture pasted — ready to send.",
    );
  }

  async function executeSmartMatch(e?: React.FormEvent) {
    e?.preventDefault();
    if (!matchQuery.trim() && !matchFile) return;
    setMatching(true);
    try {
      const res = await runSmartSearch({
        data: {
          query: matchQuery.trim(),
          ...(matchFile ? { attachment: matchFile } : {}),
        },
      });
      setMatchResults(res.matches);
      setMatchMode(res.mode);
    } catch {
      toast.error("Smart Match could not run right now.");
    } finally {
      setMatching(false);
    }
  }

  function clearSilenceCountdown() {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (silenceTickRef.current) {
      window.clearInterval(silenceTickRef.current);
      silenceTickRef.current = null;
    }
    setSilenceCountdownMs(null);
    setSilenceWaitReason(null);
  }

  function stopDictationSession(flushMic = false) {
    clearSilenceCountdown();
    bargeStopRef.current?.();
    bargeStopRef.current = null;
    dictationMicStopRef.current?.(flushMic);
    dictationMicStopRef.current = null;
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setDictating(false);
  }

  function startDictationBargeMonitor() {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === "undefined"
    ) {
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let rafId = 0;

    void navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        ctx = new AudioContext();
        const source = ctx.createMediaStreamSource(s);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const data = new Float32Array(analyser.fftSize);
        const monitor = createBargeInMonitor({ threshold: 0.18, holdMs: 180 });

        const tick = () => {
          if (cancelled) return;
          if (kokoroSpeakingRef.current) {
            analyser.getFloatTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const v = data[i] ?? 0;
              sum += v * v;
            }
            const level = Math.min(1, Math.sqrt(sum / Math.max(1, data.length)) * 4.5);
            const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
            if (monitor.evaluate(level, nowMs, true)) {
              kokoro.stop();
              stopBuddyTts();
              monitor.reset();
            }
          } else {
            monitor.reset();
          }
          rafId = window.requestAnimationFrame(tick);
        };
        rafId = window.requestAnimationFrame(tick);
      })
      .catch(() => {});

    bargeStopRef.current = () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
    };
  }

  async function startMicDictationFallback(prefix: string) {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === "undefined"
    ) {
      toast.error("Microphone recording is unavailable in this browser.");
      return;
    }

    stopDictationSession(false);
    setDictating(true);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch {
      setDictating(false);
      toast.error("Microphone permission denied.");
      return;
    }

    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate: DEFAULT_VOICE_SAMPLE_RATE });
    } catch {
      ctx = new AudioContext();
    }

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    const capturedAll: Float32Array[] = [];
    const detector = createSpeechSegmentDetector({
      speechThreshold: 0.036,
      silenceEndMs: 1150,
      minSpeechMs: 240,
      maxUtteranceMs: 15000,
      preRollFrames: 3,
    });

    let finished = false;
    const teardown = (flushManual: boolean) => {
      if (finished) return;
      finished = true;
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
        source.disconnect();
      } catch {
        // ignore
      }
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => {});
      dictationMicStopRef.current = null;
      setDictating(false);

      if (flushManual && capturedAll.length > 0) {
        let total = 0;
        for (const c of capturedAll) total += c.length;
        if (total >= DEFAULT_VOICE_SAMPLE_RATE * 0.25) {
          const merged = new Float32Array(total);
          let off = 0;
          for (const c of capturedAll) {
            merged.set(c, off);
            off += c.length;
          }
          void submitAudioSamplesForDictation(merged, prefix);
        }
      }
    };

    const submitAudioSamplesForDictation = async (samples: Float32Array, textPrefix: string) => {
      setTranscribingMic(true);
      try {
        const wavBase64 = encodePcm16WavBase64(samples, DEFAULT_VOICE_SAMPLE_RATE);
        const res = await transcribeAudioFn({ data: { audioBase64: wavBase64 } });
        if (!res.ok) {
          toast.error(sanitizeUserErrorMessage(res.error, "Could not transcribe speech."));
          return;
        }
        const spoken = res.transcript.trim();
        if (!spoken) {
          toast.info("Did not catch any speech.");
          return;
        }
        const combined = textPrefix ? `${textPrefix} ${spoken}` : spoken;
        setText(combined);
        inputRef.current?.focus();
      } catch {
        toast.error("Could not transcribe speech.");
      } finally {
        setTranscribingMic(false);
      }
    };

    processor.onaudioprocess = (event) => {
      if (finished) return;
      const raw = event.inputBuffer.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < raw.length; i++) {
        const v = Math.abs(raw[i] ?? 0);
        if (v > peak) peak = v;
      }
      const samples16k = downsampleTo16kHz(raw, ctx.sampleRate, DEFAULT_VOICE_SAMPLE_RATE);
      capturedAll.push(new Float32Array(samples16k));
      if (capturedAll.length > 240) capturedAll.shift();
      const step = detector.push(samples16k, peak, Date.now());
      if (step.status === "commit") {
        teardown(false);
        void submitAudioSamplesForDictation(step.audioSamples, prefix);
      }
    };

    dictationMicStopRef.current = teardown;
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);
    void ctx.resume().catch(() => {});
  }

  function toggleDictation() {
    if (dictating) {
      stopDictationSession(true);
      return;
    }
    const prefix = text.trim();
    const scope = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRec;
      webkitSpeechRecognition?: new () => BrowserSpeechRec;
    };
    const SpeechCtor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
    const isElectron =
      typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent ?? "");

    if (!SpeechCtor || isElectron) {
      void startMicDictationFallback(prefix);
      return;
    }

    const rec = new SpeechCtor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = resolveSpeechRecognitionLang(settings.userInfo.preferredLanguage);
    dictationPrefixRef.current = prefix;
    latestSpokenRef.current = "";

    rec.onresult = (event) => {
      const spoken = Array.from(
        { length: event.results.length },
        (_, i) => event.results[i]?.[0]?.transcript ?? "",
      )
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (!spoken) return;

      const combined = dictationPrefixRef.current
        ? `${dictationPrefixRef.current} ${spoken}`
        : spoken;
      latestSpokenRef.current = combined;
      setText(combined);
      inputRef.current?.focus();

      // Smarter silence countdown: delay auto-submit longer if user pauses mid-thought on filler/connector word
      clearSilenceCountdown();
      const delayMs = computeSilenceAutoSendDelayMs(combined);
      const isFiller = endsWithTrailingFiller(combined);
      const deadlineAt = Date.now() + delayMs;
      setSilenceWaitReason(isFiller ? "filler" : "ready");
      setSilenceCountdownMs(delayMs);

      silenceTickRef.current = window.setInterval(() => {
        const remaining = Math.max(0, deadlineAt - Date.now());
        setSilenceCountdownMs(remaining);
      }, 150);

      silenceTimerRef.current = window.setTimeout(() => {
        const finalText = latestSpokenRef.current.trim();
        stopDictationSession(false);
        if (finalText && !mutation.isPending) {
          setText("");
          ask(finalText);
        }
      }, delayMs);
    };
    rec.onerror = (event) => {
      if (shouldFallbackToMicWake(event?.error)) {
        stopDictationSession(false);
        void startMicDictationFallback(prefix);
        return;
      }
      stopDictationSession(false);
      toast.error("Could not hear speech. Try speaking closer to the mic.");
    };
    rec.onend = () => {
      if (!silenceTimerRef.current && !dictationMicStopRef.current) {
        setDictating(false);
        bargeStopRef.current?.();
        bargeStopRef.current = null;
      }
    };
    recognitionRef.current = rec;
    setDictating(true);
    startDictationBargeMonitor();
    try {
      rec.start();
    } catch {
      stopDictationSession(false);
      void startMicDictationFallback(prefix);
    }
  }

  async function deleteMessage(id: string) {
    try {
      await removeMessage(id);
      void qc.invalidateQueries({ queryKey: ["messages", topicId] });
    } catch {
      toast.error("Could not delete message.");
    }
  }

  async function deleteTopic(id: string) {
    try {
      await removeTopic(id);
      if (topicId === id) voiceCtx.startNewConversation();
      void qc.invalidateQueries({ queryKey: ["topics"] });
      toast.success("Conversation removed.");
    } catch {
      toast.error("Could not delete conversation.");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b bg-card/45 px-3 py-2 md:px-6">
        <div className="min-w-0">
          <h1 className="truncate font-display text-sm font-semibold sm:text-base">
            {view === "match"
              ? "Search"
              : view === "history"
                ? "History"
                : (topics.data?.find((t) => t.id === topicId)?.title ?? "Home")}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <div className="inline-flex rounded-lg border border-border/70 bg-background/60 p-0.5">
            <Button
              variant={view === "hub" ? "secondary" : "ghost"}
              size="sm"
              className="h-7 rounded-md px-2 text-xs sm:px-2.5"
              onClick={() => setView("hub")}
            >
              <MessageSquare className="size-3.5" />
              {!device.isMobile && <span>Chat</span>}
            </Button>
            <Button
              variant={view === "history" ? "secondary" : "ghost"}
              size="sm"
              className="h-7 rounded-md px-2 text-xs sm:px-2.5"
              onClick={() => setView("history")}
            >
              <History className="size-3.5" />
              {!device.isMobile && <span>History</span>}
            </Button>
            <Button
              variant={view === "match" ? "secondary" : "ghost"}
              size="sm"
              className="h-7 rounded-md px-2 text-xs sm:px-2.5"
              onClick={() => setView("match")}
            >
              <Search className="size-3.5" />
              {!device.isMobile && <span>Find</span>}
            </Button>
          </div>
          {topicId && (messages.data?.length ?? 0) > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="Export chat as Markdown"
              title="Export chat (.md)"
              onClick={() => {
                const md = (messages.data ?? [])
                  .map(
                    (m) =>
                      `### ${m.role === "user" ? "You" : "BuddyX"}\n${splitActions(m.content).text}`,
                  )
                  .join("\n\n");
                downloadText(`buddyx-chat-${topicId.slice(0, 8)}.md`, md);
              }}
            >
              <Download className="size-3.5" />
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-8 rounded-xl px-2.5 text-xs"
            onClick={() => {
              voiceCtx.startNewConversation();
              setView("hub");
            }}
            aria-label="Start new chat"
          >
            <Plus className="size-3.5" /> New
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {view === "match" ? (
          <div className="buddy-panel-enter mx-auto max-w-2xl space-y-4 px-4 py-5">
            <form
              className="space-y-2.5 rounded-2xl border bg-card/60 p-4"
              onSubmit={(e) => void executeSmartMatch(e)}
            >
              <h2 className="font-display text-base font-semibold">Search Workspace</h2>
              <div className="flex gap-2">
                <Input
                  value={matchQuery}
                  onChange={(e) => setMatchQuery(e.target.value)}
                  placeholder="Search memories, notes, files, alarms, or chats…"
                  aria-label="Smart match query"
                />
                <input
                  ref={matchFileInputRef}
                  type="file"
                  accept="image/*,audio/*,text/*,.md,.txt,.pdf"
                  className="hidden"
                  onChange={(e) => readAttachmentFile(e, setMatchFile)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  title="Attach file to match"
                  aria-label="Attach file to match"
                  onClick={() => matchFileInputRef.current?.click()}
                >
                  <Paperclip className="size-4" />
                </Button>
                <Button type="submit" disabled={matching || (!matchQuery.trim() && !matchFile)}>
                  <Search className="size-4" /> {matching ? "Searching…" : "Go"}
                </Button>
              </div>
              {matchFile && (
                <div className="inline-flex items-center gap-2 rounded-lg border bg-background px-2.5 py-1 text-xs">
                  <FileText className="size-3.5 text-primary" />
                  <span className="max-w-xs truncate">{matchFile.name}</span>
                  <button
                    type="button"
                    aria-label="Remove match attachment"
                    onClick={() => setMatchFile(null)}
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              )}
            </form>

            {matchMode && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{matchResults.length} result(s)</p>
                {matchResults.map((item) => (
                  <div
                    key={`${item.source}-${item.id}`}
                    className="flex items-start justify-between gap-3 rounded-xl border bg-card/55 p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] text-muted-foreground">
                        {item.source.toUpperCase()} · {item.score}%
                      </p>
                      <p className="text-sm font-medium">{item.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                        {item.snippet}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0 text-xs"
                      onClick={() => {
                        if (item.source === "topic") {
                          setTopicId(item.id);
                          setView("hub");
                        } else {
                          ask(`Tell me about this saved ${item.source}: ${item.snippet}`);
                        }
                      }}
                    >
                      Open
                    </Button>
                  </div>
                ))}
                {matchResults.length === 0 && (
                  <p className="text-sm text-muted-foreground">Nothing matching found yet.</p>
                )}
              </div>
            )}
          </div>
        ) : view === "history" ? (
          (() => {
            const allTopics = topics.data ?? [];
            const query = topicSearch.trim().toLowerCase();
            const filtered = query
              ? allTopics.filter((t) => t.title.toLowerCase().includes(query))
              : allTopics;
            const groups = groupTopicsByRecency(filtered);
            return (
              <div className="buddy-panel-enter mx-auto max-w-xl space-y-3 px-3 py-4 sm:px-4">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      placeholder="Search chats…"
                      aria-label="Filter conversations"
                      value={topicSearch}
                      onChange={(e) => setTopicSearch(e.target.value)}
                      className="h-9 rounded-xl pl-8 text-xs"
                    />
                  </div>
                  <Button
                    size="sm"
                    className="h-9 shrink-0 rounded-xl px-3 text-xs"
                    onClick={() => {
                      voiceCtx.startNewConversation();
                      setView("hub");
                    }}
                  >
                    <Plus className="size-3.5" /> New chat
                  </Button>
                </div>

                {allTopics.length > 0 && (
                  <p className="px-1 text-[11px] text-muted-foreground">
                    Tap any chat to pick up right where you left off — BuddyX remembers it in text
                    and voice.
                  </p>
                )}

                {groups.length > 0 ? (
                  <div className="space-y-3">
                    {groups.map((group) => (
                      <section key={group.label} className="space-y-1">
                        <h2 className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {group.label}
                        </h2>
                        <div className="divide-y divide-border/60 overflow-hidden rounded-2xl border bg-card/55">
                          {group.items.map((t) => {
                            const isActive = t.id === topicId;
                            return (
                              <div
                                key={t.id}
                                className={`group flex items-center gap-2 px-3 py-2 transition-colors ${
                                  isActive ? "bg-primary/10" : "hover:bg-muted/40"
                                }`}
                              >
                                <MessageSquare
                                  className={`size-3.5 shrink-0 ${
                                    isActive ? "text-primary" : "text-muted-foreground/70"
                                  }`}
                                />
                                <button
                                  type="button"
                                  className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                                  onClick={() => {
                                    setTopicId(t.id);
                                    setView("hub");
                                  }}
                                >
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    <span className="truncate text-[13px] font-medium text-foreground group-hover:text-primary">
                                      {cleanTopicTitle(t.title)}
                                    </span>
                                    {isActive && (
                                      <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-semibold text-primary">
                                        Active
                                      </span>
                                    )}
                                  </span>
                                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                                    {formatCompactRelativeTime(t.updated_at)}
                                  </span>
                                </button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-7 shrink-0 text-muted-foreground opacity-70 hover:text-destructive hover:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                                  aria-label={`Delete conversation ${t.title}`}
                                  onClick={() => void deleteTopic(t.id)}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed bg-card/40 px-4 py-8 text-center">
                    <History className="size-6 text-muted-foreground/70" />
                    <p className="text-sm font-medium text-foreground">
                      {query ? "No matching chats" : "No past chats yet"}
                    </p>
                    <p className="max-w-xs text-xs text-muted-foreground">
                      {query
                        ? "Try a different keyword or start a new chat."
                        : "Start talking or typing with BuddyX and your conversations will appear here neatly."}
                    </p>
                  </div>
                )}
              </div>
            );
          })()
        ) : isCenteredVoiceHome ? (
          <div className="buddy-panel-enter mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center px-4 py-6">
            <AssistantVoice name={name} showAvatar={settings.avatar} compact={device.isMobile} />
            <p className="mt-4 max-w-md text-center text-xs text-muted-foreground">
              Ask anything — live news, weather, music, video, alarms, or start Voice to share your
              camera or screen.
            </p>
            <HomeFaceRecognitionCard />
          </div>
        ) : (
          <div className="buddy-panel-enter mx-auto max-w-3xl space-y-3 px-3 py-4 sm:px-6">
            {messages.data?.map((m) => (
              <Bubble
                key={m.id}
                message={m}
                large={settings.playerSize === "large"}
                onReadAloud={(replyText) =>
                  void kokoro.speak(replyText, {
                    speed: settings.voiceTuning.speed,
                    volume: voiceCtx.robotVolume,
                    genderFallback: settings.botGender,
                  })
                }
                onDelete={() => void deleteMessage(m.id)}
              />
            ))}

            {pending && (
              <Bubble message={{ id: "pending", role: "user", content: pending }} large={false} />
            )}
            {pending && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin text-primary" /> BuddyX is thinking…
              </p>
            )}
            {chatError && !pending && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <span>{chatError}</span>
                {lastSubmittedRef.current && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      const prev = lastSubmittedRef.current;
                      if (!prev || mutation.isPending) return;
                      setText("");
                      setAttachment(null);
                      ask(prev.text, prev.file);
                    }}
                  >
                    Retry
                  </Button>
                )}
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <div
        className="shrink-0 border-t bg-card/85 px-3 py-2.5 backdrop-blur-md md:px-6 md:py-3"
        onPaste={handleComposerPaste}
      >
        <div className="mx-auto max-w-3xl">
          {settings.shortcuts.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {settings.shortcuts.map((s, i) => (
                <Button
                  key={i}
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setText(s.prompt);
                    setView("hub");
                    setTimeout(() => inputRef.current?.focus(), 0);
                  }}
                >
                  {s.label}
                </Button>
              ))}
            </div>
          )}

          {quickCamOpen && (
            <div className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border bg-background/95 p-2.5">
              <div className="h-24 w-36 shrink-0 overflow-hidden rounded-lg border bg-black">
                <video
                  ref={quickCamVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="size-full object-cover"
                />
              </div>
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <Button size="sm" onClick={snapQuickCamPhoto}>
                  <Camera className="size-3.5" /> Snap Photo
                </Button>
                <Button size="sm" variant="outline" onClick={() => photoInputRef.current?.click()}>
                  Device Camera
                </Button>
                <Button size="sm" variant="ghost" onClick={stopQuickCam}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {(dictating || transcribingMic || silenceCountdownMs !== null) && (
            <div
              role="status"
              aria-live="polite"
              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/35 bg-primary/10 px-3 py-1.5 text-xs"
            >
              <span className="flex items-center gap-2 font-medium text-foreground">
                {transcribingMic ? (
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                ) : (
                  <Mic className="size-3.5 text-primary" />
                )}
                {transcribingMic
                  ? "Transcribing speech…"
                  : silenceCountdownMs !== null
                    ? silenceWaitReason === "filler"
                      ? `Waiting for more (mid-thought)… ${(silenceCountdownMs / 1000).toFixed(1)}s`
                      : `Auto-sending in ${(silenceCountdownMs / 1000).toFixed(1)}s…`
                    : "Listening hands-free…"}
              </span>
              <div className="flex items-center gap-1.5">
                {text.trim() && (
                  <Button
                    type="button"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      const val = text.trim();
                      stopDictationSession(false);
                      setText("");
                      if (val) ask(val);
                    }}
                  >
                    Send now
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => stopDictationSession(dictating && !text.trim())}
                >
                  {dictating ? "Done" : "Cancel"}
                </Button>
              </div>
            </div>
          )}

          {attachment && (
            <div className="mb-2 inline-flex items-center gap-2 rounded-xl border border-primary/35 bg-primary/10 px-2.5 py-1.5 text-xs">
              {attachment.dataBase64 && attachment.mimeType.startsWith("image/") ? (
                <img
                  src={`data:${attachment.mimeType};base64,${attachment.dataBase64}`}
                  alt={attachment.name}
                  className="size-9 rounded-md border object-cover"
                />
              ) : (
                <FileText className="size-3.5 text-primary" />
              )}
              <span className="max-w-xs truncate font-medium">{attachment.name}</span>
              <button
                type="button"
                aria-label="Remove attached file"
                onClick={() => setAttachment(null)}
                className="rounded p-0.5 hover:bg-background/60"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}

          <PersonalDataVerificationBanner />

          <div className="flex items-end gap-1 rounded-2xl border bg-background p-1.5 shadow-sm">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => readAttachmentFile(e, setAttachment)}
              aria-label="Upload file to BuddyX"
            />
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => readAttachmentFile(e, setAttachment)}
              aria-label="Take a camera photo for BuddyX"
            />
            <input
              ref={uploadPictureInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => readAttachmentFile(e, setAttachment)}
              aria-label="Upload picture to BuddyX"
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-9 shrink-0 rounded-xl"
              title="Attach file or audio"
              aria-label="Upload file"
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip className="size-4" />
            </Button>
            <div className="relative shrink-0">
              <Button
                type="button"
                size="icon"
                variant={cameraMenuOpen || quickCamOpen ? "default" : "ghost"}
                className="size-9 rounded-xl"
                title="Take or upload a picture"
                aria-label="Camera options"
                aria-expanded={cameraMenuOpen}
                onClick={() => setCameraMenuOpen((v) => !v)}
              >
                <Camera className="size-4" />
              </Button>
              {cameraMenuOpen && (
                <div
                  role="menu"
                  aria-label="Picture options"
                  className="absolute bottom-11 left-0 z-30 w-40 space-y-1 rounded-xl border bg-card p-1.5 shadow-lg"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void openQuickPhotoCamera()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium hover:bg-accent"
                  >
                    <Camera className="size-3.5 text-primary" /> Take Picture
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCameraMenuOpen(false);
                      uploadPictureInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium hover:bg-accent"
                  >
                    <ImagePlus className="size-3.5 text-primary" /> Upload Picture
                  </button>
                </div>
              )}
            </div>
            <Button
              type="button"
              size="icon"
              variant={dictating ? "destructive" : "ghost"}
              className="size-9 shrink-0 rounded-xl"
              title={dictating ? "Stop mic dictation" : "Dictate message"}
              aria-label={dictating ? "Stop mic dictation" : "Dictate message with microphone"}
              onClick={toggleDictation}
            >
              {dictating ? <MicOff className="size-4" /> : <Mic className="size-4" />}
            </Button>
            <Textarea
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={handleComposerPaste}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="Ask BuddyX anything…"
              aria-label="Assistant command"
              rows={1}
              className="max-h-28 min-h-9 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-sm leading-5 shadow-none focus-visible:ring-0"
            />
            <Button
              size="icon"
              className="size-9 shrink-0 rounded-xl"
              aria-label="Send command"
              onClick={submit}
              disabled={mutation.isPending || (!text.trim() && !attachment)}
            >
              <Send className="size-4" />
            </Button>
          </div>
        </div>
      </div>

      <BriefingModal open={briefingOpen} onClose={() => setBriefingOpen(false)} />
    </div>
  );
}

function Bubble({
  message,
  large,
  onReadAloud,
  onDelete,
}: {
  message: Msg;
  large: boolean;
  onReadAloud?: (text: string) => void;
  onDelete?: () => void;
}) {
  if (message.role === "user") {
    return (
      <div className="group flex items-start justify-end gap-2">
        {onDelete && (
          <Button
            size="icon"
            variant="ghost"
            className="size-7 opacity-60 transition-opacity hover:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
            aria-label="Delete message"
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" />
          </Button>
        )}
        <div className="max-w-[85%] rounded-2xl bg-secondary px-3.5 py-2.5 text-sm whitespace-pre-wrap">
          {message.content}
        </div>
      </div>
    );
  }
  const { text, actions } = splitActions(message.content);
  return (
    <div className="group space-y-2.5 rounded-2xl border bg-card/55 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-primary">BuddyX</p>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Read reply aloud"
            title="Read aloud"
            onClick={() => onReadAloud?.(text)}
          >
            <Volume2 className="size-3.5" />
          </Button>
          {onDelete && (
            <Button
              size="icon"
              variant="ghost"
              className="size-7 opacity-60 hover:opacity-100"
              aria-label="Delete reply"
              onClick={onDelete}
            >
              <Trash2 className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
      <div className="prose prose-sm max-w-none break-words text-foreground [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2">
        <ReactMarkdown
          components={{
            a: ({ ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
          }}
        >
          {text}
        </ReactMarkdown>
      </div>
      {actions.map((a, i) => (
        <ActionCard key={i} action={a} large={large} />
      ))}
    </div>
  );
}

function ActionCard({ action: a, large }: { action: BuddyAction; large: boolean }) {
  const voiceCtx = useBuddyVoice();
  const base = "flex flex-wrap items-center gap-2 rounded-xl border bg-background/80 p-2.5 text-xs";
  if (a.kind === "reminder") {
    return (
      <div className={base}>
        <Bell className="size-3.5 text-primary" />
        <span>
          Alarm set: {a.title} · {new Date(a.due_at).toLocaleString()}
          {a.recurrence && a.recurrence !== "once" ? ` · ${a.recurrence}` : ""}
        </span>
      </div>
    );
  }
  if (a.kind === "memory") {
    if (a.tag === "UNIVERSAL") return null;
    return (
      <div className={base}>
        <Brain className="size-3.5 text-primary" />
        <span>
          {a.tag && a.tag !== "GENERAL" ? `${a.tag} · ` : ""}
          {a.content}
        </span>
      </div>
    );
  }
  if (a.kind === "profile") {
    return (
      <div className={base}>
        <CalendarDays className="size-3.5 text-primary" />
        <span>{a.message}</span>
      </div>
    );
  }
  if (a.kind === "media_control") {
    return (
      <div className={base}>
        <Play className="size-3.5 text-primary" />
        <span>Media: {a.command.replace(/_/g, " ")}</span>
      </div>
    );
  }
  if (a.kind === "volume") {
    const scopeLabel =
      a.target === "robot"
        ? "Robot voice volume"
        : a.target === "media"
          ? "Song/media volume"
          : "Volume";
    return (
      <div className={base}>
        <Volume2 className="size-3.5 text-primary" />
        <span>
          {scopeLabel}:{" "}
          {a.muted
            ? "Muted"
            : typeof a.level === "number"
              ? `${a.level}%`
              : `${(a.delta ?? 0) >= 0 ? "+" : ""}${a.delta ?? 0}%`}
        </span>
      </div>
    );
  }
  if (a.kind === "like_media") {
    return (
      <div className={base}>
        <Sparkles className="size-3.5 text-primary" />
        <span>
          Saved “{a.title}” to Favorites{a.play_similar ? " & queued similar track" : ""}
        </span>
      </div>
    );
  }
  if (a.kind === "wake_mode") {
    return (
      <div className={base}>
        <Mic className="size-3.5 text-primary" />
        <span>Entered sleep / wake mode (“Hey BuddyX”)</span>
      </div>
    );
  }
  if (a.kind === "deleted") {
    return (
      <div className={base}>
        <Trash2 className="size-3.5 text-destructive" />
        <span>Deleted: {a.target}</span>
      </div>
    );
  }
  if (a.kind === "workspace") return <div className={base}>{a.message}</div>;
  if (a.kind === "library") {
    return (
      <div className={base}>
        <Folder className="size-3.5 text-primary" />
        <span>
          Saved {a.title} in {a.folder}
        </span>
      </div>
    );
  }
  if (a.kind === "planner") return <div className={base}>Task added: {a.title}</div>;
  if (a.kind === "study") return <div className={base}>Flashcards saved: {a.subject}</div>;
  if (a.kind === "news") {
    return <NewsBriefingCard region={a.region} query={a.query} articles={a.articles} />;
  }
  if (a.kind === "media") {
    const isDockedHere =
      Boolean(voiceCtx.activeMedia) &&
      voiceCtx.activeMedia?.query === a.query &&
      voiceCtx.activeMedia?.media === a.media;
    return a.url ? (
      <div className="space-y-2">
        <div className={base}>
          {a.media === "music" ? (
            <Music className="size-3.5 text-primary" />
          ) : (
            <Video className="size-3.5 text-primary" />
          )}
          <span className="min-w-0 flex-1 truncate">
            {a.media === "music" ? "Audio: " : "Video: "}
            {a.query}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() =>
              voiceCtx.setActiveMedia({ query: a.query, media: a.media, url: a.url ?? "" })
            }
          >
            <Play className="size-3" /> {isDockedHere ? "Restart Dock" : "Play in Corner"}
          </Button>
        </div>
        {!isDockedHere && (
          <MediaPlayer
            url={a.url}
            title={a.query}
            kind={a.media}
            large={large}
            volume={voiceCtx.mediaVolume}
            liked={voiceCtx.likedTracks.some((t) => t.toLowerCase() === a.query.toLowerCase())}
            onLike={() =>
              void voiceCtx.likeCurrentMedia(false, {
                query: a.query,
                media: a.media,
                url: a.url ?? "",
              })
            }
            onVolumeChange={voiceCtx.setMediaVolume}
            onEnded={voiceCtx.handleMediaEnded}
          />
        )}
      </div>
    ) : (
      <Button variant="outline" size="sm" asChild>
        <a
          href={`https://www.youtube.com/results?search_query=${encodeURIComponent(a.query)}`}
          target="_blank"
          rel="noreferrer"
        >
          {a.media === "music" ? <Music className="size-3.5" /> : <Video className="size-3.5" />}
          Search for {a.query}
        </a>
      </Button>
    );
  }
  if (a.kind === "briefing") {
    return (
      <div className={base}>
        <Sparkles className="size-3.5 text-primary" />
        <span>Opened {a.period} briefing</span>
      </div>
    );
  }
  if (a.kind === "vision") {
    return (
      <div className={base}>
        {a.target === "camera" ? (
          <Camera className="size-3.5 text-primary" />
        ) : (
          <Monitor className="size-3.5 text-primary" />
        )}
        <span>
          {a.action === "start" ? "Started" : "Stopped"}{" "}
          {a.target === "camera" ? "live camera" : "screen share"}
        </span>
      </div>
    );
  }
  if (a.kind === "navigate") {
    return (
      <div className={base}>
        <Navigation className="size-3.5 text-primary" />
        <span>Opened {a.label}</span>
      </div>
    );
  }
  if (a.kind === "focus") {
    return (
      <div className={base}>
        <Timer className="size-3.5 text-primary" />
        <span>
          Focus timer: {a.command}
          {typeof a.minutes === "number" ? ` · ${a.minutes}m` : ""}
          {a.task ? ` · ${a.task}` : ""}
        </span>
      </div>
    );
  }
  if (a.kind === "voice_control") {
    return (
      <div className={base}>
        <Mic className="size-3.5 text-primary" />
        <span>Voice control: {a.command}</span>
      </div>
    );
  }
  if (a.kind === "capture") {
    const labelMap: Record<typeof a.target, string> = {
      screenshot: "PC Screenshot",
      screen_recording: "Screen Recording",
      camera_recording: "Camera Video",
      mic_recording: "Microphone Recording",
      system_audio_recording: "PC Sound Recording",
    };
    return (
      <div className={base}>
        <Camera className="size-3.5 text-primary" />
        <span>
          {a.action === "take" ? "Captured" : a.action === "start" ? "Started" : "Stopped"}{" "}
          {labelMap[a.target]}
        </span>
      </div>
    );
  }
  if (a.kind === "app_control") {
    return (
      <div className={base}>
        <Sparkles className="size-3.5 text-primary" />
        <span>
          Controlled {a.menu}: {a.operation.replace(/_/g, " ")}
        </span>
      </div>
    );
  }
  if (a.kind === "file") {
    return (
      <Button variant="outline" size="sm" onClick={() => downloadText(a.filename, a.content)}>
        <Download className="size-3.5" /> Download {a.filename}
      </Button>
    );
  }
  return null;
}
