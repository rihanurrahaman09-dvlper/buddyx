const TRIVIAL_CHAT_RE =
  /^(hi+|hello+|hey+|yo+|ok+|okay|thanks|thank you|thx|cool|nice|good|hmm+|lol|haha|bye|good morning|good night|good evening)\b[!?. ]*$/i;

const MEDIA_OR_CONTROL_RE =
  /^(play|pause|stop|resume|close|skip|next|mute|unmute|louder|quieter|volume|switch to (?:video|audio)|sleep mode|wake mode)\b/i;

const PURE_GENERIC_QUERY_RE =
  /^(what is|who is|when is|where is|why does|how to|weather|forecast|news|latest news|headlines|score|price of|search|translate)\b/i;

const PERSONAL_PRONOUN_RE = /\b(i|i'm|im|my|me|mine|we|our|myself|আমার|আমি|আমাকে)\b/i;

export function stripMemoryTagPrefix(content: string): string {
  return content.replace(/^\[(PERMANENT|ADVICE|CHAT_LEARNED|UNIVERSAL)\]\s*/i, "").trim();
}

export function normalizeMemorySignature(text: string): string {
  return stripMemoryTagPrefix(text)
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09ff\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const MEMORY_STOPWORDS = new Set([
  "is",
  "am",
  "are",
  "was",
  "were",
  "has",
  "have",
  "had",
  "the",
  "an",
  "for",
  "on",
  "at",
  "in",
  "of",
  "to",
  "my",
  "user",
]);

function significantMemoryTokens(norm: string): Set<string> {
  return new Set(norm.split(" ").filter((t) => t.length > 1 && !MEMORY_STOPWORDS.has(t)));
}

export function isDuplicateMemoryContent(
  existingMemories: readonly string[],
  candidate: string,
): boolean {
  const normCandidate = normalizeMemorySignature(candidate);
  if (!normCandidate || normCandidate.length < 4) return true;
  const candidateTokens = significantMemoryTokens(normCandidate);

  for (const raw of existingMemories) {
    const normExisting = normalizeMemorySignature(raw);
    if (!normExisting) continue;
    if (normExisting === normCandidate) return true;
    if (
      normCandidate.length >= 12 &&
      (normExisting.includes(normCandidate) || normCandidate.includes(normExisting))
    ) {
      return true;
    }

    if (candidateTokens.size >= 3) {
      const existingTokens = significantMemoryTokens(normExisting);
      if (existingTokens.size === 0) continue;
      let shared = 0;
      for (const tok of candidateTokens) {
        if (existingTokens.has(tok)) shared++;
      }
      const union = candidateTokens.size + existingTokens.size - shared;
      if (union > 0 && shared / union >= 0.72) {
        return true;
      }
    }
  }
  return false;
}

const PERSONAL_ADVICE_OR_STUDY_RE =
  /\b(exam|test|study|studying|class|grade|school|college|university|subject|weak|strong|goal|medicine|meds|allergy|doctor|routine|sleep|wake|advice|always|never|prefer|favorite|favourite|live in|born|birthday|bday|name is|call me|remember|friend|brother|sister|mom|mother|dad|father|family|teacher|boss|job|work|project|plan|trip|meeting|buy|need to|want to|love|hate|dislike|like to|habit|schedule|deadline|phone|number|address|email|city|country|language|result|score|marks|cgpa|gpa|password|save|note|memory|মনে|সেভ|মেমোরি|পছন্দ|পরীক্ষা|পড়া)\b/i;

const EXPLICIT_MEMORY_PATTERNS: Array<{
  re: RegExp;
  tag: "PERMANENT" | "ADVICE" | "GENERAL";
}> = [
  {
    re: /^(?:please\s+)?(?:hey\s+buddyx[,\s]+)?(?:set|save|store|put|add|keep)\s+(?:it|this|that)?\s*(?:in|into|to)\s+(?:your\s+)?(?:permanent\s+)?memory(?:\s+permanently)?[\s:,-]*(.+)$/i,
    tag: "PERMANENT",
  },
  {
    re: /^(?:please\s+)?(?:hey\s+buddyx[,\s]+)?(?:remember|always\s+remember|never\s+forget|don'?t\s+forget)\s+(?:that|this|me\s+that|to)?[\s:,-]*(.+)$/i,
    tag: "PERMANENT",
  },
  {
    re: /^(?:please\s+)?(?:hey\s+buddyx[,\s]+)?(?:keep\s+(?:this|that|it)?\s*in\s+mind|note\s+that|make\s+a\s+note(?:\s+that)?|save\s+this\s+fact)[\s:,-]*(.+)$/i,
    tag: "PERMANENT",
  },
  {
    re: /^(?:please\s+)?(?:hey\s+buddyx[,\s]+)?(?:from\s+now\s+on|always\s+when\s+i|remember\s+my\s+rule)[\s:,-]*(.+)$/i,
    tag: "ADVICE",
  },
  {
    re: /^(?:দয়া করে\s+)?(?:মনে রেখো|মনে রাখো|মেমোরিতে সেভ করো|মেমোরিতে রাখো|সেভ করে রাখো)(?:\s+যে)?[\s:,-]*(.+)$/i,
    tag: "PERMANENT",
  },
];

const INLINE_EXPLICIT_MEMORY_RE =
  /(.+?)[,.;\s]+(?:please\s+)?(?:remember\s+(?:it|this|that)|set\s+(?:it|this|that)\s+in\s+(?:your\s+)?memory|save\s+(?:it|this|that)\s+(?:to|in)\s+(?:your\s+)?memory|keep\s+(?:it|this|that)\s+in\s+mind|don'?t\s+forget\s+(?:it|this|that)|মেমোরিতে\s+সেভ\s+করো|মনে\s+রেখো)[!?. ]*$/i;

const BARE_MEMORY_COMMAND_RE =
  /^(?:please\s+)?(?:remember\s+(?:it|this|that)|set\s+(?:it|this|that)\s+in\s+(?:your\s+)?memory|save\s+(?:it|this|that)\s+(?:to|in)\s+(?:your\s+)?memory|keep\s+(?:it|this|that)\s+in\s+mind|don'?t\s+forget\s+(?:it|this|that)|মেমোরিতে\s+সেভ\s+করো|মনে\s+রেখো)[!?. ]*$/i;

export type ExplicitMemoryRequest = {
  content: string;
  tag: "PERMANENT" | "ADVICE" | "GENERAL";
  fromPreviousTurn: boolean;
};

/**
 * Deterministically detects when the user explicitly asks BuddyX to save something
 * to memory ("remember that...", "set it in memory...", "don't forget...", Bangla).
 * Also handles bare references ("remember that", "set it in memory") by returning
 * `fromPreviousTurn: true` with the fallback snippet when provided.
 */
export function extractExplicitMemoryRequest(
  userText: string,
  previousUserText?: string | null,
): ExplicitMemoryRequest | null {
  const clean = userText.trim();
  if (!clean) return null;

  for (const { re, tag } of EXPLICIT_MEMORY_PATTERNS) {
    const match = clean.match(re);
    const body = match?.[1]?.replace(/^(?:it|this|that)\s*(?:is|means)?[\s:,-]*/i, "").trim();
    if (body && body.length >= 4 && !/^(it|this|that|everything)$/i.test(body)) {
      return {
        content: body.replace(/[.! ]+$/, "").slice(0, 400),
        tag,
        fromPreviousTurn: false,
      };
    }
  }

  const inlineMatch = clean.match(INLINE_EXPLICIT_MEMORY_RE);
  const inlineBody = inlineMatch?.[1]?.trim();
  if (inlineBody && inlineBody.length >= 4) {
    return {
      content: inlineBody.replace(/[.!?,; ]+$/, "").slice(0, 400),
      tag: "PERMANENT",
      fromPreviousTurn: false,
    };
  }

  if (BARE_MEMORY_COMMAND_RE.test(clean) && previousUserText) {
    const prev = previousUserText.trim();
    if (prev.length >= 4 && !BARE_MEMORY_COMMAND_RE.test(prev)) {
      return {
        content: prev.slice(0, 400),
        tag: "PERMANENT",
        fromPreviousTurn: true,
      };
    }
  }

  return null;
}

const NEW_CONVERSATION_INTENT_RE =
  /^(?:hey\s+buddyx[,\s]+)?(?:please\s+)?(?:(?:start|open|begin|create|make)\s+(?:a\s+)?(?:new|fresh)\s+(?:conversation|chat|session|topic)|new\s+(?:conversation|chat|session)|fresh\s+(?:conversation|chat|start)|start\s+fresh|start\s+over(?:\s+with\s+a\s+new\s+(?:chat|conversation))?|reset\s+(?:this|the)\s+(?:conversation|chat)|নতুন\s+(?:চ্যাট|কথা|কথোপকথন)(?:\s+শুরু\s+করো)?)[!?. ]*$/i;

export function isNewConversationIntent(userText: string): boolean {
  const clean = userText.trim();
  if (!clean) return false;
  return NEW_CONVERSATION_INTENT_RE.test(clean);
}

export function shouldAttemptAutoMemory(userText: string): boolean {
  const clean = userText.trim();
  if (clean.length < 6) return false;
  if (TRIVIAL_CHAT_RE.test(clean)) return false;
  if (isNewConversationIntent(clean)) return false;
  if (extractExplicitMemoryRequest(clean)) return true;
  if (MEDIA_OR_CONTROL_RE.test(clean) && !PERSONAL_ADVICE_OR_STUDY_RE.test(clean)) return false;
  if (
    PURE_GENERIC_QUERY_RE.test(clean) &&
    !PERSONAL_PRONOUN_RE.test(clean) &&
    !PERSONAL_ADVICE_OR_STUDY_RE.test(clean)
  ) {
    return false;
  }
  return (
    clean.length >= 10 || PERSONAL_PRONOUN_RE.test(clean) || PERSONAL_ADVICE_OR_STUDY_RE.test(clean)
  );
}
