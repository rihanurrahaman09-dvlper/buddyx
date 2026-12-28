export const DESKTOP_CALLBACK_KEY = "buddyxbrain_desktop_callback";
export const DESKTOP_REDIRECT_KEY = "buddyxbrain_desktop_redirect";
export const DESKTOP_ACTIVE_STATE_KEY = "buddyxbrain_desktop_oauth_state";
export const DESKTOP_STATE_STORE_KEY = "buddyxbrain_desktop_oauth_states";
export const DEFAULT_DESKTOP_CALLBACK = "http://127.0.0.1:43821/callback";
export const DEFAULT_DESKTOP_REDIRECT = "buddyxbrain://auth";
export const DESKTOP_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
export const DESKTOP_AUTH_WAIT_TIMEOUT_MS = 5 * 60 * 1000;

export interface DesktopBridge {
  isDesktopApp?: boolean;
  openExternalAuth?: (url?: string) => boolean | Promise<boolean> | void;
  openExternalUrl?: (url?: string) => boolean | Promise<boolean> | void;
  onAuthCallback?: (cb: (url: string) => void) => (() => void) | void;
  showAlarmPopup?: (alarm: {
    id: string;
    title: string;
    due_at: string;
    mode: "alarm" | "followup";
  }) => void;
  hideAlarmPopup?: () => void;
  isWindowHidden?: () => boolean | Promise<boolean>;
}

export interface PendingDesktopAuthState {
  state: string;
  createdAt: number;
  expiresAt: number;
  consumed: boolean;
  callbackUrl?: string | null;
  redirectUrl?: string | null;
}

export type DesktopStateValidationResult =
  | { valid: true; entry: PendingDesktopAuthState }
  | {
      valid: false;
      reason: "missing" | "mismatch" | "expired" | "replayed";
      message: string;
    };

export type DesktopCallbackTokenPayload =
  | {
      idToken?: string | null;
      oauthAccessToken?: string | null;
      state?: string | null;
    }
  | {
      access_token: string;
      refresh_token: string;
      state?: string | null;
    };

export interface ExtractedDesktopAuthCallback {
  idToken: string | null;
  oauthAccessToken: string | null;
  accessToken: string | null;
  refreshToken: string;
  state: string | null;
  next: string | null;
  error: string | null;
  errorDescription: string | null;
}

const memoryPendingStates = new Map<string, PendingDesktopAuthState>();

export function getDesktopBridge(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { desktopBridge?: DesktopBridge }).desktopBridge;
}

export function isElectronDesktopEnvironment(
  bridge: DesktopBridge | undefined = getDesktopBridge(),
  userAgent: string = typeof navigator !== "undefined" ? navigator.userAgent : "",
): boolean {
  if (bridge?.isDesktopApp) return true;
  if (typeof bridge?.openExternalAuth === "function") return true;
  if (typeof bridge?.openExternalUrl === "function") return true;
  if (typeof bridge?.onAuthCallback === "function") return true;
  if (
    typeof window !== "undefined" &&
    Boolean(
      (window as unknown as { visionBridge?: { isElectronVision?: boolean } }).visionBridge
        ?.isElectronVision,
    )
  ) {
    return true;
  }
  return /\bElectron\//i.test(userAgent);
}

export async function launchExternalBrowserAuth(
  url: string,
  bridge: DesktopBridge | undefined = getDesktopBridge(),
): Promise<boolean> {
  if (typeof bridge?.openExternalAuth === "function") {
    try {
      const result = await bridge.openExternalAuth(url);
      return result !== false;
    } catch {
      return false;
    }
  }
  if (typeof bridge?.openExternalUrl === "function") {
    try {
      const result = await bridge.openExternalUrl(url);
      return result !== false;
    } catch {
      return false;
    }
  }
  return false;
}

export function isAllowedDesktopTarget(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "buddyxbrain:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function sanitizeInternalNextPath(
  raw: string | null | undefined,
  fallback = "/chat",
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return fallback;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return fallback;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return fallback;
  return trimmed;
}

export function generateDesktopOAuthState(): string {
  const cryptoApi = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    const bytes = new Uint8Array(24);
    cryptoApi.getRandomValues(bytes);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    if (typeof btoa === "function") {
      return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  const partA = Math.random().toString(36).slice(2);
  const partB = Math.random().toString(36).slice(2);
  return `${partA}${partB}`.padEnd(24, "0");
}

function readPendingStatesMap(nowMs = Date.now()): Map<string, PendingDesktopAuthState> {
  if (typeof window === "undefined") {
    for (const [key, entry] of memoryPendingStates.entries()) {
      if (nowMs - entry.expiresAt > DESKTOP_OAUTH_STATE_TTL_MS) {
        memoryPendingStates.delete(key);
      }
    }
    return new Map(memoryPendingStates);
  }

  try {
    const raw =
      window.localStorage.getItem(DESKTOP_STATE_STORE_KEY) ||
      window.sessionStorage.getItem(DESKTOP_STATE_STORE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as PendingDesktopAuthState[];
    if (!Array.isArray(parsed)) return new Map();
    const map = new Map<string, PendingDesktopAuthState>();
    for (const entry of parsed) {
      if (!entry || typeof entry.state !== "string" || !entry.state) continue;
      if (nowMs - entry.expiresAt > DESKTOP_OAUTH_STATE_TTL_MS) continue;
      map.set(entry.state, entry);
    }
    return map;
  } catch {
    return new Map(memoryPendingStates);
  }
}

function writePendingStatesMap(map: Map<string, PendingDesktopAuthState>): void {
  const entries = Array.from(map.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 20);

  if (typeof window === "undefined") {
    memoryPendingStates.clear();
    for (const entry of entries) {
      memoryPendingStates.set(entry.state, entry);
    }
    return;
  }

  try {
    const serialized = JSON.stringify(entries);
    window.localStorage.setItem(DESKTOP_STATE_STORE_KEY, serialized);
    window.sessionStorage.setItem(DESKTOP_STATE_STORE_KEY, serialized);
  } catch {
    memoryPendingStates.clear();
    for (const entry of entries) {
      memoryPendingStates.set(entry.state, entry);
    }
  }
}

export function createPendingDesktopAuthState(options?: {
  callbackUrl?: string | null;
  redirectUrl?: string | null;
  ttlMs?: number;
  nowMs?: number;
}): PendingDesktopAuthState {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? DESKTOP_OAUTH_STATE_TTL_MS;
  const entry: PendingDesktopAuthState = {
    state: generateDesktopOAuthState(),
    createdAt: nowMs,
    expiresAt: nowMs + ttlMs,
    consumed: false,
    callbackUrl: isAllowedDesktopTarget(options?.callbackUrl) ? options?.callbackUrl : null,
    redirectUrl: isAllowedDesktopTarget(options?.redirectUrl) ? options?.redirectUrl : null,
  };
  const map = readPendingStatesMap(nowMs);
  map.set(entry.state, entry);
  writePendingStatesMap(map);
  return entry;
}

export function validateAndConsumeDesktopAuthState(
  state: string | null | undefined,
  options?: { nowMs?: number },
): DesktopStateValidationResult {
  if (!state || typeof state !== "string" || !state.trim()) {
    return {
      valid: false,
      reason: "missing",
      message:
        "The sign-in callback is missing its security state. Please start Google sign-in again.",
    };
  }

  const normalized = state.trim();
  const nowMs = options?.nowMs ?? Date.now();
  const map = readPendingStatesMap(nowMs);
  const entry = map.get(normalized);

  if (!entry) {
    return {
      valid: false,
      reason: "mismatch",
      message: "We could not verify this sign-in session. Please start Google sign-in again.",
    };
  }

  if (entry.consumed) {
    return {
      valid: false,
      reason: "replayed",
      message: "This sign-in link has already been used. Please start Google sign-in again.",
    };
  }

  if (nowMs > entry.expiresAt) {
    return {
      valid: false,
      reason: "expired",
      message: "Your Google sign-in session expired before returning to BuddyX. Please try again.",
    };
  }

  const consumedEntry: PendingDesktopAuthState = { ...entry, consumed: true };
  map.set(normalized, consumedEntry);
  writePendingStatesMap(map);
  return { valid: true, entry: consumedEntry };
}

export function clearPendingDesktopAuthState(state?: string): void {
  if (!state) {
    memoryPendingStates.clear();
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(DESKTOP_STATE_STORE_KEY);
        window.sessionStorage.removeItem(DESKTOP_STATE_STORE_KEY);
      } catch {
        // ignore storage errors
      }
    }
    return;
  }

  const map = readPendingStatesMap();
  if (map.delete(state)) {
    writePendingStatesMap(map);
  }
}

export function captureDesktopAuthParams(search: string, bridge?: DesktopBridge): void {
  if (typeof window === "undefined") return;
  try {
    const params = new URLSearchParams(search.replace(/^\?/, ""));
    const cb = params.get("desktop_callback");
    if (isAllowedDesktopTarget(cb)) {
      window.localStorage.setItem(DESKTOP_CALLBACK_KEY, cb);
      window.sessionStorage.setItem(DESKTOP_CALLBACK_KEY, cb);
    }
    const red = params.get("desktop_redirect");
    const targetRedirect = isAllowedDesktopTarget(red)
      ? red
      : bridge?.isDesktopApp
        ? DEFAULT_DESKTOP_REDIRECT
        : null;
    if (targetRedirect) {
      window.localStorage.setItem(DESKTOP_REDIRECT_KEY, targetRedirect);
      window.sessionStorage.setItem(DESKTOP_REDIRECT_KEY, targetRedirect);
    }
    const state = params.get("state");
    if (state && state.trim() && !params.get("id_token") && !params.get("error")) {
      const trimmedState = state.trim();
      window.localStorage.setItem(DESKTOP_ACTIVE_STATE_KEY, trimmedState);
      window.sessionStorage.setItem(DESKTOP_ACTIVE_STATE_KEY, trimmedState);
    }
  } catch {
    // ignore storage failures
  }
}

export function readStoredDesktopTargets(): {
  callback: string | null;
  redirect: string | null;
  state: string | null;
} {
  if (typeof window === "undefined") return { callback: null, redirect: null, state: null };
  try {
    const rawCb =
      window.sessionStorage.getItem(DESKTOP_CALLBACK_KEY) ||
      window.localStorage.getItem(DESKTOP_CALLBACK_KEY);
    const rawRed =
      window.sessionStorage.getItem(DESKTOP_REDIRECT_KEY) ||
      window.localStorage.getItem(DESKTOP_REDIRECT_KEY);
    const rawState =
      window.sessionStorage.getItem(DESKTOP_ACTIVE_STATE_KEY) ||
      window.localStorage.getItem(DESKTOP_ACTIVE_STATE_KEY);
    return {
      callback: isAllowedDesktopTarget(rawCb) ? rawCb : null,
      redirect: isAllowedDesktopTarget(rawRed) ? rawRed : null,
      state: rawState && rawState.trim() ? rawState.trim() : null,
    };
  } catch {
    return { callback: null, redirect: null, state: null };
  }
}

export function clearStoredDesktopTargets(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DESKTOP_CALLBACK_KEY);
    window.sessionStorage.removeItem(DESKTOP_CALLBACK_KEY);
    window.localStorage.removeItem(DESKTOP_REDIRECT_KEY);
    window.sessionStorage.removeItem(DESKTOP_REDIRECT_KEY);
    window.localStorage.removeItem(DESKTOP_ACTIVE_STATE_KEY);
    window.sessionStorage.removeItem(DESKTOP_ACTIVE_STATE_KEY);
  } catch {
    // ignore storage failures
  }
}

export function buildDesktopCallbackUrl(
  baseTarget: string,
  session: DesktopCallbackTokenPayload,
  next = "/chat",
): string {
  if (!isAllowedDesktopTarget(baseTarget)) {
    throw new Error("Disallowed desktop callback target");
  }
  const url = new URL(baseTarget);
  const params = new URLSearchParams();
  if ("idToken" in session || "oauthAccessToken" in session) {
    if (session.idToken) {
      params.set("id_token", session.idToken);
    }
    if (session.oauthAccessToken) {
      params.set("oauth_access_token", session.oauthAccessToken);
    }
  } else {
    params.set("access_token", session.access_token);
    params.set("refresh_token", session.refresh_token);
  }
  if (session.state) {
    params.set("state", session.state);
  }
  params.set("next", sanitizeInternalNextPath(next));

  if (url.protocol === "buddyxbrain:") {
    url.search = "";
    url.hash = params.toString();
  } else {
    url.hash = "";
    url.search = params.toString();
  }
  return url.toString();
}

export function buildDesktopErrorCallbackUrl(
  baseTarget: string,
  details: { error: string; errorDescription?: string | null; state?: string | null },
): string {
  if (!isAllowedDesktopTarget(baseTarget)) {
    throw new Error("Disallowed desktop callback target");
  }
  const url = new URL(baseTarget);
  const params = new URLSearchParams();
  params.set("error", details.error);
  if (details.errorDescription) {
    params.set("error_description", details.errorDescription);
  }
  if (details.state) {
    params.set("state", details.state);
  }

  if (url.protocol === "buddyxbrain:") {
    url.search = "";
    url.hash = params.toString();
  } else {
    url.hash = "";
    url.search = params.toString();
  }
  return url.toString();
}

export function buildExternalAuthStartUrl(
  origin: string,
  callbackOrOptions:
    | string
    | {
        callbackUrl?: string | null;
        redirectUrl?: string | null;
        state?: string | null;
        next?: string | null;
      } = DEFAULT_DESKTOP_CALLBACK,
): string {
  const options =
    typeof callbackOrOptions === "string" ? { callbackUrl: callbackOrOptions } : callbackOrOptions;
  const callbackUrl = isAllowedDesktopTarget(options.callbackUrl)
    ? options.callbackUrl
    : DEFAULT_DESKTOP_CALLBACK;
  const redirectUrl = isAllowedDesktopTarget(options.redirectUrl)
    ? options.redirectUrl
    : DEFAULT_DESKTOP_REDIRECT;

  const url = new URL("/auth", origin);
  url.searchParams.set("desktop_callback", callbackUrl);
  url.searchParams.set("desktop_redirect", redirectUrl);
  url.searchParams.set("start_auth", "1");
  url.searchParams.set("prompt", "select_account");
  if (options.state) {
    url.searchParams.set("state", options.state);
  }
  if (options.next) {
    url.searchParams.set("next", sanitizeInternalNextPath(options.next));
  }
  return url.toString();
}

export function shouldForceAccountSelect(search: string): boolean {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  return params.get("prompt") === "select_account" || params.get("start_auth") === "1";
}

function parseUrlParamsPair(
  urlOrSearch: string,
  hash = "",
): { searchParams: URLSearchParams; hashParams: URLSearchParams } | null {
  if (urlOrSearch.includes("://")) {
    try {
      const parsed = new URL(urlOrSearch);
      return {
        searchParams: parsed.searchParams,
        hashParams: new URLSearchParams(parsed.hash.replace(/^#/, "")),
      };
    } catch {
      return null;
    }
  }
  return {
    searchParams: new URLSearchParams(urlOrSearch.replace(/^\?/, "")),
    hashParams: new URLSearchParams(hash.replace(/^#/, "")),
  };
}

export function extractDesktopAuthCallback(
  urlOrSearch: string,
  hash = "",
): ExtractedDesktopAuthCallback {
  const pair = parseUrlParamsPair(urlOrSearch, hash);
  if (!pair) {
    return {
      idToken: null,
      oauthAccessToken: null,
      accessToken: null,
      refreshToken: "",
      state: null,
      next: null,
      error: null,
      errorDescription: null,
    };
  }

  const { searchParams, hashParams } = pair;
  const getParam = (key: string) => hashParams.get(key) || searchParams.get(key);
  const rawNext = getParam("next");

  return {
    idToken: getParam("id_token"),
    oauthAccessToken: getParam("oauth_access_token"),
    accessToken: getParam("access_token") || getParam("token") || getParam("auth_token"),
    refreshToken: getParam("refresh_token") || "",
    state: getParam("state"),
    next: rawNext ? sanitizeInternalNextPath(rawNext) : null,
    error: getParam("error"),
    errorDescription: getParam("error_description"),
  };
}

export function extractAuthTokensFromUrl(
  urlOrSearch: string,
  hash = "",
): { accessToken: string | null; refreshToken: string; next: string | null } {
  const extracted = extractDesktopAuthCallback(urlOrSearch, hash);
  return {
    accessToken: extracted.accessToken,
    refreshToken: extracted.refreshToken,
    next: extracted.next,
  };
}

const SENSITIVE_AUTH_PARAMS = [
  "id_token",
  "oauth_access_token",
  "access_token",
  "refresh_token",
  "token",
  "auth_token",
  "state",
  "error",
  "error_description",
  "next",
  "desktop_callback",
  "desktop_redirect",
  "start_auth",
  "prompt",
] as const;

export function stripAuthTokensFromSearch(search: string): string {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  for (const key of SENSITIVE_AUTH_PARAMS) {
    params.delete(key);
  }
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

export function stripAuthTokensFromHash(hash: string): string {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  for (const key of SENSITIVE_AUTH_PARAMS) {
    params.delete(key);
  }
  const rest = params.toString();
  return rest ? `#${rest}` : "";
}

export function stripAuthParamsFromCurrentUrl(): void {
  if (typeof window === "undefined") return;
  try {
    const cleanSearch = stripAuthTokensFromSearch(window.location.search);
    const cleanHash = stripAuthTokensFromHash(window.location.hash);
    const cleanUrl = `${window.location.pathname}${cleanSearch}${cleanHash}`;
    window.history.replaceState(window.history.state, "", cleanUrl);
  } catch {
    // ignore history errors
  }
}
