import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_KOKORO_VOICE,
  KOKORO_MUTED_STORAGE_KEY,
  KOKORO_VOICE_STORAGE_KEY,
  KOKORO_VOICES,
  VOICE_MODE_STORAGE_KEY,
  detectAdaptiveVoiceProfile,
  isKokoroVoiceId,
  isVoiceOutputMode,
  resolveEffectiveVoiceEngine,
  splitIntoSpeechSentences,
  type AdaptiveVoiceProfile,
  type EffectiveVoiceEngine,
  type KokoroVoiceId,
  type KokoroWorkerStatus,
  type VoiceOutputMode,
} from "@/lib/kokoro-voice";
import { pickBrowserSpeechVoice } from "@/lib/voice-tts";
import type { BotGender } from "@/lib/workspace";

type WorkerEvent =
  | { status: "loading"; progress?: number }
  | { status: "ready" }
  | { status: "audio"; id?: string; audio?: ArrayBuffer; mimeType?: string }
  | { status: "error"; id?: string; message?: string };

export type SpeakAdaptiveOptions = {
  voice?: KokoroVoiceId;
  speed?: number;
  volume?: number;
  genderFallback?: BotGender;
  onStart?: () => void;
  onDone?: () => void;
};

type PreparedChunk = {
  wavBuffer: ArrayBuffer;
  decodedAudio: AudioBuffer | null;
};

type Snapshot = {
  mode: VoiceOutputMode;
  effectiveEngine: EffectiveVoiceEngine;
  profile: AdaptiveVoiceProfile;
  status: KokoroWorkerStatus;
  progress: number;
  voice: KokoroVoiceId;
  muted: boolean;
  speaking: boolean;
  error: string | null;
};

function readInitialVoice(): KokoroVoiceId {
  if (typeof window === "undefined") return DEFAULT_KOKORO_VOICE;
  try {
    const raw = window.localStorage.getItem(KOKORO_VOICE_STORAGE_KEY);
    if (raw && isKokoroVoiceId(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_KOKORO_VOICE;
}

function readInitialMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(KOKORO_MUTED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function readInitialMode(): VoiceOutputMode {
  if (typeof window === "undefined") return "auto";
  try {
    const raw = window.localStorage.getItem(VOICE_MODE_STORAGE_KEY);
    if (raw && isVoiceOutputMode(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return "auto";
}

class SharedAdaptiveVoiceEngine {
  private worker: Worker | null = null;
  private listeners = new Set<() => void>();
  private pendingRequests = new Map<
    string,
    { resolve: (buf: ArrayBuffer) => void; reject: (err: Error) => void }
  >();
  private snapshot: Snapshot;
  private playbackToken = 0;
  private sharedAudioCtx: AudioContext | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private levelTimer: number | null = null;
  private reqCounter = 0;

  constructor() {
    const mode = readInitialMode();
    const profile = detectAdaptiveVoiceProfile();
    const effectiveEngine = resolveEffectiveVoiceEngine(mode, profile);
    this.snapshot = {
      mode,
      effectiveEngine,
      profile,
      status: effectiveEngine === "neural" ? "loading" : "idle",
      progress: 0,
      voice: readInitialVoice(),
      muted: readInitialMuted(),
      speaking: false,
      error: null,
    };
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof AudioContext === "undefined") return null;
    if (!this.sharedAudioCtx || this.sharedAudioCtx.state === "closed") {
      try {
        this.sharedAudioCtx = new AudioContext();
      } catch {
        this.sharedAudioCtx = null;
      }
    }
    return this.sharedAudioCtx;
  }

  ensureWorkerIfNeeded() {
    if (typeof window === "undefined" || typeof Worker === "undefined") return;
    if (this.snapshot.effectiveEngine !== "neural") return;
    if (this.worker) return;

    try {
      const worker = new Worker(new URL("../ttsWorker.ts", import.meta.url), {
        type: "module",
      });
      worker.addEventListener("message", (event: MessageEvent<WorkerEvent>) => {
        const msg = event.data;
        if (!msg || typeof msg !== "object") return;
        if (msg.status === "loading") {
          this.update({
            status: "loading",
            progress: typeof msg.progress === "number" ? msg.progress : this.snapshot.progress,
            error: null,
          });
        } else if (msg.status === "ready") {
          this.update({ status: "ready", progress: 100, error: null });
        } else if (msg.status === "audio" && msg.id && msg.audio) {
          const pending = this.pendingRequests.get(msg.id);
          if (pending) {
            this.pendingRequests.delete(msg.id);
            pending.resolve(msg.audio);
          }
        } else if (msg.status === "error") {
          if (msg.id) {
            const pending = this.pendingRequests.get(msg.id);
            if (pending) {
              this.pendingRequests.delete(msg.id);
              pending.reject(new Error(msg.message || "Kokoro generation error"));
            }
          } else {
            this.update({
              status: "error",
              error: msg.message || "Kokoro worker unavailable",
            });
          }
        }
      });
      worker.addEventListener("error", () => {
        this.update({ status: "error", error: "Kokoro worker failed to start" });
      });
      this.worker = worker;
      this.update({ status: "loading", progress: 0, error: null });
      worker.postMessage({ type: "init" });
    } catch {
      this.update({ status: "error", error: "Web Worker unavailable" });
    }
  }

  getSnapshot(): Snapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    this.ensureWorkerIfNeeded();
    return () => {
      this.listeners.delete(listener);
    };
  }

  private update(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private stopLevelMeter() {
    if (this.levelTimer !== null && typeof window !== "undefined") {
      window.clearInterval(this.levelTimer);
      this.levelTimer = null;
    }
  }

  private emitTtsState(speaking: boolean, level = speaking ? 0.35 : 0) {
    if (this.snapshot.speaking !== speaking) {
      this.update({ speaking });
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking, level } }));
    }
  }

  setMode(nextMode: VoiceOutputMode) {
    if (!isVoiceOutputMode(nextMode)) return;
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(VOICE_MODE_STORAGE_KEY, nextMode);
      } catch {
        // ignore storage errors
      }
    }
    const profile = detectAdaptiveVoiceProfile();
    const effectiveEngine = resolveEffectiveVoiceEngine(nextMode, profile);
    const nextStatus: KokoroWorkerStatus =
      effectiveEngine === "neural"
        ? this.worker
          ? this.snapshot.status === "idle"
            ? "loading"
            : this.snapshot.status
          : "loading"
        : "idle";
    this.update({
      mode: nextMode,
      profile,
      effectiveEngine,
      status: nextStatus,
      error: null,
    });
    if (effectiveEngine === "neural") {
      this.ensureWorkerIfNeeded();
    }
  }

  setVoice(nextVoice: KokoroVoiceId) {
    if (!isKokoroVoiceId(nextVoice)) return;
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(KOKORO_VOICE_STORAGE_KEY, nextVoice);
      } catch {
        // ignore storage errors
      }
    }
    this.update({ voice: nextVoice });
  }

  setMuted(nextMuted: boolean) {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(KOKORO_MUTED_STORAGE_KEY, String(nextMuted));
      } catch {
        // ignore storage errors
      }
    }
    this.update({ muted: nextMuted });
    if (nextMuted) {
      this.stop();
    }
  }

  toggleMuted(): boolean {
    const next = !this.snapshot.muted;
    this.setMuted(next);
    return next;
  }

  stop() {
    this.playbackToken++;
    this.stopLevelMeter();
    for (const [id, pending] of this.pendingRequests.entries()) {
      pending.reject(new Error("Speech stopped"));
      this.pendingRequests.delete(id);
    }
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // ignore
      }
      this.activeSource = null;
    }
    if (this.activeHtmlAudio) {
      try {
        this.activeHtmlAudio.pause();
        this.activeHtmlAudio.src = "";
      } catch {
        // ignore
      }
      this.activeHtmlAudio = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (this.snapshot.speaking) {
      this.emitTtsState(false, 0);
    }
  }

  disposeForTest() {
    this.stop();
    if (this.sharedAudioCtx) {
      void this.sharedAudioCtx.close().catch(() => {});
      this.sharedAudioCtx = null;
    }
    this.worker?.terminate();
    this.worker = null;
  }

  private async prepareSentenceChunk(
    sentence: string,
    voice: KokoroVoiceId,
    speed: number,
  ): Promise<PreparedChunk> {
    if (!this.worker || this.snapshot.status !== "ready") {
      throw new Error("Kokoro not ready");
    }
    const id = `k-${++this.reqCounter}`;
    const wavBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      this.worker?.postMessage({ type: "generate", id, text: sentence, voice, speed });
    });

    // Pre-decode WAV into AudioBuffer immediately during lookahead so playback transitions are gapless
    let decodedAudio: AudioBuffer | null = null;
    const ctx = this.ensureAudioContext();
    if (ctx) {
      try {
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
        decodedAudio = await ctx.decodeAudioData(wavBuffer.slice(0));
      } catch {
        decodedAudio = null;
      }
    }

    return { wavBuffer, decodedAudio };
  }

  private async playPreparedChunk(
    chunk: PreparedChunk,
    volume: number,
    token: number,
  ): Promise<void> {
    if (token !== this.playbackToken) return;
    const vol = Math.max(0.02, Math.min(1, volume / 100));
    const ctx = this.ensureAudioContext();

    if (ctx) {
      try {
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
        if (token !== this.playbackToken) return;
        const decoded = chunk.decodedAudio ?? (await ctx.decodeAudioData(chunk.wavBuffer.slice(0)));
        if (token !== this.playbackToken) return;

        await new Promise<void>((resolve) => {
          const src = ctx.createBufferSource();
          src.buffer = decoded;
          const gain = ctx.createGain();
          gain.gain.value = vol;
          const analyser = typeof ctx.createAnalyser === "function" ? ctx.createAnalyser() : null;
          if (analyser) {
            analyser.fftSize = 128;
            src.connect(analyser);
            analyser.connect(gain);
          } else {
            src.connect(gain);
          }
          gain.connect(ctx.destination);
          this.activeSource = src;

          this.stopLevelMeter();
          if (analyser && typeof window !== "undefined") {
            const buf = new Float32Array(analyser.fftSize);
            this.levelTimer = window.setInterval(() => {
              if (token !== this.playbackToken) return;
              analyser.getFloatTimeDomainData(buf);
              let sum = 0;
              for (let i = 0; i < buf.length; i++) sum += buf[i]! * buf[i]!;
              const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4.5);
              this.emitTtsState(true, Math.max(0.12, rms));
            }, 60);
          }

          src.onended = () => {
            this.stopLevelMeter();
            if (this.activeSource === src) this.activeSource = null;
            try {
              src.disconnect();
              analyser?.disconnect();
              gain.disconnect();
            } catch {
              // ignore
            }
            resolve();
          };
          src.start(0);
        });
        return;
      } catch {
        // fall through to HTMLAudioElement if Web Audio failed
      }
    }

    if (typeof Audio !== "undefined") {
      const url = URL.createObjectURL(new Blob([chunk.wavBuffer], { type: "audio/wav" }));
      await new Promise<void>((resolve) => {
        const el = new Audio(url);
        el.volume = vol;
        this.activeHtmlAudio = el;
        this.stopLevelMeter();
        let phase = 0;
        if (typeof window !== "undefined") {
          this.levelTimer = window.setInterval(() => {
            if (token !== this.playbackToken) return;
            phase += 0.9;
            const cadence = 0.3 + 0.45 * Math.abs(Math.sin(phase) * Math.cos(phase * 0.43));
            this.emitTtsState(true, cadence);
          }, 70);
        }
        const done = () => {
          this.stopLevelMeter();
          if (this.activeHtmlAudio === el) this.activeHtmlAudio = null;
          URL.revokeObjectURL(url);
          resolve();
        };
        el.onended = done;
        el.onerror = done;
        void el.play().catch(done);
      });
    }
  }

  private speakSentenceFallback(
    sentence: string,
    gender: BotGender,
    speed: number,
    volume: number,
    token: number,
  ): Promise<void> {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return Promise.resolve();
    }
    if (token !== this.playbackToken) return Promise.resolve();

    return new Promise((resolve) => {
      try {
        const utterance = new SpeechSynthesisUtterance(sentence);
        const isBangla = /[\u0980-\u09ff]/.test(sentence);
        utterance.lang = isBangla ? "bn-BD" : "en-US";
        utterance.rate = Math.max(0.7, Math.min(1.5, speed));
        utterance.volume = Math.max(0.05, Math.min(1, volume / 100));
        const voices = window.speechSynthesis.getVoices?.() ?? [];
        const chosen = pickBrowserSpeechVoice(voices, gender, isBangla ? "bn" : "en");
        if (chosen) utterance.voice = chosen;
        this.stopLevelMeter();
        let phase = 0;
        let pulseBoost = 0.3;
        utterance.onboundary = () => {
          pulseBoost = 0.85;
        };
        this.levelTimer = window.setInterval(() => {
          if (token !== this.playbackToken) return;
          phase += 0.85;
          const level = Math.min(
            1,
            Math.max(0.18, pulseBoost * 0.6 + 0.35 * Math.abs(Math.sin(phase))),
          );
          pulseBoost = Math.max(0.25, pulseBoost * 0.72);
          this.emitTtsState(true, level);
        }, 70);
        const done = () => {
          this.stopLevelMeter();
          resolve();
        };
        utterance.onend = done;
        utterance.onerror = done;
        window.speechSynthesis.speak(utterance);
      } catch {
        this.stopLevelMeter();
        resolve();
      }
    });
  }

  async speak(rawText: string, options: SpeakAdaptiveOptions = {}): Promise<boolean> {
    if (typeof window === "undefined") {
      options.onDone?.();
      return false;
    }

    this.stop();
    if (this.snapshot.muted) {
      options.onDone?.();
      return false;
    }

    const sentences = splitIntoSpeechSentences(rawText);
    if (sentences.length === 0) {
      options.onDone?.();
      return false;
    }

    const token = ++this.playbackToken;
    const chosenVoice = options.voice ?? this.snapshot.voice;
    const speed = options.speed ?? 1;
    const volume = options.volume ?? 85;
    const genderFallback: BotGender =
      options.genderFallback ??
      (chosenVoice === "am_adam" || chosenVoice === "bm_george" ? "male" : "female");

    this.ensureWorkerIfNeeded();
    this.emitTtsState(true);
    options.onStart?.();

    const useKokoro =
      this.snapshot.effectiveEngine === "neural" &&
      this.snapshot.status === "ready" &&
      Boolean(this.worker);

    void (async () => {
      try {
        if (useKokoro) {
          // Request sentence 0 immediately + lookahead sentence i+1 in ttsWorker while sentence i plays
          let nextChunkPromise: Promise<PreparedChunk> | null = this.prepareSentenceChunk(
            sentences[0]!,
            chosenVoice,
            speed,
          );
          for (let i = 0; i < sentences.length; i++) {
            if (token !== this.playbackToken || this.snapshot.muted) break;
            const currentPromise =
              nextChunkPromise ?? this.prepareSentenceChunk(sentences[i]!, chosenVoice, speed);
            nextChunkPromise =
              i + 1 < sentences.length &&
              this.snapshot.effectiveEngine === "neural" &&
              this.snapshot.status === "ready"
                ? this.prepareSentenceChunk(sentences[i + 1]!, chosenVoice, speed)
                : null;

            try {
              const chunk = await currentPromise;
              if (token !== this.playbackToken || this.snapshot.muted) break;
              await this.playPreparedChunk(chunk, volume, token);
            } catch {
              if (token !== this.playbackToken || this.snapshot.muted) break;
              await this.speakSentenceFallback(sentences[i]!, genderFallback, speed, volume, token);
            }
          }
        } else {
          // Mobile/low-memory or System mode, or temporary fallback while Desktop Kokoro downloads
          for (const sentence of sentences) {
            if (token !== this.playbackToken || this.snapshot.muted) break;
            await this.speakSentenceFallback(sentence, genderFallback, speed, volume, token);
          }
        }
      } finally {
        if (token === this.playbackToken) {
          this.emitTtsState(false);
          options.onDone?.();
        }
      }
    })();

    return true;
  }
}

let sharedEngine: SharedAdaptiveVoiceEngine | null = null;

function getSharedAdaptiveVoiceEngine(): SharedAdaptiveVoiceEngine {
  if (!sharedEngine) {
    sharedEngine = new SharedAdaptiveVoiceEngine();
  }
  return sharedEngine;
}

export function resetSharedAdaptiveVoiceForTest() {
  sharedEngine?.disposeForTest();
  sharedEngine = null;
}

export function useAdaptiveVoice() {
  const engine = getSharedAdaptiveVoiceEngine();
  const [snap, setSnap] = useState<Snapshot>(() => engine.getSnapshot());

  useEffect(() => {
    setSnap(engine.getSnapshot());
    return engine.subscribe(() => setSnap(engine.getSnapshot()));
  }, [engine]);

  const speak = useCallback(
    (text: string, options?: SpeakAdaptiveOptions) => engine.speak(text, options),
    [engine],
  );
  const stop = useCallback(() => engine.stop(), [engine]);
  const setVoice = useCallback((v: KokoroVoiceId) => engine.setVoice(v), [engine]);
  const setMode = useCallback((m: VoiceOutputMode) => engine.setMode(m), [engine]);
  const setMuted = useCallback((m: boolean) => engine.setMuted(m), [engine]);
  const toggleMuted = useCallback(() => engine.toggleMuted(), [engine]);

  return {
    mode: snap.mode,
    setMode,
    effectiveEngine: snap.effectiveEngine,
    deviceTier: snap.profile.deviceTier,
    profileReason: snap.profile.reason,
    status: snap.status,
    progress: snap.progress,
    voice: snap.voice,
    voices: KOKORO_VOICES,
    setVoice,
    muted: snap.muted,
    setMuted,
    toggleMuted,
    speaking: snap.speaking,
    error: snap.error,
    speak,
    stop,
  };
}
