export const BUDDYX_DEEP_LINK_SCHEME = "buddyxbrain";
export const DEFAULT_LOOPBACK_HOST = "127.0.0.1";
export const DEFAULT_LOOPBACK_PORT = 43821;
export const DEFAULT_LOOPBACK_PATH = "/callback";

export const DESKTOP_IPC_CHANNELS = {
  openExternalAuth: "buddyx:desktop-open-external-auth",
  openExternalUrl: "buddyx:desktop-open-external-url",
  rendererReady: "buddyx:desktop-auth-renderer-ready",
  authCallback: "buddyx:desktop-auth-callback",
} as const;

export interface DesktopBridgeClientApi {
  readonly isDesktopApp: true;
  openExternalAuth: (url?: string) => Promise<boolean>;
  openExternalUrl: (url?: string) => Promise<boolean>;
  onAuthCallback: (cb: (url: string) => void) => () => void;
}

export interface DesktopContextBridgeLike {
  exposeInMainWorld: (apiKey: string, api: unknown) => void;
}

export interface DesktopIpcRendererLike {
  invoke: <T = unknown>(channel: string, ...args: unknown[]) => Promise<T>;
  send?: (channel: string, ...args: unknown[]) => void;
  on: (channel: string, listener: (_event: unknown, ...args: unknown[]) => void) => void;
  removeListener: (
    channel: string,
    listener: (_event: unknown, ...args: unknown[]) => void,
  ) => void;
}

export interface DesktopIpcSenderLike {
  id?: number;
  getURL?: () => string;
  send: (channel: string, ...args: unknown[]) => void;
}

export interface DesktopIpcInvokeEventLike {
  sender?: { id?: number; getURL?: () => string };
  senderFrame?: { url?: string } | null;
}

export interface DesktopIpcMainLike {
  handle: (
    channel: string,
    listener: (event: DesktopIpcInvokeEventLike, ...args: unknown[]) => Promise<unknown> | unknown,
  ) => void;
  on?: (
    channel: string,
    listener: (event: DesktopIpcInvokeEventLike, ...args: unknown[]) => void,
  ) => void;
  removeHandler?: (channel: string) => void;
  removeAllListeners?: (channel: string) => void;
}

export interface DesktopShellLike {
  openExternal: (url: string) => Promise<void> | void;
}

export interface DesktopAppLike {
  isPackaged?: boolean;
  requestSingleInstanceLock?: () => boolean;
  setAsDefaultProtocolClient: (protocol: string, path?: string, args?: string[]) => boolean;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  quit?: () => void;
}

export interface DesktopBrowserWindowLike {
  isDestroyed?: () => boolean;
  isMinimized?: () => boolean;
  restore?: () => void;
  show?: () => void;
  focus?: () => void;
  webContents?: DesktopIpcSenderLike;
}
