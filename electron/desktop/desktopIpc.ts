import { isTrustedVisionOrigin } from "../vision/visionPermissions";
import { sanitizeDesktopCallbackUrl } from "./desktopProtocol";
import {
  BUDDYX_DEEP_LINK_SCHEME,
  DESKTOP_IPC_CHANNELS,
  type DesktopBrowserWindowLike,
  type DesktopIpcInvokeEventLike,
  type DesktopIpcMainLike,
  type DesktopShellLike,
} from "./desktopTypes";

export function validateExternalAuthLaunchUrl(
  rawUrl: unknown,
  trustedOrigins: readonly string[],
  loopbackCallbackUrl?: string | null,
): string | null {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  if (!isTrustedVisionOrigin(parsed.origin, trustedOrigins)) {
    return null;
  }
  if (parsed.pathname !== "/auth") {
    return null;
  }

  if (loopbackCallbackUrl) {
    parsed.searchParams.set("desktop_callback", loopbackCallbackUrl);
  }
  parsed.searchParams.set("desktop_redirect", `${BUDDYX_DEEP_LINK_SCHEME}://auth`);
  parsed.searchParams.set("start_auth", "1");
  parsed.searchParams.set("prompt", "select_account");
  return parsed.toString();
}

export function validateExternalBrowserUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol === "https:") return parsed.toString();
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
  ) {
    return parsed.toString();
  }
  return null;
}

export interface RegisterDesktopAuthHostParams {
  ipcMain: DesktopIpcMainLike;
  shell: DesktopShellLike;
  getHostWindow: () => DesktopBrowserWindowLike | null | undefined;
  trustedOrigins: readonly string[];
  getLoopbackCallbackUrl?: () => string | null;
}

export interface DesktopAuthHostController {
  dispatchCallbackUrl: (rawUrl: string) => boolean;
  dispose: () => void;
}

export function registerDesktopAuthHost(
  params: RegisterDesktopAuthHostParams,
): DesktopAuthHostController {
  const { ipcMain, shell, getHostWindow, trustedOrigins, getLoopbackCallbackUrl } = params;
  let rendererReady = false;
  const pendingCallbacks: string[] = [];

  const isAuthorizedSender = (event: DesktopIpcInvokeEventLike): boolean => {
    const win = getHostWindow();
    const expectedId = win?.webContents?.id;
    const senderId = event.sender?.id;
    if (expectedId !== undefined && senderId !== expectedId) {
      return false;
    }
    const senderUrl = event.senderFrame?.url ?? event.sender?.getURL?.();
    return isTrustedVisionOrigin(senderUrl, trustedOrigins);
  };

  const focusWindow = (win: DesktopBrowserWindowLike) => {
    if (win.isMinimized?.()) win.restore?.();
    win.show?.();
    win.focus?.();
  };

  const flushPending = () => {
    if (!rendererReady) return;
    const win = getHostWindow();
    if (!win || win.isDestroyed?.() || !win.webContents) return;
    while (pendingCallbacks.length > 0) {
      const nextUrl = pendingCallbacks.shift();
      if (nextUrl) {
        win.webContents.send(DESKTOP_IPC_CHANNELS.authCallback, nextUrl);
      }
    }
  };

  ipcMain.handle(DESKTOP_IPC_CHANNELS.openExternalAuth, async (event, rawUrl) => {
    if (!isAuthorizedSender(event)) return false;
    const validatedUrl = validateExternalAuthLaunchUrl(
      rawUrl,
      trustedOrigins,
      getLoopbackCallbackUrl?.() ?? null,
    );
    if (!validatedUrl) return false;
    await shell.openExternal(validatedUrl);
    return true;
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.openExternalUrl, async (event, rawUrl) => {
    if (!isAuthorizedSender(event)) return false;
    const validatedUrl = validateExternalBrowserUrl(rawUrl);
    if (!validatedUrl) return false;
    await shell.openExternal(validatedUrl);
    return true;
  });

  ipcMain.on?.(DESKTOP_IPC_CHANNELS.rendererReady, (event) => {
    if (!isAuthorizedSender(event)) return;
    rendererReady = true;
    flushPending();
  });

  return {
    dispatchCallbackUrl: (rawUrl: string) => {
      const sanitized = sanitizeDesktopCallbackUrl(rawUrl);
      if (!sanitized) return false;
      const win = getHostWindow();
      if (win && !win.isDestroyed?.()) {
        focusWindow(win);
      }
      if (!rendererReady || !win || win.isDestroyed?.() || !win.webContents) {
        pendingCallbacks.push(sanitized);
        return true;
      }
      win.webContents.send(DESKTOP_IPC_CHANNELS.authCallback, sanitized);
      return true;
    },
    dispose: () => {
      rendererReady = false;
      pendingCallbacks.length = 0;
      ipcMain.removeHandler?.(DESKTOP_IPC_CHANNELS.openExternalAuth);
      ipcMain.removeHandler?.(DESKTOP_IPC_CHANNELS.openExternalUrl);
      ipcMain.removeAllListeners?.(DESKTOP_IPC_CHANNELS.rendererReady);
    },
  };
}
