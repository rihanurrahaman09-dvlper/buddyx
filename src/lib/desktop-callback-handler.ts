import {
  DEFAULT_DESKTOP_REDIRECT,
  buildDesktopCallbackUrl,
  buildDesktopErrorCallbackUrl,
  extractDesktopAuthCallback,
  isAllowedDesktopTarget,
  sanitizeInternalNextPath,
  stripAuthParamsFromCurrentUrl,
  validateAndConsumeDesktopAuthState,
} from "./desktop-auth";
import {
  getCurrentFirebaseUser,
  getFriendlyFirebaseAuthError,
  signInWithGoogleCredential,
} from "./firebase-auth";
import { sanitizeUserErrorMessage } from "./user-messages";

export interface DesktopHandoffUrls {
  deepLinkUrl: string;
  localCallbackUrl: string | null;
  errorDeepLinkUrl: string;
}

export function buildDesktopHandoffUrls(options: {
  idToken: string | null;
  oauthAccessToken: string | null;
  callbackTarget?: string | null;
  redirectTarget?: string | null;
  state?: string | null;
  next?: string | null;
}): DesktopHandoffUrls {
  const redirectTarget = isAllowedDesktopTarget(options.redirectTarget)
    ? options.redirectTarget
    : DEFAULT_DESKTOP_REDIRECT;
  const callbackTarget = isAllowedDesktopTarget(options.callbackTarget)
    ? options.callbackTarget
    : null;
  const nextPath = sanitizeInternalNextPath(options.next, "/chat");

  const payload = {
    idToken: options.idToken,
    oauthAccessToken: options.oauthAccessToken,
    state: options.state ?? null,
  };

  const deepLinkUrl = buildDesktopCallbackUrl(redirectTarget, payload, nextPath);
  const localCallbackUrl = callbackTarget
    ? buildDesktopCallbackUrl(callbackTarget, payload, nextPath)
    : null;
  const errorDeepLinkUrl = buildDesktopErrorCallbackUrl(redirectTarget, {
    error: "access_denied",
    state: options.state ?? null,
  });

  return {
    deepLinkUrl,
    localCallbackUrl,
    errorDeepLinkUrl,
  };
}

export function deliverDesktopAuthResult(urls: DesktopHandoffUrls): void {
  if (typeof window === "undefined") return;
  if (urls.localCallbackUrl && typeof fetch === "function") {
    void fetch(urls.localCallbackUrl, {
      mode: "no-cors",
      keepalive: true,
    }).catch(() => {});
  }
  try {
    window.location.assign(urls.deepLinkUrl);
  } catch {
    // User can still click the explicit deep-link button rendered on screen
  }
}

export type DesktopCallbackCompletionResult =
  | { status: "ignored"; reason?: string }
  | { status: "authenticated"; nextPath: string }
  | {
      status: "error";
      reason?: string;
      message: string;
    };

export function mapDesktopErrorToFriendlyMessage(
  errorCode: string,
  description?: string | null,
): string {
  const normalized = errorCode.trim().toLowerCase();
  switch (normalized) {
    case "access_denied":
    case "cancelled":
    case "user_cancelled":
    case "redirect_cancelled":
      return "Google sign-in was cancelled before finishing. You can try again whenever you're ready.";
    case "expired":
    case "session_expired":
      return "Your Google sign-in session expired before returning to BuddyX. Please try again.";
    case "state_mismatch":
    case "invalid_state":
      return "We could not verify this sign-in session. Please start Google sign-in again.";
    case "replayed":
      return "This sign-in link has already been used. Please start Google sign-in again.";
    case "timeout":
      return "Google sign-in timed out before returning to BuddyX. Please try again.";
    default:
      return description?.trim()
        ? sanitizeUserErrorMessage(
            description,
            "Google sign-in could not be completed. Please try again.",
          )
        : "Google sign-in could not be completed. Please try again.";
  }
}

const inFlightStateCompletions = new Map<string, Promise<DesktopCallbackCompletionResult>>();

export async function completeElectronDesktopCallback(
  urlOrSearch: string,
  hash = "",
  options?: { nowMs?: number; stripCurrentUrl?: boolean },
): Promise<DesktopCallbackCompletionResult> {
  const extracted = extractDesktopAuthCallback(urlOrSearch, hash);
  const hasPayload = Boolean(
    extracted.idToken || extracted.oauthAccessToken || extracted.accessToken || extracted.error,
  );
  if (!hasPayload) {
    return { status: "ignored" };
  }

  const stateKey = extracted.state?.trim() || null;
  if (stateKey) {
    const existing = inFlightStateCompletions.get(stateKey);
    if (existing) {
      const prior = await existing;
      if (options?.stripCurrentUrl !== false) {
        stripAuthParamsFromCurrentUrl();
      }
      if (prior.status === "authenticated") {
        return { status: "ignored", reason: "already_completed" };
      }
      return prior;
    }
  }

  const runCompletion = async (): Promise<DesktopCallbackCompletionResult> => {
    try {
      if (extracted.error) {
        if (extracted.state) {
          const stateCheck = validateAndConsumeDesktopAuthState(extracted.state, {
            nowMs: options?.nowMs,
          });
          if (!stateCheck.valid && stateCheck.reason === "replayed" && getCurrentFirebaseUser()) {
            return { status: "ignored", reason: "already_completed" };
          }
          if (!stateCheck.valid && stateCheck.reason === "mismatch") {
            return {
              status: "error",
              reason: stateCheck.reason,
              message: stateCheck.message,
            };
          }
        }
        return {
          status: "error",
          reason: extracted.error,
          message: mapDesktopErrorToFriendlyMessage(extracted.error, extracted.errorDescription),
        };
      }

      const stateCheck = validateAndConsumeDesktopAuthState(extracted.state, {
        nowMs: options?.nowMs,
      });
      if (!stateCheck.valid) {
        if (stateCheck.reason === "replayed" && getCurrentFirebaseUser()) {
          return { status: "ignored", reason: "already_completed" };
        }
        return {
          status: "error",
          reason: stateCheck.reason,
          message: stateCheck.message,
        };
      }

      if (!extracted.idToken && !extracted.oauthAccessToken) {
        return {
          status: "error",
          reason: "missing_credential",
          message: "Google sign-in did not return a valid OAuth credential. Please try again.",
        };
      }

      await signInWithGoogleCredential({
        idToken: extracted.idToken,
        accessToken: extracted.oauthAccessToken,
      });

      return {
        status: "authenticated",
        nextPath: sanitizeInternalNextPath(extracted.next, "/chat"),
      };
    } catch (error) {
      return {
        status: "error",
        reason: "firebase_credential_failed",
        message: getFriendlyFirebaseAuthError(error),
      };
    } finally {
      if (options?.stripCurrentUrl !== false) {
        stripAuthParamsFromCurrentUrl();
      }
    }
  };

  const completionPromise = runCompletion();
  if (stateKey) {
    inFlightStateCompletions.set(stateKey, completionPromise);
  }
  try {
    return await completionPromise;
  } finally {
    if (stateKey && inFlightStateCompletions.get(stateKey) === completionPromise) {
      inFlightStateCompletions.delete(stateKey);
    }
  }
}
