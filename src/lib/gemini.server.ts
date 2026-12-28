import { GoogleGenAI } from "@google/genai";

function apiKey(): string {
  return process.env["GEMINI_API_KEY"]?.trim() || process.env["API_KEY"]?.trim() || "";
}

export function requireGeminiApiKey(): string {
  const key = apiKey();
  if (!key) {
    throw new Error("GEMINI_API_KEY is missing from the server environment.");
  }
  return key;
}

let _ai: GoogleGenAI | undefined;
let _aiKey: string | undefined;
export function getGeminiClient(): GoogleGenAI {
  const key = requireGeminiApiKey();
  if (!_ai || _aiKey !== key) {
    _ai = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    _aiKey = key;
  }
  return _ai;
}

// Live API (BidiGenerateContent) & TTS models require v1beta on @google/genai >= 3.0.0.
let _liveAi: GoogleGenAI | undefined;
let _liveAiKey: string | undefined;
export function getGeminiLiveClient(): GoogleGenAI {
  const key = requireGeminiApiKey();
  if (!_liveAi || _liveAiKey !== key) {
    _liveAi = new GoogleGenAI({
      apiKey: key,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    _liveAiKey = key;
  }
  return _liveAi;
}

let _ttsAi: GoogleGenAI | undefined;
let _ttsAiKey: string | undefined;
export function getGeminiTtsClient(): GoogleGenAI {
  const key = requireGeminiApiKey();
  if (!_ttsAi || _ttsAiKey !== key) {
    _ttsAi = new GoogleGenAI({
      apiKey: key,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    _ttsAiKey = key;
  }
  return _ttsAi;
}

export function extractErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  if (typeof candidate.status === "number") return candidate.status;
  if (typeof candidate.statusCode === "number") return candidate.statusCode;
  if (typeof candidate.code === "number") return candidate.code;
  return undefined;
}

export function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return "";
}

export function isRateLimitError(error: unknown): boolean {
  const status = extractErrorStatus(error);
  const message = extractErrorMessage(error);
  return (
    status === 429 ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes("429") ||
    /rate.?limit|quota/i.test(message)
  );
}

let googleSearchCooldownUntil = 0;

export function isGoogleSearchOnCooldown(): boolean {
  return Date.now() < googleSearchCooldownUntil;
}

export function markGoogleSearchRateLimited(durationMs = 5 * 60_000): void {
  googleSearchCooldownUntil = Date.now() + durationMs;
}

const modelCooldowns = new Map<string, number>();

export function isModelOnCooldown(model: string): boolean {
  const until = modelCooldowns.get(model) ?? 0;
  if (until <= Date.now()) {
    modelCooldowns.delete(model);
    return false;
  }
  return true;
}

export function markModelCooldown(model: string, durationMs = 60_000): void {
  modelCooldowns.set(model, Date.now() + durationMs);
}

export function cooldownDurationForError(error: unknown): number {
  const status = extractErrorStatus(error);
  const message = extractErrorMessage(error);
  if (isRateLimitError(error)) return 2 * 60_000;
  if (status === 404 || /not found|no longer available/i.test(message)) return 10 * 60_000;
  if (status === 503 || status === 502 || status === 504 || /timeout|high demand/i.test(message)) {
    return 45_000;
  }
  return 20_000;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label = "Gemini request",
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function isRetryableGeminiError(error: unknown): boolean {
  const status = extractErrorStatus(error);
  const message = extractErrorMessage(error);
  return (
    isRateLimitError(error) ||
    status === 503 ||
    status === 502 ||
    status === 504 ||
    message.includes("UNAVAILABLE") ||
    /overloaded|temporarily unavailable/i.test(message)
  );
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  options: { maxRetries?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 900;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !isRetryableGeminiError(error)) {
        throw error;
      }
      const jitter = Math.floor(Math.random() * 350);
      const delayMs = baseDelayMs * 2 ** attempt + jitter;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}
