import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlarmClock,
  CheckCircle2,
  Clock,
  Mic,
  MicOff,
  Moon,
  Play,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { BuddyLogo } from "@/components/BuddyLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { parseAlarmVoiceCommand } from "@/lib/alarm-commands";
import {
  ALARM_MAX_PERSIST_MS,
  ALARM_REPEAT_INTERVAL_MS,
  ALARM_REPLY_WAIT_MS,
  computeCycleRemainingSeconds,
  resolveDefaultAutoSnoozeMinutes,
  shouldAutoSnoozeAndSleep,
} from "@/lib/autonomous-wake";
import { sendToBuddy, transcribeSpeechAudio } from "@/lib/buddy.functions";
import { buildAlarmSpeechText, resolveSpeechRecognitionLang } from "@/lib/language";
import {
  createSpeechSegmentDetector,
  DEFAULT_VOICE_SAMPLE_RATE,
  downsampleTo16kHz,
  encodePcm16WavBase64,
} from "@/lib/voice-turn";
import { speakWithBuddyVoice, stopBuddyTts } from "@/lib/voice-tts";
import { shouldFallbackToMicWake } from "@/lib/wake-word";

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

export function AlarmAlertOverlay() {
  const {
    activeAlarm,
    snoozeAlarm,
    autoSnoozeToSleep,
    startAlarmTask,
    completeAlarmDone,
    dismissAlarm,
    robotVolume,
    avatarGender,
    avatarKind,
    animeCharacterId,
    avatarStyle,
    avatarColor,
    voiceTuning,
    preferredLanguage,
  } = useBuddyVoice();

  const transcribeAudioFn = useServerFn(transcribeSpeechAudio);
  const sendToBuddyFn = useServerFn(sendToBuddy);

  const [customMinutes, setCustomMinutes] = useState("60");
  const [autoSleepMinutes, setAutoSleepMinutes] = useState<30 | 60>(60);
  const [musicMuted, setMusicMuted] = useState(false);
  const [listening, setListening] = useState(false);
  const [heardText, setHeardText] = useState("");
  const [replySecondsLeft, setReplySecondsLeft] = useState(30);
  const [persistRemainingSec, setPersistRemainingSec] = useState(
    Math.round(ALARM_MAX_PERSIST_MS / 1000),
  );
  const musicMutedRef = useRef(false);
  const volumeRef = useRef(robotVolume);
  const genderRef = useRef(avatarGender);
  const tuningRef = useRef(voiceTuning);
  const langRef = useRef(preferredLanguage);
  const speakingNowRef = useRef(false);
  const cycleStartedAtRef = useRef<number>(Date.now());
  const sessionStartedAtRef = useRef<number>(Date.now());
  const autoSnoozeHandledRef = useRef(false);
  const autoSleepMinutesRef = useRef<30 | 60>(60);

  musicMutedRef.current = musicMuted;
  volumeRef.current = robotVolume;
  genderRef.current = avatarGender;
  tuningRef.current = voiceTuning;
  langRef.current = preferredLanguage;
  autoSleepMinutesRef.current = autoSleepMinutes;

  useEffect(() => {
    if (!activeAlarm) return;
    const defaultMin = resolveDefaultAutoSnoozeMinutes(activeAlarm.title) === 30 ? 30 : 60;
    setAutoSleepMinutes(defaultMin);
    autoSleepMinutesRef.current = defaultMin;
    setCustomMinutes(String(defaultMin));
    setMusicMuted(false);
    setHeardText("");
    sessionStartedAtRef.current = Date.now();
    cycleStartedAtRef.current = Date.now();
    autoSnoozeHandledRef.current = false;
    setReplySecondsLeft(Math.round(ALARM_REPLY_WAIT_MS / 1000));
    setPersistRemainingSec(Math.round(ALARM_MAX_PERSIST_MS / 1000));
  }, [activeAlarm]);

  // Brief soft chime once when alarm opens — never loops electronic tones over BuddyX's natural voice
  useEffect(() => {
    if (!activeAlarm || musicMutedRef.current) return;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext();
    } catch {
      return;
    }
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const vol = Math.max(0.02, (volumeRef.current / 100) * 0.08);
    const notes = [523.25, 659.25];
    notes.forEach((freq, idx) => {
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const startAt = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, startAt);
      gain.gain.exponentialRampToValueAtTime(vol, startAt + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + 0.28);
    });
    const timer = setTimeout(() => {
      void ctx?.close().catch(() => {});
    }, 800);
    return () => {
      clearTimeout(timer);
      void ctx?.close().catch(() => {});
    };
  }, [activeAlarm]);

  // Persistent natural-voice speak + 30s wait cycle for up to 2.5 minutes, then auto-snooze & return to sleep
  useEffect(() => {
    if (!activeAlarm || typeof window === "undefined") return;

    const speakReminderCycle = () => {
      if (autoSnoozeHandledRef.current || musicMutedRef.current) return;
      const nowMs = Date.now();
      if (shouldAutoSnoozeAndSleep(sessionStartedAtRef.current, nowMs, ALARM_MAX_PERSIST_MS)) {
        autoSnoozeHandledRef.current = true;
        const mins = autoSleepMinutesRef.current;
        void autoSnoozeToSleep(mins);
        return;
      }

      const prompt = buildAlarmSpeechText(activeAlarm.title, activeAlarm.mode, langRef.current);

      speakingNowRef.current = true;
      cycleStartedAtRef.current = Date.now();
      speakWithBuddyVoice(prompt, {
        gender: genderRef.current,
        volumePercent: volumeRef.current,
        tuning: tuningRef.current,
        language: langRef.current,
        maxDurationMs: 12_500,
        onDone: () => {
          speakingNowRef.current = false;
          cycleStartedAtRef.current = Date.now();
        },
        onBlocked: () => {
          speakingNowRef.current = false;
          cycleStartedAtRef.current = Date.now();
        },
      });
    };

    const initialTimer = setTimeout(speakReminderCycle, 420);
    const loopTimer = setInterval(speakReminderCycle, ALARM_REPEAT_INTERVAL_MS);

    const countdownTick = setInterval(() => {
      const nowMs = Date.now();
      setReplySecondsLeft(computeCycleRemainingSeconds(cycleStartedAtRef.current, nowMs));
      setPersistRemainingSec(
        Math.max(
          0,
          Math.ceil((ALARM_MAX_PERSIST_MS - (nowMs - sessionStartedAtRef.current)) / 1000),
        ),
      );
      if (
        !autoSnoozeHandledRef.current &&
        shouldAutoSnoozeAndSleep(sessionStartedAtRef.current, nowMs, ALARM_MAX_PERSIST_MS)
      ) {
        autoSnoozeHandledRef.current = true;
        const mins = autoSleepMinutesRef.current;
        void autoSnoozeToSleep(mins);
      }
    }, 1000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(loopTimer);
      clearInterval(countdownTick);
      speakingNowRef.current = false;
      stopBuddyTts();
    };
  }, [activeAlarm, autoSnoozeToSleep]);

  // Auto-open mic listening loop (Web SpeechRecognition + AudioContext VAD fallback for Electron/Firefox)
  useEffect(() => {
    if (!activeAlarm || typeof window === "undefined") {
      setListening(false);
      return;
    }

    let cancelled = false;
    let rec: BrowserSpeechRec | null = null;
    let restartTimer: ReturnType<typeof setTimeout> | null = null;
    let micStop: (() => void) | null = null;

    const handleTranscript = async (rawTranscript: string) => {
      const latest = rawTranscript.trim();
      if (!latest || cancelled) return;
      // Ignore user voice capture while BuddyX TTS is mid-prompt
      if (speakingNowRef.current) return;

      setHeardText(latest);
      sessionStartedAtRef.current = Date.now();
      cycleStartedAtRef.current = Date.now();

      const parsed = parseAlarmVoiceCommand(latest);
      if (parsed) {
        if (parsed.intent === "snooze") {
          await snoozeAlarm(parsed.minutes);
        } else if (parsed.intent === "starting") {
          await startAlarmTask();
        } else if (parsed.intent === "done") {
          await completeAlarmDone();
        } else if (parsed.intent === "dismiss") {
          dismissAlarm();
        }
        return;
      }

      // Conversational fallback: pass question/instruction to BuddyX and speak answer aloud
      try {
        const res = await sendToBuddyFn({
          data: {
            text: `[Regarding active reminder: ${activeAlarm.title}] ${latest}`,
            tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
            topicId: null,
          },
        });
        if (!cancelled && res.ok && res.reply.trim()) {
          speakingNowRef.current = true;
          speakWithBuddyVoice(res.reply.trim(), {
            gender: genderRef.current,
            volumePercent: volumeRef.current,
            tuning: tuningRef.current,
            language: langRef.current,
            maxDurationMs: 12_000,
            onDone: () => {
              speakingNowRef.current = false;
              cycleStartedAtRef.current = Date.now();
            },
            onBlocked: () => {
              speakingNowRef.current = false;
            },
          });
        }
      } catch {
        // non-fatal conversational fallback error
      }
    };

    const startMicVadFallback = async () => {
      if (
        cancelled ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof AudioContext === "undefined"
      ) {
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
      } catch {
        setListening(false);
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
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

      const detector = createSpeechSegmentDetector({
        speechThreshold: 0.04,
        silenceEndMs: 950,
        minSpeechMs: 260,
        maxUtteranceMs: 8000,
        preRollFrames: 3,
      });
      let busy = false;

      processor.onaudioprocess = (event) => {
        if (cancelled || busy || speakingNowRef.current) {
          detector.reset();
          return;
        }
        const raw = event.inputBuffer.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < raw.length; i++) {
          const v = Math.abs(raw[i] ?? 0);
          if (v > peak) peak = v;
        }
        const samples16k = downsampleTo16kHz(raw, ctx.sampleRate, DEFAULT_VOICE_SAMPLE_RATE);
        const step = detector.push(samples16k, peak, Date.now());
        if (step.status === "commit") {
          busy = true;
          const wavBase64 = encodePcm16WavBase64(step.audioSamples, DEFAULT_VOICE_SAMPLE_RATE);
          void transcribeAudioFn({ data: { audioBase64: wavBase64 } })
            .then((res) => {
              if (res.ok && res.transcript.trim()) {
                return handleTranscript(res.transcript);
              }
            })
            .catch(() => {})
            .finally(() => {
              busy = false;
            });
        }
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      void ctx.resume().catch(() => {});
      setListening(true);

      micStop = () => {
        processor.onaudioprocess = null;
        try {
          processor.disconnect();
          source.disconnect();
        } catch {
          // ignore
        }
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close().catch(() => {});
      };
    };

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRec;
      webkitSpeechRecognition?: new () => BrowserSpeechRec;
    };
    const Rec = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    const isElectron =
      typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent ?? "");

    if (!Rec || isElectron) {
      void startMicVadFallback();
      return () => {
        cancelled = true;
        micStop?.();
        setListening(false);
      };
    }

    const startSpeechRec = () => {
      if (cancelled) return;
      try {
        rec = new Rec();
        rec.continuous = true;
        rec.interimResults = false;
        rec.lang = resolveSpeechRecognitionLang(langRef.current);
        rec.onresult = (event) => {
          const latest = event.results[event.results.length - 1]?.[0]?.transcript?.trim() ?? "";
          if (latest) void handleTranscript(latest);
        };
        rec.onerror = (event) => {
          setListening(false);
          if (shouldFallbackToMicWake(event?.error)) {
            try {
              rec?.stop();
            } catch {
              // ignore
            }
            rec = null;
            void startMicVadFallback();
          }
        };
        rec.onend = () => {
          setListening(false);
          if (!cancelled && rec) {
            restartTimer = setTimeout(startSpeechRec, 650);
          }
        };
        rec.start();
        setListening(true);
      } catch {
        setListening(false);
        void startMicVadFallback();
      }
    };

    startSpeechRec();
    return () => {
      cancelled = true;
      if (restartTimer) clearTimeout(restartTimer);
      try {
        rec?.stop();
      } catch {
        // ignore
      }
      rec = null;
      micStop?.();
      setListening(false);
    };
  }, [
    activeAlarm,
    completeAlarmDone,
    dismissAlarm,
    sendToBuddyFn,
    snoozeAlarm,
    startAlarmTask,
    transcribeAudioFn,
  ]);

  if (!activeAlarm) return null;

  const isFollowUp = activeAlarm.mode === "followup";

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="buddyx-alarm-heading"
      className="fixed inset-0 z-[9999] grid place-items-center bg-background/80 p-4 backdrop-blur-md"
    >
      <div className="buddy-panel-enter w-full max-w-md space-y-4 rounded-3xl border border-primary/40 bg-card p-6 text-card-foreground shadow-glow">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <BuddyLogo
              state="speaking"
              robotStyle={avatarStyle}
              robotColor={avatarColor}
              avatarKind={avatarKind}
              animeCharacterId={animeCharacterId}
              size={48}
            />
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
                <AlarmClock className="size-3.5 animate-bounce" />
                {isFollowUp ? "1-Hour Check-In" : "BuddyX Auto-Wake Alarm"}
              </p>
              <h2 id="buddyx-alarm-heading" className="font-display text-xl font-semibold">
                {activeAlarm.title}
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="icon"
              variant="ghost"
              aria-label={musicMuted ? "Unmute alarm chime" : "Mute alarm chime"}
              onClick={() => setMusicMuted((m) => !m)}
            >
              {musicMuted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Dismiss alarm popup"
              onClick={dismissAlarm}
            >
              <X className="size-4" />
            </Button>
          </div>
        </div>

        <p className="text-sm text-muted-foreground">
          {isFollowUp
            ? `It has been an hour since you started “${activeAlarm.title}”. Have you finished it?`
            : `BuddyX woke up for “${activeAlarm.title}” and opened the mic automatically (${persistRemainingSec}s before auto-sleep & ${autoSleepMinutes === 30 ? "0.5h" : "1h"} re-remind).`}
        </p>

        <div className="flex items-center justify-between gap-2 rounded-xl border bg-background/70 px-3 py-2 text-xs text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2">
            {listening ? (
              <Mic className="size-4 shrink-0 animate-pulse text-primary" />
            ) : (
              <MicOff className="size-4 shrink-0" />
            )}
            <span className="truncate">
              {heardText
                ? `Heard: “${heardText}”`
                : listening
                  ? "Mic open — say 'Done', 'Took it', 'Wait 0.5 hour', or 'Wait 1 hour'"
                  : "Speak or tap an option below"}
            </span>
          </div>
          <span className="shrink-0 tabular-nums font-medium text-primary">
            {replySecondsLeft}s
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border bg-background/40 px-3 py-1.5 text-xs">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Moon className="size-3.5 text-primary" /> If no reply, sleep &amp; retry in:
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={autoSleepMinutes === 30 ? "default" : "ghost"}
              className="h-6 px-2 text-[11px]"
              onClick={() => setAutoSleepMinutes(30)}
            >
              0.5 hr (30m)
            </Button>
            <Button
              type="button"
              size="sm"
              variant={autoSleepMinutes === 60 ? "default" : "ghost"}
              className="h-6 px-2 text-[11px]"
              onClick={() => setAutoSleepMinutes(60)}
            >
              1 hr (60m)
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            className="h-10 gap-1.5"
            variant="default"
            onClick={() => void completeAlarmDone()}
          >
            <CheckCircle2 className="size-4" /> I have done it
          </Button>
          {!isFollowUp && (
            <Button
              className="h-10 gap-1.5"
              variant="secondary"
              onClick={() => void startAlarmTask()}
            >
              <Play className="size-4" /> I am starting
            </Button>
          )}
          <Button className="h-10 gap-1.5" variant="outline" onClick={() => void snoozeAlarm(30)}>
            <Clock className="size-4" /> Wait 0.5 hr (30m)
          </Button>
          <Button className="h-10 gap-1.5" variant="outline" onClick={() => void snoozeAlarm(60)}>
            <Clock className="size-4" /> Wait 1 hour
          </Button>
        </div>

        <form
          className="flex items-center gap-2 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            const mins = Number(customMinutes);
            if (Number.isFinite(mins) && mins >= 1) {
              void snoozeAlarm(mins);
            }
          }}
        >
          <Input
            type="number"
            min={1}
            max={1440}
            aria-label="Custom snooze minutes"
            value={customMinutes}
            onChange={(e) => setCustomMinutes(e.target.value)}
            className="w-24"
          />
          <span className="text-xs text-muted-foreground">minutes</span>
          <Button type="submit" size="sm" variant="outline" className="ml-auto">
            Wait custom time
          </Button>
        </form>
      </div>
    </div>
  );
}
