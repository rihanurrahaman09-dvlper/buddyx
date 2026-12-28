declare module "electron" {
  import type {
    DesktopBrowserWindowLike,
    DesktopContextBridgeLike,
    DesktopIpcMainLike,
    DesktopIpcRendererLike,
    DesktopShellLike,
  } from "./desktop/desktopTypes";
  import type { VisionSafeStorageLike } from "./vision/visionTypes";
  import type { VisionSessionLike } from "./vision/visionPermissions";

  export interface ElectronApp {
    isPackaged: boolean;
    getAppPath: () => string;
    getPath: (name: "userData") => string;
    whenReady: () => Promise<void>;
    requestSingleInstanceLock: () => boolean;
    setAsDefaultProtocolClient: (protocol: string, path?: string, args?: string[]) => boolean;
    on: (event: string, listener: (...args: unknown[]) => void) => void;
    quit: () => void;
  }

  export interface ElectronWebContents {
    id: number;
    getURL: () => string;
    send: (channel: string, ...args: unknown[]) => void;
    setWindowOpenHandler: (
      handler: (details: { url: string }) => { action: "allow" | "deny" },
    ) => void;
    on: (
      event: string,
      listener: (event: { preventDefault: () => void }, url: string) => void,
    ) => void;
  }

  export class BrowserWindow implements DesktopBrowserWindowLike {
    constructor(options: Record<string, unknown>);
    webContents: ElectronWebContents;
    loadURL: (url: string) => Promise<void>;
    isDestroyed: () => boolean;
    isMinimized: () => boolean;
    restore: () => void;
    show: () => void;
    focus: () => void;
    on: (event: string, listener: (...args: unknown[]) => void) => void;
    once: (event: string, listener: (...args: unknown[]) => void) => void;
    static getAllWindows: () => BrowserWindow[];
  }

  export const app: ElectronApp;
  export const contextBridge: DesktopContextBridgeLike;
  export const ipcRenderer: DesktopIpcRendererLike;
  export const ipcMain: DesktopIpcMainLike;
  export const safeStorage: VisionSafeStorageLike;
  export const shell: DesktopShellLike;
  export const session: {
    defaultSession: VisionSessionLike;
  };
  export const protocol: {
    registerSchemesAsPrivileged: (
      schemes: Array<{ scheme: string; privileges: Record<string, boolean> }>,
    ) => void;
    handle: (scheme: string, listener: (request: Request) => Promise<Response> | Response) => void;
  };
  export const net: {
    fetch: (url: string) => Promise<Response>;
  };
}
