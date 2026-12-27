export const CHAT_LOW_MODEL = "gemini-3.5-flash-lite" as const;
export const CHAT_HIGH_MODEL = "gemini-4-hydrogen" as const;
export const CHAT_FALLBACK_MODEL = "gemini-3.1-flash-lite" as const;

export type ChatModelTier = "low" | "high";

export function isPureMediaOrAlarmControl(text: string): boolean {
  const trimmed = text.trim();
  if (
    trimmed.length < 60 &&
    /^(pause|stop|resume|close|skip|next|yes|no|mute|unmute|louder|quieter|volume\b|sleep mode|wake mode|go to sleep|take screenshot|take a screenshot|screenshot|open camera|turn on camera|share screen|record\b)/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return false;
}

export function shouldUseLiveSearch(text: string): boolean {
  if (isPureMediaOrAlarmControl(text)) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;

  if (
    /^(hi+|hello+|hey+|yo+|thanks|thank you|ok|okay|good morning|good afternoon|good evening|good night|bye|how are you|who are you|what is your name|who made you|who created you|what can you do)\b[.!?\s]*$/i.test(
      trimmed,
    )
  ) {
    return false;
  }

  // Personal workspace queries stay on local context, never burning web search calls
  if (
    /\b(my name|my class|my school|my college|my goal|my goals|my schedule|my tasks|my planner|my alarm|my reminder|my file|my files|my memory|my memories|my flashcards)\b/i.test(
      trimmed,
    ) &&
    !/\b(news|weather|price|score|search)\b/i.test(trimmed)
  ) {
    return false;
  }

  return /\b(news|latest|today'?s\s+news|yesterday|trending|trend|breaking|headline|headlines|weather|forecast|temperature|humidity|price|prices|cost|exchange rate|bitcoin|stock|stocks|score|scores|match|fixture|standings|election|president|prime minister|search|google|fact check|verify|look up|recent|happening|current events|live update|202[5-9]|203\d)\b|খবর|নিউজ|ট্রেন্ড|আজকের|গতকাল|আবহাওয়া|তাপমাত্রা|সার্চ|দাম|খেলা/i.test(
    trimmed,
  );
}

export function classifyChatModelTier(text: string, hasAttachment = false): ChatModelTier {
  if (hasAttachment) return "high";
  if (shouldUseLiveSearch(text)) return "high";
  const clean = text.trim();
  if (clean.length >= 220) return "high";
  if (
    /\b(code|debug|refactor|algorithm|architecture|equation|proof|essay|report|analyze|analyse|compare|contrast|summarize|summary|quiz me|flashcard|flashcards|assemble|schedule|step by step|in detail|deep dive)\b/i.test(
      clean,
    )
  ) {
    return "high";
  }
  return "low";
}

export function buildModelFallbackChain(tier: ChatModelTier): readonly string[] {
  return tier === "high"
    ? [CHAT_HIGH_MODEL, CHAT_LOW_MODEL, CHAT_FALLBACK_MODEL]
    : [CHAT_LOW_MODEL, CHAT_FALLBACK_MODEL, CHAT_HIGH_MODEL];
}
