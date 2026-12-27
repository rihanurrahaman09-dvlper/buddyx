import { useCallback, useEffect, useRef, useState } from "react";
import {
  createSpeechSegmentDetector,
  DEFAULT_VOICE_SAMPLE_RATE,
  downsampleTo16kHz,
  encodePcm16WavBase64,
} from "@/lib/voice-turn";
import { matchesWakePhrase, normalizeWakePhrase, shouldFallbackToMicWake } from "@/lib/wake-word";

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  abort(): void;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; [index: number]: { transcript: string } }>;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
};

export type WakeWordOptions = {
  checkWakeAudio?: (audioBase64: string, wakePhrase: string) => Promise<boolean>;
  lang?: string;
};

export function useWakeWord(
  onWake: () => void,
  customWakePhrase?: string,
  options?: WakeWordOptions,
) {
  const [status, setStatus] = useState<"off" | "starting" | "listening" | "unsupported" | "error">(
    "off",
  );
  const [error, setError] = useState<string | null>(null);
  const engine = useRef<Recognition | null>(null);
  const active = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callback = useRef(onWake);
  const phraseRef = useRef(customWakePhrase);
  const checkAudioRef = useRef(options?.checkWakeAudio);
  const langRef = useRef(options?.lang ?? "en-US");

  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micProcRef = useRef<ScriptProcessorNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micCheckingRef = useRef(false);
  const ttsSpeakingRef = useRef(false);
  const micSessionIdRef = useRef(0);

  useEffect(() => {
    callback.current = onWake;
  }, [onWake]);

  useEffect(() => {
    phraseRef.current = customWakePhrase;
  }, [customWakePhrase]);

  useEffect(() => {
    checkAudioRef.current = options?.checkWakeAudio;
  }, [options?.checkWakeAudio]);

  useEffect(() => {
    langRef.current = options?.lang || "en-US";
  }, [options?.lang]);

  useEffect(() => {
    const onTts = (event: Event) => {
      const detail = (event as CustomEvent<{ speaking?: boolean }>).detail;
      ttsSpeakingRef.current = Boolean(detail?.speaking);
    };
    window.addEventListener("buddyx:tts", onTts);
    return () => window.removeEventListener("buddyx:tts", onTts);
  }, []);

  const stopMicFallback = useCallback(() => {
    micSessionIdRef.current++;
    micCheckingRef.current = false;
    if (micProcRef.current) {
      micProcRef.current.onaudioprocess = null;
      try {
        micProcRef.current.disconnect();
      } catch {
        // ignore disconnect errors
      }
      micProcRef.current = null;
    }
    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch {
        // ignore disconnect errors
      }
      micSourceRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }
    if (micCtxRef.current) {
      const ctx = micCtxRef.current;
      micCtxRef.current = null;
      void ctx.close().catch(() => {});
    }
  }, []);

  const stop = useCallback(() => {
    active.current = false;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const rec = engine.current;
    engine.current = null;
    if (rec) {
      rec.onend = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onstart = null;
      try {
        rec.abort();
      } catch {
        // ignore abort errors
      }
    }
    stopMicFallback();
    setStatus("off");
  }, [stopMicFallback]);

  const startMicFallback = useCallback(async () => {
    const checkWakeAudio = checkAudioRef.current;
    if (
      !checkWakeAudio ||
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === "undefined"
    ) {
      active.current = false;
      setStatus("unsupported");
      setError(
        "Wake listening is unavailable in this browser. Use Start voice, or allow microphone access.",
      );
      return;
    }

    // Clear any SpeechRecognition instance before capturing mic
    const oldRec = engine.current;
    engine.current = null;
    if (oldRec) {
      oldRec.onend = null;
      oldRec.onresult = null;
      oldRec.onerror = null;
      oldRec.onstart = null;
      try {
        oldRec.abort();
      } catch {
        // ignore
      }
    }
    stopMicFallback();

    const sessionId = ++micSessionIdRef.current;
    active.current = true;
    setError(null);
    setStatus("starting");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (!active.current || sessionId !== micSessionIdRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      let ctx: AudioContext;
      try {
        ctx = new AudioContext({ sampleRate: DEFAULT_VOICE_SAMPLE_RATE });
      } catch {
        ctx = new AudioContext();
      }
      if (!active.current || sessionId !== micSessionIdRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close().catch(() => {});
        return;
      }

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      micStreamRef.current = stream;
      micCtxRef.current = ctx;
      micSourceRef.current = source;
      micProcRef.current = processor;

      const detector = createSpeechSegmentDetector({
        speechThreshold: 0.025,
        silenceEndMs: 480,
        minSpeechMs: 260,
        maxUtteranceMs: 3000,
        preRollFrames: 3,
      });

      let micCheckStartedAt = 0;

      processor.onaudioprocess = (event) => {
        if (!active.current || sessionId !== micSessionIdRef.current) return;
        if (ttsSpeakingRef.current) {
          detector.reset();
          return;
        }
        if (micCheckingRef.current) {
          // Guard against stalled server check locking out future wake attempts
          if (Date.now() - micCheckStartedAt < 4500) {
            detector.reset();
            return;
          }
          micCheckingRef.current = false;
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
          micCheckingRef.current = true;
          micCheckStartedAt = Date.now();
          const wavBase64 = encodePcm16WavBase64(step.audioSamples, DEFAULT_VOICE_SAMPLE_RATE);
          const phrase = normalizeWakePhrase(phraseRef.current);
          void checkWakeAudio(wavBase64, phrase)
            .then((matched) => {
              if (!active.current || sessionId !== micSessionIdRef.current) return;
              if (matched) {
                stop();
                setTimeout(() => callback.current(), 120);
              }
            })
            .catch(() => {
              // ignore transient network glitches in background wake listening
            })
            .finally(() => {
              micCheckingRef.current = false;
            });
        }
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      void ctx.resume().catch(() => {});
      setStatus("listening");
    } catch (err) {
      if (sessionId !== micSessionIdRef.current) return;
      active.current = false;
      stopMicFallback();
      const name = err instanceof Error ? err.name : "";
      setStatus("error");
      setError(
        name === "NotAllowedError" || name === "PermissionDeniedError"
          ? "Microphone access was denied. Allow mic permission, then enable Wake mode again."
          : "Could not start microphone wake listening.",
      );
    }
  }, [stop, stopMicFallback]);

  const start = useCallback(() => {
    stop();
    setError(null);

    const scope = window as unknown as {
      SpeechRecognition?: new () => Recognition;
      webkitSpeechRecognition?: new () => Recognition;
    };
    const Constructor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;

    // Electron/Desktop shells often omit cloud SpeechRecognition backend; go straight to Mic VAD if needed
    const isElectron =
      typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent ?? "");

    if (!Constructor || (isElectron && checkAudioRef.current)) {
      void startMicFallback();
      return;
    }

    active.current = true;
    setStatus("starting");

    let emptyCycles = 0;

    const launchRecognition = () => {
      if (!active.current) return;
      const rec = new Constructor();
      engine.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      const normalizedPhrase = normalizeWakePhrase(phraseRef.current);
      const isAsciiWake = !/[^\x20-\x7E]/.test(normalizedPhrase);
      rec.lang = isAsciiWake ? "en-US" : langRef.current || "en-US";
      let lastFinalChunk = "";
      let lastFinalAt = 0;
      let receivedResultThisCycle = false;

      rec.onstart = () => {
        if (active.current && engine.current === rec) {
          setStatus("listening");
        }
      };

      rec.onresult = (event) => {
        if (!active.current || engine.current !== rec) return;
        if (ttsSpeakingRef.current) return;
        receivedResultThisCycle = true;
        emptyCycles = 0;
        const now = Date.now();
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = (result?.[0]?.transcript ?? "").trim();
          if (!transcript) continue;
          const withinWindow = lastFinalChunk && now - lastFinalAt <= 2500;
          const combined = withinWindow ? `${lastFinalChunk} ${transcript}` : transcript;
          if (
            matchesWakePhrase(transcript, phraseRef.current) ||
            (withinWindow && matchesWakePhrase(combined, phraseRef.current))
          ) {
            lastFinalChunk = "";
            lastFinalAt = 0;
            stop();
            setTimeout(() => callback.current(), 90);
            return;
          }
          if (result?.isFinal) {
            lastFinalChunk = transcript;
            lastFinalAt = now;
          }
        }
      };

      rec.onerror = (event) => {
        if (!active.current || engine.current !== rec) return;
        if (event.error === "no-speech") return;
        if (event.error === "aborted") {
          emptyCycles++;
          if (emptyCycles >= 2 && checkAudioRef.current) {
            void startMicFallback();
          }
          return;
        }

        if (shouldFallbackToMicWake(event.error) && checkAudioRef.current) {
          void startMicFallback();
          return;
        }

        active.current = false;
        setStatus("error");
        setError(
          event.error === "not-allowed"
            ? "Microphone access was denied. Allow it in your browser, then enable listening again."
            : "Wake listening stopped. Enable it again or use Start voice.",
        );
      };

      rec.onend = () => {
        if (!active.current || engine.current !== rec) return;
        engine.current = null;
        if (!receivedResultThisCycle) {
          emptyCycles++;
          if (emptyCycles >= 2 && checkAudioRef.current) {
            void startMicFallback();
            return;
          }
        }
        timer.current = setTimeout(() => {
          if (active.current) {
            launchRecognition();
          }
        }, 140);
      };

      try {
        rec.start();
      } catch {
        if (checkAudioRef.current) {
          void startMicFallback();
        } else {
          active.current = false;
          setStatus("error");
          setError("Could not start wake listening.");
        }
      }
    };

    launchRecognition();
  }, [startMicFallback, stop]);

  useEffect(() => {
    const exit = () => stop();
    window.addEventListener("pagehide", exit);
    return () => {
      window.removeEventListener("pagehide", exit);
      stop();
    };
  }, [stop]);

  return { status, error, start, stop };
}
