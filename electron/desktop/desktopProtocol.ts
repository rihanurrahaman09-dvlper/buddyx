import path from "node:path";
import {
  BUDDYX_DEEP_LINK_SCHEME,
  type DesktopAppLike,
  type DesktopBrowserWindowLike,
} from "./desktopTypes";

const ALLOWED_CALLBACK_KEYS = [
  "id_token",
  "oauth_access_token",
  "access_token",
  "refresh_token",
  "state",
  "next",
  "error",
  "error_description",
] as const;

export function sanitizeDesktopCallbackUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim().replace(/^["']|["']$/g, "");
  if (!trimmed || trimmed.length > 16384) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const isDeepLink = parsed.protocol === `${BUDDYX_DEEP_LINK_SCHEME}:`;
  const isLoopback =
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
    parsed.pathname === "/callback";

  if (!isDeepLink && !isLoopback) {
    return null;
  }

  const filtered = new URLSearchParams();
  const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  for (const key of ALLOWED_CALLBACK_KEYS) {
    const val = hashParams.get(key) ?? parsed.searchParams.get(key);
    if (val !== null && val !== "") {
      filtered.set(key, val);
    }
  }

  const hasPayload = Boolean(
    filtered.get("id_token") ||
    filtered.get("oauth_access_token") ||
    filtered.get("access_token") ||
    filtered.get("error"),
  );
  if (!hasPayload) return null;

  if (isDeepLink) {
    return `${BUDDYX_DEEP_LINK_SCHEME}://auth#${filtered.toString()}`;
  }

  const cleanTarget = new URL(parsed.origin + "/callback");
  cleanTarget.search = filtered.toString();
  return cleanTarget.toString();
}

export function extractDeepLinkFromArgv(
  argv: readonly string[],
  scheme = BUDDYX_DEEP_LINK_SCHEME,
): string | null {
  const prefix = `${scheme.toLowerCase()}://`;
  for (const rawArg of argv) {
    if (typeof rawArg !== "string") continue;
    const unquoted = rawArg.trim().replace(/^["']|["']$/g, "");
    if (unquoted.toLowerCase().startsWith(prefix)) {
      const sanitized = sanitizeDesktopCallbackUrl(unquoted);
      if (sanitized) return sanitized;
    }
  }
  return null;
}

export interface RegisterProtocolClientOptions {
  app: DesktopAppLike;
  scheme?: string;
  execPath?: string;
  appEntryPath?: string;
  defaultApp?: boolean;
  processArgv?: readonly string[];
  getMainWindow: () => DesktopBrowserWindowLike | null | undefined;
  onDeepLinkUrl: (callbackUrl: string) => void;
}

export function registerBuddyxProtocolAndSingleInstance(options: RegisterProtocolClientOptions): {
  acquiredLock: boolean;
  initialDeepLink: string | null;
} {
  const { app, getMainWindow, onDeepLinkUrl } = options;
  const scheme = options.scheme ?? BUDDYX_DEEP_LINK_SCHEME;
  const argv = options.processArgv ?? process.argv;

  const acquiredLock =
    typeof app.requestSingleInstanceLock === "function" ? app.requestSingleInstanceLock() : true;
  if (!acquiredLock) {
    app.quit?.();
    return { acquiredLock: false, initialDeepLink: null };
  }

  const isDefaultApp =
    options.defaultApp ?? Boolean((process as { defaultApp?: boolean }).defaultApp);
  if (isDefaultApp) {
    const entry = options.appEntryPath ?? argv[1];
    if (entry) {
      app.setAsDefaultProtocolClient(scheme, options.execPath ?? process.execPath, [
        path.resolve(entry),
      ]);
    }
  } else {
    app.setAsDefaultProtocolClient(scheme);
  }

  const focusWindow = () => {
    const win = getMainWindow();
    if (!win || win.isDestroyed?.()) return;
    if (win.isMinimized?.()) win.restore?.();
    win.show?.();
    win.focus?.();
  };

  // Windows & Linux deliver deep-link URLs to the running primary instance via argv in `second-instance`.
  app.on?.("second-instance", (_event, commandLineArgv) => {
    focusWindow();
    if (Array.isArray(commandLineArgv)) {
      const deepLink = extractDeepLinkFromArgv(
        commandLineArgv.filter((item): item is string => typeof item === "string"),
        scheme,
      );
      if (deepLink) {
        onDeepLinkUrl(deepLink);
      }
    }
  });

  // macOS delivers deep-link URLs via `open-url`.
  app.on?.("open-url", (event, rawUrl) => {
    if (event && typeof (event as { preventDefault?: () => void }).preventDefault === "function") {
      (event as { preventDefault: () => void }).preventDefault();
    }
    focusWindow();
    if (typeof rawUrl === "string") {
      const sanitized = sanitizeDesktopCallbackUrl(rawUrl);
      if (sanitized) {
        onDeepLinkUrl(sanitized);
      }
    }
  });

  const initialDeepLink = extractDeepLinkFromArgv(argv, scheme);
  return { acquiredLock: true, initialDeepLink };
}
