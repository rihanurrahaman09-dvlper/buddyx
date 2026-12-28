const SECRET_PATTERNS: RegExp[] = [
  /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
  /\bsk-[0-9A-Za-z\-_]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\beyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\b/g,
];

const ENV_OR_INTERNAL_NAME_RE =
  /\b(?:GEMINI_API_KEY|API_KEY|VITE_FIREBASE_[A-Z_]*|FIREBASE_[A-Z_]+|VITE_SUPABASE_[A-Z_]*|SUPABASE_[A-Z_]+|GOOGLE_APPLICATION_CREDENTIALS|process\.env|import\.meta\.env)\b|\/firestore\.rules\b|firebase-applet-config\.json|buddyx-e63c9|ai-studio-buddyxbrainstudi/i;

const RAW_JSON_OR_STACK_RE =
  /^\s*[[{][\s\S]*[\]}]\s*$|\{\s*"(?:error|operationType|authInfo|status|code|message|details)"\s*:|\n\s+at\s+\S+\s*\(|"stack"\s*:/i;

const RAW_SDK_OR_HTTP_RE =
  /\b(?:Firebase:\s*Error|Firestore request failed with HTTP|FirestoreServerError|PERMISSION_DENIED|UNAUTHENTICATED|RESOURCE_EXHAUSTED|INVALID_ARGUMENT|FAILED_PRECONDITION|DEADLINE_EXCEEDED|API_KEY_INVALID|auth\/[a-z0-9-]+|firestore\/[a-z0-9-]+|pgrst\d*|row-level security|ECONNREFUSED|ENOTFOUND|ERR_CONNECTION_|TypeError:\s*Failed to fetch|SyntaxError:|ReferenceError:|DOMException:|InvalidCharacterError|QuotaExceededError|NotFoundError:|SecurityError:|AbortError:|http\s+[45]\d\d|status(?:\s+code)?\s*[:=]?\s*[45]\d\d|missing\s+firestore\s+permissions|settings\s*>\s*secrets|server\s+environment\s+secrets)\b/i;

/**
 * Redacts API keys, bearer tokens, and JWTs before writing diagnostics to server logs.
 */
export function redactSecretsForLog(input: unknown): string {
  const raw =
    input instanceof Error
      ? `${input.name}: ${input.message}`
      : typeof input === "string"
        ? input
        : typeof input === "number" || typeof input === "boolean"
          ? String(input)
          : "Unexpected error";
  let cleaned = raw;
  for (const pattern of SECRET_PATTERNS) {
    cleaned = cleaned.replace(pattern, "[REDACTED]");
  }
  return cleaned.slice(0, 600);
}

/**
 * Detects whether a message contains raw JSON payloads, stack traces,
 * internal environment variable names, secrets, or SDK/HTTP error strings
 * that must never be displayed directly to end users.
 */
export function isTechnicalErrorText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.length > 260) return true;
  if (
    SECRET_PATTERNS.some((p) => {
      p.lastIndex = 0;
      return p.test(trimmed);
    })
  ) {
    return true;
  }
  if (ENV_OR_INTERNAL_NAME_RE.test(trimmed)) return true;
  if (RAW_JSON_OR_STACK_RE.test(trimmed)) return true;
  if (RAW_SDK_OR_HTTP_RE.test(trimmed)) return true;
  if (trimmed.includes("{") && trimmed.includes("}") && trimmed.includes(":")) return true;
  return false;
}

/**
 * Converts unknown errors or raw server/SDK strings into concise,
 * user-friendly copy without exposing JSON payloads, secrets, or config internals.
 */
export function sanitizeUserErrorMessage(
  input: unknown,
  fallback = "Something went wrong. Please try again.",
): string {
  const raw =
    typeof input === "string"
      ? input.trim()
      : input instanceof Error
        ? input.message.trim()
        : input &&
            typeof input === "object" &&
            "message" in input &&
            typeof (input as { message?: unknown }).message === "string"
          ? (input as { message: string }).message.trim()
          : "";

  if (!raw) return fallback;

  if (/GEMINI_API_KEY is missing|not configured yet/i.test(raw)) {
    return "This service is not configured yet. Please try again later.";
  }
  if (/API_KEY_INVALID|api key expired|api key not valid/i.test(raw)) {
    return "The service connection could not be verified. Please try again later.";
  }
  if (/missing\s+firestore\s+permissions|PERMISSION_DENIED/i.test(raw)) {
    return "You do not have permission to complete this action right now. Please refresh or sign in again.";
  }
  if (/UNAUTHENTICATED|auth\/id-token-expired|jwt expired|invalid jwt|token.*expired/i.test(raw)) {
    return "Your session expired. Please sign in again.";
  }
  if (/QuotaExceededError/i.test(raw)) {
    return "Browser storage is full. Free up some space and try again.";
  }
  if (/RESOURCE_EXHAUSTED|rate.?limit|quota/i.test(raw)) {
    return "BuddyX is busy right now. Please wait a moment and try again.";
  }
  if (/Failed to fetch|NetworkError|network-request-failed|ECONNREFUSED|ENOTFOUND/i.test(raw)) {
    return "Could not connect right now. Check your internet connection and try again.";
  }
  if (/timed?\s*out/i.test(raw)) {
    return "That took too long to respond. Please try again.";
  }

  if (isTechnicalErrorText(raw)) {
    return fallback;
  }

  return raw;
}
