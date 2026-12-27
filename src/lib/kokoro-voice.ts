import type { BotGender } from "./workspace";

export const KOKORO_VOICES = [
  { id: "af_heart", label: "Heart", accent: "US", gender: "Female" },
  { id: "am_adam", label: "Adam", accent: "US", gender: "Male" },
  { id: "bf_emma", label: "Emma", accent: "UK", gender: "Female" },
  { id: "bm_george", label: "George", accent: "UK", gender: "Male" },
] as const;

export type KokoroVoiceId = (typeof KOKORO_VOICES)[number]["id"];
export type KokoroWorkerStatus = "idle" | "loading" | "ready" | "error";
export type VoiceOutputMode = "auto" | "neural" | "system";
export type EffectiveVoiceEngine = "neural" | "system";

export type AdaptiveVoiceProfile = {
  deviceTier: "desktop" | "mobile";
  isMobileOrLowMemory: boolean;
  reason: string;
};

export const DEFAULT_KOKORO_VOICE: KokoroVoiceId = "af_heart";
export const KOKORO_VOICE_STORAGE_KEY = "buddyx:kokoro-voice";
export const KOKORO_MUTED_STORAGE_KEY = "buddyx:kokoro-muted";
export const VOICE_MODE_STORAGE_KEY = "buddyx:voice-mode";

export function isKokoroVoiceId(value: string): value is KokoroVoiceId {
  return KOKORO_VOICES.some((v) => v.id === value);
}

export function isVoiceOutputMode(value: string): value is VoiceOutputMode {
  return value === "auto" || value === "neural" || value === "system";
}

export function kokoroVoiceForBotGender(gender: BotGender): KokoroVoiceId {
  if (gender === "male") return "am_adam";
  if (gender === "female") return "af_heart";
  return DEFAULT_KOKORO_VOICE;
}

export function detectAdaptiveVoiceProfile(env?: {
  userAgent?: string;
  deviceMemory?: number;
  innerWidth?: number;
  coarsePointer?: boolean;
}): AdaptiveVoiceProfile {
  const ua = env?.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  const deviceMemory =
    env?.deviceMemory !== undefined
      ? env.deviceMemory
      : typeof navigator !== "undefined"
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
        : undefined;
  const innerWidth =
    env?.innerWidth !== undefined
      ? env.innerWidth
      : typeof window !== "undefined"
        ? window.innerWidth
        : 1280;
  const coarsePointer =
    env?.coarsePointer !== undefined
      ? env.coarsePointer
      : typeof window !== "undefined"
        ? (window.matchMedia?.("(pointer: coarse)").matches ?? false)
        : false;

  const isMobileUa = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(ua);
  if (isMobileUa) {
    return {
      deviceTier: "mobile",
      isMobileOrLowMemory: true,
      reason: "Mobile device detected — using instant system voice",
    };
  }
  if (
    typeof deviceMemory === "number" &&
    Number.isFinite(deviceMemory) &&
    deviceMemory > 0 &&
    deviceMemory < 4
  ) {
    return {
      deviceTier: "mobile",
      isMobileOrLowMemory: true,
      reason: `Low memory (${deviceMemory} GB) — using fast system voice`,
    };
  }
  if (coarsePointer && innerWidth < 900) {
    return {
      deviceTier: "mobile",
      isMobileOrLowMemory: true,
      reason: "Compact touch device — using instant system voice",
    };
  }
  return {
    deviceTier: "desktop",
    isMobileOrLowMemory: false,
    reason: "Desktop PC ready for Kokoro-82M Neural HD",
  };
}

export function resolveEffectiveVoiceEngine(
  mode: VoiceOutputMode,
  profile: AdaptiveVoiceProfile,
): EffectiveVoiceEngine {
  if (mode === "system") return "system";
  if (mode === "neural") return "neural";
  return profile.isMobileOrLowMemory ? "system" : "neural";
}

export function sanitizeTextForSpeech(raw: string): string {
  return (
    raw
      // Remove internal action metadata comments
      .replace(/\n?<!--actions:[\s\S]*?-->$/gm, "")
      // Remove entire fenced code blocks cleanly so code syntax is not read aloud
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/```[a-zA-Z0-9_-]*\n?/g, " ")
      // Unwrap markdown images ![alt](url) and links [label](url) -> alt / label
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      // Strip raw URLs (http/https/www) so speech never spells out web addresses
      .replace(/\bhttps?:\/\/[^\s<>()]+/gi, " ")
      .replace(/\bwww\.[^\s<>()]+/gi, " ")
      // Strip blockquotes and list prefixes
      .replace(/^\s{0,3}>\s?/gm, "")
      .replace(/^\s*[-*+]\s+/gm, "")
      // Strip markdown formatting symbols (*, #, _, `, ~)
      .replace(/[*#_`~]/g, "")
      // Collapse repeated decorative punctuation cleanly
      .replace(/!{2,}/g, "!")
      .replace(/\?{2,}/g, "?")
      .replace(/\.{2,}/g, ".")
      .replace(/,{2,}/g, ",")
      .replace(/;{2,}/g, ";")
      .replace(/:{2,}/g, ":")
      .replace(/[-_=]{2,}/g, " ")
      // Normalize inline spacing while keeping paragraph breaks for sentence splitting
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

export const stripMarkdownForSpeech = sanitizeTextForSpeech;

function splitOverlongClause(sentence: string, maxChars = 220): string[] {
  if (sentence.length <= maxChars) return [sentence];
  const chunks: string[] = [];
  let remaining = sentence.trim();
  while (remaining.length > maxChars) {
    let splitIdx = -1;
    const windowStr = remaining.slice(0, maxChars);
    for (const sep of ["; ", ": ", ", ", " — ", " - "]) {
      const idx = windowStr.lastIndexOf(sep);
      if (idx > 60 && idx > splitIdx) {
        splitIdx = idx + sep.length;
      }
    }
    if (splitIdx <= 0) {
      const spaceIdx = windowStr.lastIndexOf(" ");
      splitIdx = spaceIdx > 40 ? spaceIdx + 1 : maxChars;
    }
    const piece = remaining.slice(0, splitIdx).trim();
    if (piece) chunks.push(piece);
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export function splitIntoSpeechSentences(raw: string): string[] {
  const clean = sanitizeTextForSpeech(raw);
  if (!clean) return [];

  const paragraphs = clean
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const sentences: string[] = [];
  for (const para of paragraphs) {
    // Split on '.', '!', '?', '।', or '…' followed by whitespace or end, skipping decimal dots like 3.5
    const parts = para
      .split(/(?<=[!?।…])(?=\s+)|(?<=(?<!\d)\.)(?=\s+["'”)]*[A-Z0-9\u0980-\u09ff])/g)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const part of parts) {
      for (const piece of splitOverlongClause(part)) {
        if (piece) sentences.push(piece);
      }
    }
  }
  return sentences;
}
