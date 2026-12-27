export const DEFAULT_WAKE_PHRASE = "Hey BuddyX";
export const WAKE_PHRASE_STORAGE_KEY = "buddyx:wake-phrase";
export const WAKE_CONSENT_STORAGE_KEY = "buddyx:wake-consented";

const MIC_FALLBACK_SPEECH_ERRORS = new Set([
  "network",
  "service-not-allowed",
  "not-available",
  "language-not-supported",
  "audio-capture",
]);

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeWakePhrase(customPhrase?: string | null): string {
  const clean = (customPhrase ?? "").trim();
  return clean.length >= 2 ? clean.slice(0, 40) : DEFAULT_WAKE_PHRASE;
}

export function readStoredWakePhrase(): string {
  if (typeof window === "undefined") return DEFAULT_WAKE_PHRASE;
  try {
    return normalizeWakePhrase(window.localStorage.getItem(WAKE_PHRASE_STORAGE_KEY));
  } catch {
    return DEFAULT_WAKE_PHRASE;
  }
}

export function writeStoredWakePhrase(phrase: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WAKE_PHRASE_STORAGE_KEY, normalizeWakePhrase(phrase));
  } catch {
    // ignore storage errors
  }
}

export function readStoredWakeConsent(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(WAKE_CONSENT_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeStoredWakeConsent(consented: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WAKE_CONSENT_STORAGE_KEY, consented ? "true" : "false");
  } catch {
    // ignore storage errors
  }
}

export function shouldFallbackToMicWake(errorCode?: string | null): boolean {
  if (!errorCode) return false;
  return MIC_FALLBACK_SPEECH_ERRORS.has(errorCode.trim().toLowerCase());
}

export function matchesWakePhrase(text: string, customPhrase?: string | null): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const target = normalizeWakePhrase(customPhrase);
  const isDefault = /^(?:hey[\s,.-]*)?buddy(?:[\s-]*x)?$/i.test(target);
  if (isDefault) {
    // Strict default matching: only intentional "Hey BuddyX" / "Hey Buddy" / "BuddyX" phrases.
    // Rejects casual speech ("a body", "ok buddy", "hi buddy", "he buddy", "body eggs", etc.).
    const heyBuddyX =
      /(?:^|\s)hey[\s,.-]+(?:buddy|badi)(?:[\s,'’.-]*(?:x|ex|eks))?(?=$|[\s,.!?])/i.test(trimmed);
    const greetingWithExplicitX =
      /(?:^|\s)(?:hi|ok|okay|hello)[\s,.-]+(?:buddy|badi)[\s,'’.-]*(?:x|ex|eks)(?=$|[\s,.!?])/i.test(
        trimmed,
      );
    const buddyXOnly = /(?:^|\s)(?:buddy|badi)[\s,'’.-]*(?:x|ex|eks)(?=$|[\s,.!?])/i.test(trimmed);
    const merged = /(?:^|\s)(?:hey[\s,.-]*)?(?:buddyx|buddex|buddix|badiex)(?=$|[\s,.!?])/i.test(
      trimmed,
    );
    return heyBuddyX || greetingWithExplicitX || buddyXOnly || merged;
  }
  const tokens = target.split(/\s+/).filter(Boolean).map(escapeRegExp);
  if (!tokens.length) return false;
  const pattern = new RegExp(`(?:^|\\s)${tokens.join("[\\s,.-]+")}(?=$|[\\s,.!?])`, "i");
  return pattern.test(trimmed);
}

export function buildWakeActivationGreeting(userName?: string | null): string {
  const clean = (userName ?? "").trim();
  if (!clean || clean.toLowerCase() === "friend") {
    return "I'm active!";
  }
  return `Hello ${clean}, I'm active!`;
}

export function voiceUsage(seconds: number) {
  return Math.max(15, seconds);
}
