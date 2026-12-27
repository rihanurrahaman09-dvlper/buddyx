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
  /\b(exam|test|study|studying|class|grade|school|college|university|subject|weak|strong|goal|medicine|meds|allergy|doctor|routine|sleep|wake|advice|always|never|prefer|favorite|favourite|live in|born|birthday|bday|name is|call me|remember)\b/i;

export function shouldAttemptAutoMemory(userText: string): boolean {
  const clean = userText.trim();
  if (clean.length < 8) return false;
  if (TRIVIAL_CHAT_RE.test(clean)) return false;
  if (MEDIA_OR_CONTROL_RE.test(clean) && !PERSONAL_ADVICE_OR_STUDY_RE.test(clean)) return false;
  if (
    PURE_GENERIC_QUERY_RE.test(clean) &&
    !PERSONAL_PRONOUN_RE.test(clean) &&
    !PERSONAL_ADVICE_OR_STUDY_RE.test(clean)
  ) {
    return false;
  }
  return (
    clean.length >= 12 || PERSONAL_PRONOUN_RE.test(clean) || PERSONAL_ADVICE_OR_STUDY_RE.test(clean)
  );
}
