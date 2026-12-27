export const DESKTOP_CALLBACK_KEY = "buddyxbrain_desktop_callback";
export const DESKTOP_REDIRECT_KEY = "buddyxbrain_desktop_redirect";
export const DEFAULT_DESKTOP_CALLBACK = "http://127.0.0.1:43821/callback";

export interface DesktopBridge {
  isDesktopApp?: boolean;
  openExternalAuth?: (url?: string) => void;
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

export function getDesktopBridge(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { desktopBridge?: DesktopBridge }).desktopBridge;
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

export function captureDesktopAuthParams(search: string, bridge?: DesktopBridge): void {
  if (typeof window === "undefined") return;
  try {
    const params = new URLSearchParams(search);
    const cb = params.get("desktop_callback");
    if (isAllowedDesktopTarget(cb)) {
      window.localStorage.setItem(DESKTOP_CALLBACK_KEY, cb);
      window.sessionStorage.setItem(DESKTOP_CALLBACK_KEY, cb);
    }
    const red = params.get("desktop_redirect");
    const targetRedirect = isAllowedDesktopTarget(red)
      ? red
      : bridge?.isDesktopApp
        ? "buddyxbrain://auth"
        : null;
    if (targetRedirect) {
      window.localStorage.setItem(DESKTOP_REDIRECT_KEY, targetRedirect);
      window.sessionStorage.setItem(DESKTOP_REDIRECT_KEY, targetRedirect);
    }
  } catch {
    // ignore storage failures
  }
}

export function readStoredDesktopTargets(): { callback: string | null; redirect: string | null } {
  if (typeof window === "undefined") return { callback: null, redirect: null };
  try {
    const rawCb =
      window.localStorage.getItem(DESKTOP_CALLBACK_KEY) ||
      window.sessionStorage.getItem(DESKTOP_CALLBACK_KEY);
    const rawRed =
      window.localStorage.getItem(DESKTOP_REDIRECT_KEY) ||
      window.sessionStorage.getItem(DESKTOP_REDIRECT_KEY);
    return {
      callback: isAllowedDesktopTarget(rawCb) ? rawCb : null,
      redirect: isAllowedDesktopTarget(rawRed) ? rawRed : null,
    };
  } catch {
    return { callback: null, redirect: null };
  }
}

export function clearStoredDesktopTargets(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DESKTOP_CALLBACK_KEY);
    window.sessionStorage.removeItem(DESKTOP_CALLBACK_KEY);
    window.localStorage.removeItem(DESKTOP_REDIRECT_KEY);
    window.sessionStorage.removeItem(DESKTOP_REDIRECT_KEY);
  } catch {
    // ignore storage failures
  }
}

export function buildDesktopCallbackUrl(
  baseTarget: string,
  session: { access_token: string; refresh_token: string },
  next = "/chat",
): string {
  const url = new URL(baseTarget);
  url.searchParams.set("access_token", session.access_token);
  url.searchParams.set("refresh_token", session.refresh_token);
  url.searchParams.set("next", next);
  return url.toString();
}

export function buildExternalAuthStartUrl(
  origin: string,
  callbackUrl = DEFAULT_DESKTOP_CALLBACK,
): string {
  const url = new URL("/auth", origin);
  url.searchParams.set("desktop_callback", callbackUrl);
  url.searchParams.set("start_auth", "1");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export function shouldForceAccountSelect(search: string): boolean {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  return params.get("prompt") === "select_account" || params.get("start_auth") === "1";
}

export function extractAuthTokensFromUrl(
  urlOrSearch: string,
  hash = "",
): { accessToken: string | null; refreshToken: string; next: string | null } {
  let searchParams: URLSearchParams;
  let hashParams: URLSearchParams;

  if (urlOrSearch.includes("://")) {
    try {
      const parsed = new URL(urlOrSearch);
      searchParams = parsed.searchParams;
      hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
    } catch {
      return { accessToken: null, refreshToken: "", next: null };
    }
  } else {
    searchParams = new URLSearchParams(urlOrSearch.replace(/^\?/, ""));
    hashParams = new URLSearchParams(hash.replace(/^#/, ""));
  }

  const accessToken =
    searchParams.get("access_token") ||
    hashParams.get("access_token") ||
    searchParams.get("token") ||
    searchParams.get("auth_token");
  const refreshToken = searchParams.get("refresh_token") || hashParams.get("refresh_token") || "";
  const next = searchParams.get("next") || hashParams.get("next");

  return { accessToken, refreshToken, next };
}

export function stripAuthTokensFromSearch(search: string): string {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  for (const key of [
    "access_token",
    "refresh_token",
    "token",
    "auth_token",
    "next",
    "desktop_callback",
    "desktop_redirect",
    "start_auth",
    "prompt",
  ]) {
    params.delete(key);
  }
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}
