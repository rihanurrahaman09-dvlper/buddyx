import {
  BUDDYX_DEEP_LINK_SCHEME,
  DESKTOP_IPC_CHANNELS,
  type DesktopBridgeClientApi,
  type DesktopContextBridgeLike,
  type DesktopIpcRendererLike,
} from "./desktopTypes";

export function isAllowedPreloadCallbackUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === `${BUDDYX_DEEP_LINK_SCHEME}:`) return true;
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

/**
 * Exposes `window.desktopBridge` via Electron `contextBridge` with strict least-privilege:
 * - No raw `ipcRenderer`
 * - No arbitrary IPC channels
 * - Strictly typed auth launch + deep-link/loopback callback subscription
 */
export function createDesktopPreloadBridge(
  contextBridge: DesktopContextBridgeLike,
  ipcRenderer: DesktopIpcRendererLike,
): DesktopBridgeClientApi {
  const bridge: DesktopBridgeClientApi = {
    isDesktopApp: true,
    openExternalAuth: async (url?: string) => {
      if (typeof url !== "string" || !url.trim()) return false;
      return Boolean(await ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.openExternalAuth, url));
    },
    openExternalUrl: async (url?: string) => {
      if (typeof url !== "string" || !url.trim()) return false;
      return Boolean(await ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.openExternalUrl, url));
    },
    onAuthCallback: (cb: (url: string) => void) => {
      if (typeof cb !== "function") {
        return () => {};
      }
      const listener = (_event: unknown, payload: unknown) => {
        if (isAllowedPreloadCallbackUrl(payload)) {
          cb(payload);
        }
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.authCallback, listener);
      ipcRenderer.send?.(DESKTOP_IPC_CHANNELS.rendererReady);
      return () => {
        ipcRenderer.removeListener(DESKTOP_IPC_CHANNELS.authCallback, listener);
      };
    },
  };

  contextBridge.exposeInMainWorld("desktopBridge", Object.freeze(bridge));
  return bridge;
}
