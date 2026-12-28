import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain, net, protocol, safeStorage, session, shell } from "electron";
import {
  registerBuddyxProtocolAndSingleInstance,
  registerDesktopAuthHost,
  startDesktopLoopbackServer,
  validateExternalBrowserUrl,
  type DesktopAuthHostController,
  type DesktopLoopbackServerHandle,
} from "./desktop";
import {
  installVisionCameraPermissions,
  registerVisionIpc,
  resolveVisionAssetDirectory,
} from "./vision";
import { isTrustedVisionOrigin } from "./vision/visionPermissions";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "vision-asset",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const DEFAULT_PACKAGED_APP_URL = "https://buddyxbrain.lovable.app";
const DEFAULT_DEV_APP_URL = "http://localhost:3000";

function resolveStartUrl(): string {
  const configured = process.env["BUDDYX_APP_URL"]?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "https:" || (!app.isPackaged && parsed.protocol === "http:")) {
        return parsed.toString();
      }
    } catch {
      // fall through to default URL
    }
  }
  return app.isPackaged ? DEFAULT_PACKAGED_APP_URL : DEFAULT_DEV_APP_URL;
}

function resolveTrustedOrigins(startUrl: string): string[] {
  const origins = new Set<string>([new URL(startUrl).origin]);
  if (!app.isPackaged) {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  const extra = process.env["BUDDYX_TRUSTED_ORIGINS"]?.trim();
  if (extra) {
    for (const candidate of extra.split(",")) {
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === "https:" || (!app.isPackaged && parsed.protocol === "http:")) {
          origins.add(parsed.origin);
        }
      } catch {
        // ignore invalid origin entries
      }
    }
  }
  return Array.from(origins);
}

const appStartUrl = resolveStartUrl();
const trustedOrigins = resolveTrustedOrigins(appStartUrl);

let mainWindow: BrowserWindow | null = null;
let authController: DesktopAuthHostController | null = null;
let loopbackServer: DesktopLoopbackServerHandle | null = null;
const earlyDeepLinks: string[] = [];

function dispatchOrQueueCallback(rawUrl: string): void {
  if (authController) {
    authController.dispatchCallbackUrl(rawUrl);
  } else {
    earlyDeepLinks.push(rawUrl);
  }
}

const { acquiredLock, initialDeepLink } = registerBuddyxProtocolAndSingleInstance({
  app,
  getMainWindow: () => mainWindow,
  onDeepLinkUrl: dispatchOrQueueCallback,
});

if (initialDeepLink) {
  earlyDeepLinks.push(initialDeepLink);
}

function registerVisionAssetProtocol(assetsDir: string): void {
  const rootDir = path.resolve(assetsDir);
  protocol.handle("vision-asset", async (request) => {
    try {
      const parsed = new URL(request.url);
      if (parsed.hostname !== "local") {
        return new Response("Forbidden", { status: 403 });
      }
      const relative = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
      const target = path.resolve(rootDir, relative);
      if (!target.startsWith(`${rootDir}${path.sep}`)) {
        return new Response("Forbidden", { status: 403 });
      }
      return net.fetch(pathToFileURL(target).toString());
    } catch {
      return new Response("Not Found", { status: 404 });
    }
  });
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: "BuddyX",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  win.once("ready-to-show", () => {
    win.show();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    const safeUrl = validateExternalBrowserUrl(url);
    if (safeUrl) {
      void shell.openExternal(safeUrl);
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isTrustedVisionOrigin(targetUrl, trustedOrigins)) {
      event.preventDefault();
      const safeExternal = validateExternalBrowserUrl(targetUrl);
      if (safeExternal) {
        void shell.openExternal(safeExternal);
      }
    }
  });

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  void win.loadURL(appStartUrl);
  return win;
}

if (acquiredLock) {
  void app.whenReady().then(async () => {
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    const assetsDir = resolveVisionAssetDirectory({
      isPackaged: app.isPackaged,
      resourcesPath,
      appRootPath: app.getAppPath(),
    });
    registerVisionAssetProtocol(assetsDir);

    installVisionCameraPermissions({
      session: session.defaultSession,
      trustedOrigins,
    });

    loopbackServer = await startDesktopLoopbackServer({
      onCallback: (callbackUrl) => {
        dispatchOrQueueCallback(callbackUrl);
      },
    });

    authController = registerDesktopAuthHost({
      ipcMain,
      shell,
      getHostWindow: () => mainWindow,
      trustedOrigins,
      getLoopbackCallbackUrl: () => loopbackServer?.callbackUrl ?? null,
    });

    mainWindow = createMainWindow();

    registerVisionIpc({
      ipcMain,
      safeStorage,
      app,
      hostWindow: mainWindow,
      trustedOrigins,
      assetsDirectory: assetsDir,
      assetBaseUrl: "vision-asset://local/",
    });

    while (earlyDeepLinks.length > 0) {
      const pendingUrl = earlyDeepLinks.shift();
      if (pendingUrl) {
        authController.dispatchCallbackUrl(pendingUrl);
      }
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", () => {
    authController?.dispose();
    if (loopbackServer) {
      void loopbackServer.close().catch(() => {});
      loopbackServer = null;
    }
  });
}
