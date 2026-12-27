import type { MemoryTag } from "./workspace";

const PERSONAL_PII_PATTERNS = [
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  /\b(?:\+?\d[\d\s\-()]{6,}\d)\b/,
  /\b(?:my|i am|i'm|im|mine|our|myself)\s+(?:name|email|phone|number|address|home|house|city|village|school|college|university|class|grade|exam|test|birthday|bday|age|mom|mother|dad|father|sister|brother|friend|medicine|pill|doctor|password|pin)\b/i,
  /\b(?:call me|my birthday|born on|live in|studying in|studying at|taking medicine|take pill)\b/i,
  /(?:আমার\s*(?:নাম|স্কুল|কলেজ|বাসা|পরীক্ষা|ওষুধ|নম্বর)|আমি\s*(?:পড়ি|থাকি|খাই))/i,
];

const GENERAL_BEHAVIOR_HINT_RE =
  /\b(always|never|whenever|when asked|format|style|explain|step by step|concise|brief|verify|double check|cite|source|news|alarm|reminder|avoid repeating|stay quiet|reply in)\b/i;

export function containsPersonalPii(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return PERSONAL_PII_PATTERNS.some((pattern) => pattern.test(clean));
}

export function normalizeUniversalRule(rule: string): string {
  return rule
    .replace(/^\[(PERMANENT|ADVICE|CHAT_LEARNED|UNIVERSAL)\]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export function classifyLearningScope(
  text: string,
  hint?: "universal" | "personal",
): "universal" | "personal" {
  const clean = normalizeUniversalRule(text);
  if (clean.length < 8) return "personal";
  if (containsPersonalPii(clean)) return "personal";
  if (hint === "universal") return "universal";
  if (
    GENERAL_BEHAVIOR_HINT_RE.test(clean) &&
    !/\b(i|me|my|mine|we|our|today|tomorrow|at\s+\d)\b/i.test(clean)
  ) {
    return "universal";
  }
  return "personal";
}

export function isVisibleMemoryTag(tag: MemoryTag): boolean {
  return tag !== "UNIVERSAL";
}
