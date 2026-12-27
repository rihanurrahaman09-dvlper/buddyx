import { sanitizeTextForSpeech } from "./kokoro-voice";
import type { BotGender, VoiceTuning } from "./workspace";

export const BOT_GENDER_STORAGE_KEY = "buddyx:bot-gender";
export const VOICE_TUNING_STORAGE_KEY = "buddyx:voice-tuning";
export const ROBOT_VOLUME_STORAGE_KEY = "buddyx:robot-volume";
export const MEDIA_VOLUME_STORAGE_KEY = "buddyx:media-volume";

export type GeminiVoicePreset = "Puck" | "Aoede" | "Zephyr";

export type SpeechVoiceSpec = {
  liveVoiceName: GeminiVoicePreset;
  pitch: number;
  rate: number;
  preferredKeywords: string[];
  avoidKeywords: string[];
};

const MALE_KEYWORDS = [
  "daniel",
  "david",
  "mark",
  "alex",
  "aaron",
  "george",
  "richard",
  "rishi",
  "guy",
  "ryan",
  "andrew",
  "eric",
  "christopher",
  "roger",
  "brian",
  "steffan",
  "male",
  "man",
  "boy",
];

const FEMALE_KEYWORDS = [
  "samantha",
  "victoria",
  "karen",
  "moira",
  "tessa",
  "zira",
  "aria",
  "jenny",
  "emma",
  "olivia",
  "sonia",
  "libby",
  "natasha",
  "ava",
  "female",
  "woman",
  "girl",
  "fiona",
  "veena",
];

export function clampVoiceTuning(tuning?: Partial<VoiceTuning> | null): VoiceTuning {
  const speed =
    typeof tuning?.speed === "number" && Number.isFinite(tuning.speed)
      ? Math.max(0.75, Math.min(1.35, Number(tuning.speed.toFixed(2))))
      : 1;
  const pitchOffset =
    typeof tuning?.pitchOffset === "number" && Number.isFinite(tuning.pitchOffset)
      ? Math.max(-0.25, Math.min(0.25, Number(tuning.pitchOffset.toFixed(2))))
      : 0;
  const warmth =
    typeof tuning?.warmth === "number" && Number.isFinite(tuning.warmth)
      ? Math.max(0, Math.min(100, Math.round(tuning.warmth)))
      : 50;
  return { speed, pitchOffset, warmth };
}

export function getSpeechConfigForGender(
  gender: BotGender,
  tuning?: Partial<VoiceTuning> | null,
): SpeechVoiceSpec {
  const clean = clampVoiceTuning(tuning);
  const warmthPitchShift = ((50 - clean.warmth) / 50) * -0.04;

  if (gender === "male") {
    return {
      liveVoiceName: "Puck",
      pitch: Math.max(
        0.55,
        Math.min(1.6, Number((0.88 + clean.pitchOffset + warmthPitchShift).toFixed(2))),
      ),
      rate: Math.max(0.7, Math.min(1.5, Number((1.0 * clean.speed).toFixed(2)))),
      preferredKeywords: MALE_KEYWORDS,
      avoidKeywords: FEMALE_KEYWORDS,
    };
  }
  if (gender === "female") {
    return {
      liveVoiceName: "Aoede",
      pitch: Math.max(
        0.65,
        Math.min(1.65, Number((1.16 + clean.pitchOffset + warmthPitchShift).toFixed(2))),
      ),
      rate: Math.max(0.7, Math.min(1.5, Number((1.02 * clean.speed).toFixed(2)))),
      preferredKeywords: FEMALE_KEYWORDS,
      avoidKeywords: MALE_KEYWORDS,
    };
  }
  return {
    liveVoiceName: "Zephyr",
    pitch: Math.max(
      0.6,
      Math.min(1.6, Number((1.0 + clean.pitchOffset + warmthPitchShift).toFixed(2))),
    ),
    rate: Math.max(0.7, Math.min(1.5, Number((1.01 * clean.speed).toFixed(2)))),
    preferredKeywords: [],
    avoidKeywords: [],
  };
}

export function liveVoiceNameForGender(gender: BotGender): GeminiVoicePreset {
  return getSpeechConfigForGender(gender).liveVoiceName;
}

export function buildTtsStyleInstruction(
  gender: BotGender,
  tuning?: Partial<VoiceTuning> | null,
  language?: string | null,
): string {
  const clean = clampVoiceTuning(tuning);
  const warmthTone =
    clean.warmth >= 70
      ? "very warm, gentle, caring, affectionate, soothing"
      : clean.warmth <= 30
        ? "crisp, bright, energetic, articulate"
        : "warm, natural, emotionally expressive, friendly";
  const speedCue =
    clean.speed >= 1.15
      ? "upbeat conversational pace"
      : clean.speed <= 0.88
        ? "calm, relaxed pacing"
        : "natural human conversational pacing";
  const personaTone =
    gender === "female"
      ? "cheerful expressive young woman companion"
      : gender === "male"
        ? "friendly expressive supportive companion"
        : "balanced empathetic companion";
  const cleanLang = language?.trim();
  const langNote =
    cleanLang && cleanLang.toLowerCase() !== "auto"
      ? ` Speak naturally in ${cleanLang} accent/prosody where matching the text.`
      : "";
  return `Speak as a ${personaTone} with a ${warmthTone} emotional tone and ${speedCue}. Sound completely human, warm, never robotic.${langNote}`;
}

export function resolveLiveAudioFilterConfig(tuning?: Partial<VoiceTuning> | null): {
  playbackRate: number;
  lowShelfDb: number;
  lowpassHz: number;
} {
  const clean = clampVoiceTuning(tuning);
  const playbackRate = Math.max(
    0.72,
    Math.min(1.4, Number((clean.speed * (1 + clean.pitchOffset * 0.28)).toFixed(3))),
  );
  // Warmth 0..100 maps -4 dB .. +6 dB gentle low-shelf around 260Hz & smoothly softens harsh treble
  const lowShelfDb = Number((((clean.warmth - 40) / 60) * 5.5).toFixed(2));
  const lowpassHz = Math.round(14500 - (clean.warmth / 100) * 7200);
  return { playbackRate, lowShelfDb, lowpassHz };
}

export type MinimalSpeechVoice = {
  name: string;
  lang: string;
  default?: boolean;
};

export function pickBrowserSpeechVoice<T extends MinimalSpeechVoice>(
  voices: readonly T[],
  gender: BotGender,
  langPrefix = "en",
): T | undefined {
  if (!voices.length) return undefined;
  const spec = getSpeechConfigForGender(gender);
  const langLower = langPrefix.toLowerCase();
  const langPool = voices.filter((v) => v.lang.toLowerCase().startsWith(langLower));
  const pool = langPool.length > 0 ? langPool : [...voices];

  if (spec.preferredKeywords.length > 0) {
    const scored = pool
      .map((voice) => {
        const lower = voice.name.toLowerCase();
        const preferIdx = spec.preferredKeywords.findIndex((kw) => lower.includes(kw));
        const hasAvoid = spec.avoidKeywords.some((kw) => lower.includes(kw));
        const score = (preferIdx >= 0 ? 100 - preferIdx : 0) - (hasAvoid ? 200 : 0);
        return { voice, score };
      })
      .sort((a, b) => b.score - a.score);
    if (scored[0] && scored[0].score > 0) {
      return scored[0].voice;
    }
    const nonAvoid = scored.find((entry) => entry.score >= 0);
    if (nonAvoid) return nonAvoid.voice;
  }

  return pool.find((v) => v.default) ?? pool[0];
}

export function readStoredBotGender(): BotGender {
  if (typeof window === "undefined") return "neutral";
  try {
    const raw = window.localStorage.getItem(BOT_GENDER_STORAGE_KEY);
    if (raw === "male" || raw === "female" || raw === "neutral") return raw;
  } catch {
    // ignore storage errors
  }
  return "neutral";
}

export function writeStoredBotGender(gender: BotGender) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BOT_GENDER_STORAGE_KEY, gender);
  } catch {
    // ignore storage errors
  }
}

export function readStoredVoiceTuning(): VoiceTuning {
  if (typeof window === "undefined") return clampVoiceTuning();
  try {
    const raw = window.localStorage.getItem(VOICE_TUNING_STORAGE_KEY);
    if (!raw) return clampVoiceTuning();
    return clampVoiceTuning(JSON.parse(raw) as Partial<VoiceTuning>);
  } catch {
    return clampVoiceTuning();
  }
}

export function writeStoredVoiceTuning(tuning: VoiceTuning) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VOICE_TUNING_STORAGE_KEY, JSON.stringify(clampVoiceTuning(tuning)));
  } catch {
    // ignore storage errors
  }
}

export function readStoredVolume(key: string, fallback = 85): number {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    const num = Number(raw);
    return Number.isFinite(num) && raw !== null
      ? Math.max(0, Math.min(100, Math.round(num)))
      : fallback;
  } catch {
    return fallback;
  }
}

export function writeStoredVolume(key: string, level: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.max(0, Math.min(100, Math.round(level)))));
  } catch {
    // ignore storage errors
  }
}

export type TtsSynthFn = (params: {
  text: string;
  gender: BotGender;
  tuning: VoiceTuning;
  language?: string;
}) => Promise<{ audioBase64: string; mimeType: string }>;

let registeredSynth: TtsSynthFn | null = null;
let activePlaybackToken = 0;
let activeTtsCtx: AudioContext | null = null;
let activeTtsSource: AudioBufferSourceNode | null = null;
let activeTtsGain: GainNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let ttsPausedState = false;
let ttsFinishActive: (() => void) | null = null;
let activeTtsLevelTimer: number | null = null;
const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();

function stopTtsLevelMeter() {
  if (activeTtsLevelTimer !== null && typeof window !== "undefined") {
    window.clearInterval(activeTtsLevelTimer);
    activeTtsLevelTimer = null;
  }
}

export function registerTtsSynthesizer(fn: TtsSynthFn | null) {
  registeredSynth = fn;
}

export function setActiveTtsVolume(volumePercent: number) {
  const vol = Math.max(0, Math.min(1, volumePercent / 100));
  if (activeTtsGain && activeTtsCtx) {
    activeTtsGain.gain.setValueAtTime(vol, activeTtsCtx.currentTime);
  }
  if (activeHtmlAudio) {
    activeHtmlAudio.volume = vol;
  }
}

export function isBuddyTtsPaused(): boolean {
  if (ttsPausedState) return true;
  if (activeHtmlAudio && activeHtmlAudio.paused && !activeHtmlAudio.ended) {
    return true;
  }
  if (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    window.speechSynthesis.paused
  ) {
    return true;
  }
  return false;
}

export function stopBuddyTts() {
  activePlaybackToken++;
  ttsPausedState = false;
  stopTtsLevelMeter();
  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.onended = null;
      activeHtmlAudio.onerror = null;
      activeHtmlAudio.pause();
      activeHtmlAudio.src = "";
    } catch {
      // ignore
    }
    activeHtmlAudio = null;
  }
  if (activeTtsSource) {
    try {
      activeTtsSource.onended = null;
      activeTtsSource.stop();
    } catch {
      // ignore
    }
    activeTtsSource = null;
  }
  if (activeTtsCtx) {
    void activeTtsCtx.close().catch(() => {});
    activeTtsCtx = null;
    activeTtsGain = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
  const doneCb = ttsFinishActive;
  ttsFinishActive = null;
  doneCb?.();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: false, level: 0 } }));
  }
}

export function pauseBuddyTts() {
  if (activeHtmlAudio && !activeHtmlAudio.paused) {
    ttsPausedState = true;
    activeHtmlAudio.pause();
  }
  if (activeTtsCtx && activeTtsCtx.state === "running") {
    ttsPausedState = true;
    void activeTtsCtx.suspend().catch(() => {});
  }
  if (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    window.speechSynthesis.speaking
  ) {
    window.speechSynthesis.pause();
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: false } }));
  }
}

export function resumeBuddyTts(): boolean {
  if (activeHtmlAudio && ttsPausedState) {
    ttsPausedState = false;
    void activeHtmlAudio.play().catch(() => {});
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: true } }));
    }
    return true;
  }
  if (activeTtsCtx && ttsPausedState) {
    ttsPausedState = false;
    void activeTtsCtx.resume().catch(() => {});
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: true } }));
    }
    return true;
  }
  if (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    window.speechSynthesis.paused
  ) {
    window.speechSynthesis.resume();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: true } }));
    }
    return true;
  }
  return false;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isRawPcmMimeOrBytes(mimeType: string, bytes: Uint8Array): boolean {
  const lower = mimeType.toLowerCase();
  if (lower.includes("l16") || lower.includes("pcm")) return true;
  if (bytes.length >= 4) {
    const h0 = bytes[0];
    const h1 = bytes[1];
    const h2 = bytes[2];
    const h3 = bytes[3];
    // RIFF, ID3, OggS, fLaC
    if (
      (h0 === 0x52 && h1 === 0x49 && h2 === 0x46 && h3 === 0x46) ||
      (h0 === 0x49 && h1 === 0x44 && h2 === 0x33) ||
      (h0 === 0x4f && h1 === 0x67 && h2 === 0x67 && h3 === 0x53) ||
      (h0 === 0x66 && h1 === 0x4c && h2 === 0x61 && h3 === 0x43)
    ) {
      return false;
    }
  }
  return false;
}

function decodePcm16ToAudioBuffer(
  ctx: AudioContext,
  bytes: Uint8Array,
  mimeType: string,
): AudioBuffer {
  const rateMatch = mimeType.match(/rate=(\d+)/i);
  const sampleRate = rateMatch?.[1] ? Math.max(8000, Number(rateMatch[1])) : 24000;
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const buffer = ctx.createBuffer(1, Math.max(1, sampleCount), sampleRate);
  const channel = buffer.getChannelData(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    channel[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return buffer;
}

function speakBrowserFallback(
  clean: string,
  gender: BotGender,
  tuning: VoiceTuning,
  volumePercent: number,
  rateOverride: number | undefined,
  maxDurationMs: number | undefined,
  onStart: (() => void) | undefined,
  finishOnce: () => void,
) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    finishOnce();
    return false;
  }
  const spec = getSpeechConfigForGender(gender, tuning);
  const volume = Math.max(0.05, Math.min(1, volumePercent / 100));
  const isBangla = /[\u0980-\u09ff]/.test(clean);

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = isBangla ? "bn-BD" : "en-US";
    utterance.volume = volume;
    utterance.pitch = spec.pitch;
    utterance.rate = rateOverride ? Math.max(0.7, Math.min(1.5, rateOverride)) : spec.rate;

    const voices = window.speechSynthesis.getVoices?.() ?? [];
    const chosen = pickBrowserSpeechVoice(voices, gender, isBangla ? "bn" : "en");
    if (chosen) utterance.voice = chosen;

    let phase = 0;
    let pulseBoost = 0.28;
    utterance.onboundary = () => {
      pulseBoost = 0.88;
    };
    const startSpeechCadence = () => {
      stopTtsLevelMeter();
      activeTtsLevelTimer = window.setInterval(() => {
        const level = Math.min(
          1,
          Math.max(0.18, pulseBoost * 0.6 + 0.35 * Math.abs(Math.sin(phase))),
        );
        phase += 0.85;
        pulseBoost = Math.max(0.24, pulseBoost * 0.72);
        window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: true, level } }));
      }, 65);
    };

    utterance.onstart = () => {
      startSpeechCadence();
      window.dispatchEvent(
        new CustomEvent("buddyx:tts", { detail: { speaking: true, level: 0.38 } }),
      );
      onStart?.();
    };
    utterance.onend = () => {
      stopTtsLevelMeter();
      finishOnce();
    };
    utterance.onerror = () => {
      stopTtsLevelMeter();
      finishOnce();
    };

    window.dispatchEvent(
      new CustomEvent("buddyx:tts", { detail: { speaking: true, level: 0.32 } }),
    );
    window.speechSynthesis.speak(utterance);
    if (maxDurationMs && maxDurationMs > 0) {
      setTimeout(finishOnce, maxDurationMs);
    }
    return true;
  } catch {
    stopTtsLevelMeter();
    finishOnce();
    return false;
  }
}

export function speakWithBuddyVoice(
  text: string,
  options: {
    gender?: BotGender;
    volumePercent?: number;
    tuning?: Partial<VoiceTuning>;
    language?: string;
    rate?: number;
    onStart?: () => void;
    onDone?: () => void;
    onBlocked?: () => void;
    maxDurationMs?: number;
  } = {},
): boolean {
  if (typeof window === "undefined") {
    options.onDone?.();
    return false;
  }
  const clean = sanitizeTextForSpeech(text);
  if (!clean) {
    options.onDone?.();
    return false;
  }

  stopBuddyTts();
  const token = ++activePlaybackToken;
  const gender = options.gender ?? readStoredBotGender();
  const tuning = clampVoiceTuning(options.tuning ?? readStoredVoiceTuning());
  const volumePercent = options.volumePercent ?? readStoredVolume(ROBOT_VOLUME_STORAGE_KEY, 85);

  let finished = false;
  const finishOnce = () => {
    if (finished) return;
    finished = true;
    ttsPausedState = false;
    stopTtsLevelMeter();
    if (ttsFinishActive === finishOnce) ttsFinishActive = null;
    if (token === activePlaybackToken) {
      window.dispatchEvent(
        new CustomEvent("buddyx:tts", { detail: { speaking: false, level: 0 } }),
      );
    }
    options.onDone?.();
  };
  ttsFinishActive = finishOnce;

  const isOnline = typeof navigator === "undefined" ? true : navigator.onLine;
  const synth = registeredSynth;

  if (!synth || !isOnline) {
    return speakBrowserFallback(
      clean,
      gender,
      tuning,
      volumePercent,
      options.rate,
      options.maxDurationMs,
      options.onStart,
      finishOnce,
    );
  }

  const langKey = (options.language ?? "").trim().toLowerCase();
  const cacheKey = `${gender}|${tuning.warmth}|${langKey}|${clean.slice(0, 600)}`;
  window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: true } }));

  const tryHtmlAudioFallback = async (base64: string, mimeType: string): Promise<boolean> => {
    if (typeof Audio === "undefined") return false;
    try {
      const audio = new Audio(`data:${mimeType};base64,${base64}`);
      audio.volume = Math.max(0.02, Math.min(1, volumePercent / 100));
      const filterCfg = resolveLiveAudioFilterConfig(tuning);
      audio.playbackRate = options.rate
        ? Math.max(0.7, Math.min(1.45, options.rate))
        : filterCfg.playbackRate;
      activeHtmlAudio = audio;
      stopTtsLevelMeter();
      let htmlPhase = 0;
      activeTtsLevelTimer = window.setInterval(() => {
        if (token !== activePlaybackToken) return;
        htmlPhase += 0.9;
        const level = 0.28 + 0.48 * Math.abs(Math.sin(htmlPhase) * Math.cos(htmlPhase * 0.47));
        window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: true, level } }));
      }, 65);
      audio.onended = () => {
        if (activeHtmlAudio === audio) activeHtmlAudio = null;
        finishOnce();
      };
      audio.onerror = () => {
        if (activeHtmlAudio === audio) activeHtmlAudio = null;
        finishOnce();
      };
      await audio.play();
      if (token !== activePlaybackToken) {
        audio.pause();
        return true;
      }
      options.onStart?.();
      if (options.maxDurationMs && options.maxDurationMs > 0) {
        setTimeout(() => {
          if (token === activePlaybackToken && !finished) stopBuddyTts();
        }, options.maxDurationMs);
      }
      return true;
    } catch {
      activeHtmlAudio = null;
      return false;
    }
  };

  void (async () => {
    try {
      let cached = ttsCache.get(cacheKey);
      if (!cached) {
        const synthesized = await synth({
          text: clean.slice(0, 1200),
          gender,
          tuning,
          ...(options.language ? { language: options.language } : {}),
        });
        if (synthesized.audioBase64) {
          cached = {
            audioBase64: synthesized.audioBase64,
            mimeType: synthesized.mimeType || "audio/wav",
          };
          if (ttsCache.size > 24) {
            const firstKey = ttsCache.keys().next().value;
            if (firstKey) ttsCache.delete(firstKey);
          }
          ttsCache.set(cacheKey, cached);
        }
      }

      if (token !== activePlaybackToken) return;
      if (!cached?.audioBase64) {
        speakBrowserFallback(
          clean,
          gender,
          tuning,
          volumePercent,
          options.rate,
          options.maxDurationMs,
          options.onStart,
          finishOnce,
        );
        return;
      }

      const { audioBase64: base64, mimeType } = cached;
      if (typeof AudioContext === "undefined") {
        const played = await tryHtmlAudioFallback(base64, mimeType);
        if (!played) {
          options.onBlocked?.();
          finishOnce();
        }
        return;
      }

      const ctx = new AudioContext();
      activeTtsCtx = ctx;
      if (ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      if (token !== activePlaybackToken) {
        void ctx.close().catch(() => {});
        return;
      }
      if (ctx.state === "suspended") {
        void ctx.close().catch(() => {});
        activeTtsCtx = null;
        const playedHtml = await tryHtmlAudioFallback(base64, mimeType);
        if (!playedHtml) {
          options.onBlocked?.();
          finishOnce();
        }
        return;
      }

      const bytes = decodeBase64ToBytes(base64);
      let decoded: AudioBuffer;
      if (isRawPcmMimeOrBytes(mimeType, bytes)) {
        decoded = decodePcm16ToAudioBuffer(ctx, bytes, mimeType);
      } else {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        decoded = await ctx.decodeAudioData(copy.buffer);
      }

      if (token !== activePlaybackToken) {
        void ctx.close().catch(() => {});
        return;
      }

      const source = ctx.createBufferSource();
      source.buffer = decoded;
      const filterCfg = resolveLiveAudioFilterConfig(tuning);
      source.playbackRate.value = options.rate
        ? Math.max(0.7, Math.min(1.45, options.rate))
        : filterCfg.playbackRate;

      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = "lowshelf";
      lowShelf.frequency.value = 260;
      lowShelf.gain.value = filterCfg.lowShelfDb;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.value = filterCfg.lowpassHz;

      const gain = ctx.createGain();
      gain.gain.value = Math.max(0.02, Math.min(1, volumePercent / 100));

      const analyser = typeof ctx.createAnalyser === "function" ? ctx.createAnalyser() : null;
      source.connect(lowShelf);
      lowShelf.connect(lowpass);
      if (analyser) {
        analyser.fftSize = 128;
        lowpass.connect(analyser);
        analyser.connect(gain);
      } else {
        lowpass.connect(gain);
      }
      gain.connect(ctx.destination);

      activeTtsSource = source;
      activeTtsGain = gain;

      stopTtsLevelMeter();
      if (analyser) {
        const buf = new Float32Array(analyser.fftSize);
        activeTtsLevelTimer = window.setInterval(() => {
          if (token !== activePlaybackToken) return;
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i]! * buf[i]!;
          const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4.5);
          window.dispatchEvent(
            new CustomEvent("buddyx:tts", {
              detail: { speaking: true, level: Math.max(0.12, rms) },
            }),
          );
        }, 60);
      }

      source.onended = () => {
        stopTtsLevelMeter();
        if (activeTtsSource === source) activeTtsSource = null;
        if (activeTtsCtx === ctx) {
          void ctx.close().catch(() => {});
          activeTtsCtx = null;
          activeTtsGain = null;
        }
        finishOnce();
      };

      options.onStart?.();
      source.start(0);
      if (options.maxDurationMs && options.maxDurationMs > 0) {
        setTimeout(() => {
          if (token === activePlaybackToken && !finished) {
            stopBuddyTts();
          }
        }, options.maxDurationMs);
      }
    } catch {
      if (token !== activePlaybackToken) return;
      const cachedOnErr = ttsCache.get(cacheKey);
      if (
        cachedOnErr &&
        (await tryHtmlAudioFallback(cachedOnErr.audioBase64, cachedOnErr.mimeType))
      ) {
        return;
      }
      speakBrowserFallback(
        clean,
        gender,
        tuning,
        volumePercent,
        options.rate,
        options.maxDurationMs,
        options.onStart,
        finishOnce,
      );
    }
  })();

  return true;
}
