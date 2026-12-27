export const TRAILING_FILLER_WORDS = [
  "and",
  "but",
  "so",
  "or",
  "like",
  "um",
  "uh",
  "ah",
  "er",
  "well",
  "because",
  "though",
  "actually",
  "basically",
  "you know",
  "i mean",
] as const;

const MULTI_WORD_FILLER_RE = /\b(?:you know|i mean)$/i;
const SINGLE_WORD_FILLER_RE = new RegExp(
  `\\b(?:${TRAILING_FILLER_WORDS.filter((w) => !w.includes(" ")).join("|")})$`,
  "i",
);

export function endsWithTrailingFiller(transcript: string): boolean {
  const trimmed = transcript
    .trim()
    .replace(/[.,!?;:…'"\s]+$/g, "")
    .trim();
  if (!trimmed) return false;
  return MULTI_WORD_FILLER_RE.test(trimmed) || SINGLE_WORD_FILLER_RE.test(trimmed);
}

export function computeSilenceAutoSendDelayMs(
  transcript: string,
  baseDelayMs = 1350,
  fillerExtraMs = 1550,
): number {
  return endsWithTrailingFiller(transcript) ? baseDelayMs + fillerExtraMs : baseDelayMs;
}

export type BargeInMonitorOptions = {
  threshold?: number;
  holdMs?: number;
};

export function createBargeInMonitor(options: BargeInMonitorOptions = {}) {
  const threshold = options.threshold ?? 0.18;
  const holdMs = options.holdMs ?? 180;
  let aboveSinceMs: number | null = null;
  let triggered = false;

  return {
    evaluate(level: number, nowMs: number, aiSpeaking: boolean): boolean {
      if (!aiSpeaking) {
        aboveSinceMs = null;
        triggered = false;
        return false;
      }

      if (level >= threshold) {
        if (aboveSinceMs === null) {
          aboveSinceMs = nowMs;
        }
        if (nowMs - aboveSinceMs >= holdMs) {
          triggered = true;
          return true;
        }
        return false;
      }

      // Volume dropped below threshold before holdMs elapsed -> brief noise/keystroke, reset
      aboveSinceMs = null;
      triggered = false;
      return false;
    },
    reset() {
      aboveSinceMs = null;
      triggered = false;
    },
    isTriggered() {
      return triggered;
    },
  };
}
