import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DESKTOP_IPC_CHANNELS,
  createDesktopPreloadBridge,
  extractDeepLinkFromArgv,
  registerBuddyxProtocolAndSingleInstance,
  registerDesktopAuthHost,
  sanitizeDesktopCallbackUrl,
  startDesktopLoopbackServer,
  validateExternalAuthLaunchUrl,
  type DesktopAppLike,
  type DesktopIpcInvokeEventLike,
  type DesktopIpcMainLike,
} from "../index";

describe("Electron desktop host auth, preload, protocol, and loopback server", () => {
  const serversToClose: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (serversToClose.length > 0) {
      const s = serversToClose.pop();
      if (s) await s.close();
    }
  });

  it("exposes frozen desktopBridge with openExternalAuth and onAuthCallback without raw ipcRenderer", async () => {
    const exposed: Record<string, unknown> = {};
    const listeners = new Map<string, Set<(_event: unknown, ...args: unknown[]) => void>>();
    const sentMessages: Array<{ channel: string }> = [];

    const bridge = createDesktopPreloadBridge(
      {
        exposeInMainWorld: (key, api) => {
          exposed[key] = api;
        },
      },
      {
        invoke: vi.fn(async () => true) as unknown as <T = unknown>(
          channel: string,
          ...args: unknown[]
        ) => Promise<T>,
        send: (channel) => {
          sentMessages.push({ channel });
        },
        on: (channel, listener) => {
          const set = listeners.get(channel) ?? new Set();
          set.add(listener);
          listeners.set(channel, set);
        },
        removeListener: (channel, listener) => {
          listeners.get(channel)?.delete(listener);
        },
      },
    );

    expect(Object.isFrozen(exposed["desktopBridge"])).toBe(true);
    expect("ipcRenderer" in bridge).toBe(false);
    expect(await bridge.openExternalAuth("https://buddyx-e63c9.web.app/auth?start_auth=1")).toBe(
      true,
    );

    const received: string[] = [];
    const unsubscribe = bridge.onAuthCallback((url) => received.push(url));
    expect(sentMessages).toEqual([{ channel: DESKTOP_IPC_CHANNELS.rendererReady }]);

    const channelListeners = listeners.get(DESKTOP_IPC_CHANNELS.authCallback);
    expect(channelListeners?.size).toBe(1);
    for (const listener of channelListeners ?? []) {
      listener({}, "buddyxbrain://auth#id_token=tok1&state=st1");
      // Untrusted scheme must be ignored by preload callback filter
      listener({}, "https://evil.example.com/#id_token=steal");
    }
    expect(received).toEqual(["buddyxbrain://auth#id_token=tok1&state=st1"]);
    unsubscribe();
    expect(listeners.get(DESKTOP_IPC_CHANNELS.authCallback)?.size).toBe(0);
  });

  it("registers buddyxbrain:// for Windows packaged & dev builds and extracts deep links from second-instance argv", () => {
    const protocolCalls: Array<{ protocol: string; execPath?: string; args?: string[] }> = [];
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const received: string[] = [];
    const windowFocus = vi.fn();
    const windowRestore = vi.fn();
    const windowShow = vi.fn();

    const mockApp: DesktopAppLike = {
      requestSingleInstanceLock: () => true,
      setAsDefaultProtocolClient: (protocol, execPath, args) => {
        protocolCalls.push({ protocol, execPath, args });
        return true;
      },
      on: (event, cb) => {
        listeners.set(event, cb);
      },
      quit: vi.fn(),
    };

    const devEntry = "electron/main.ts";
    const regDev = registerBuddyxProtocolAndSingleInstance({
      app: mockApp,
      defaultApp: true,
      execPath: "C:\\Program Files\\BuddyX\\electron.exe",
      appEntryPath: devEntry,
      processArgv: ["electron.exe", devEntry, '"buddyxbrain://auth#id_token=cold&state=s0"'],
      getMainWindow: () => ({
        isDestroyed: () => false,
        isMinimized: () => true,
        restore: windowRestore,
        show: windowShow,
        focus: windowFocus,
      }),
      onDeepLinkUrl: (url) => received.push(url),
    });

    expect(regDev.acquiredLock).toBe(true);
    expect(regDev.initialDeepLink).toBe("buddyxbrain://auth#id_token=cold&state=s0");
    expect(protocolCalls[0]).toEqual({
      protocol: "buddyxbrain",
      execPath: "C:\\Program Files\\BuddyX\\electron.exe",
      args: [path.resolve(devEntry)],
    });

    // Simulate Windows launching a second instance with buddyxbrain:// deep link
    listeners.get("second-instance")?.({}, [
      "C:\\Users\\Test\\AppData\\Local\\Programs\\BuddyX\\BuddyX.exe",
      "--allow-file-access-from-files",
      "buddyxbrain://auth#id_token=warm&oauth_access_token=oa1&state=s1&next=%2Fchat",
    ]);

    expect(windowRestore).toHaveBeenCalledTimes(1);
    expect(windowShow).toHaveBeenCalledTimes(1);
    expect(windowFocus).toHaveBeenCalledTimes(1);
    expect(received).toEqual([
      "buddyxbrain://auth#id_token=warm&oauth_access_token=oa1&state=s1&next=%2Fchat",
    ]);

    expect(
      extractDeepLinkFromArgv([
        "BuddyX.exe",
        "https://evil.com",
        "buddyxbrain://auth#error=access_denied&state=s2",
      ]),
    ).toBe("buddyxbrain://auth#state=s2&error=access_denied");
  });

  it("validates external auth URLs strictly and rewrites desktop_callback to the live loopback URL", () => {
    expect(validateExternalAuthLaunchUrl("javascript:alert(1)", ["https://buddyx.app"])).toBeNull();
    expect(
      validateExternalAuthLaunchUrl("https://evil.example.com/auth?start_auth=1", [
        "https://buddyx.app",
      ]),
    ).toBeNull();
    expect(
      validateExternalAuthLaunchUrl("https://buddyx.app/not-auth", ["https://buddyx.app"]),
    ).toBeNull();

    const valid = validateExternalAuthLaunchUrl(
      "https://buddyx.app/auth?desktop_callback=http%3A%2F%2F127.0.0.1%3A43821%2Fcallback&state=st99",
      ["https://buddyx.app"],
      "http://127.0.0.1:51234/callback",
    );
    expect(valid).toBeTruthy();
    const parsed = new URL(valid!);
    expect(parsed.searchParams.get("desktop_callback")).toBe("http://127.0.0.1:51234/callback");
    expect(parsed.searchParams.get("desktop_redirect")).toBe("buddyxbrain://auth");
    expect(parsed.searchParams.get("start_auth")).toBe("1");
    expect(parsed.searchParams.get("prompt")).toBe("select_account");
    expect(parsed.searchParams.get("state")).toBe("st99");
  });

  it("runs localhost loopback OAuth server with CORS/PNA headers, static safe HTML, and buffers callbacks until renderer ready", async () => {
    const handlers = new Map<
      string,
      (event: DesktopIpcInvokeEventLike, ...args: unknown[]) => unknown
    >();
    const onHandlers = new Map<
      string,
      (event: DesktopIpcInvokeEventLike, ...args: unknown[]) => void
    >();
    const sentToRenderer: Array<{ channel: string; payload: unknown }> = [];
    const openedExternally: string[] = [];

    const mockIpcMain: DesktopIpcMainLike = {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
      on: (channel, listener) => {
        onHandlers.set(channel, listener);
      },
      removeHandler: (channel) => {
        handlers.delete(channel);
      },
      removeAllListeners: (channel) => {
        onHandlers.delete(channel);
      },
    };

    const controller = registerDesktopAuthHost({
      ipcMain: mockIpcMain,
      shell: {
        openExternal: (url) => {
          openedExternally.push(url);
        },
      },
      getHostWindow: () => ({
        isDestroyed: () => false,
        webContents: {
          id: 42,
          getURL: () => "https://buddyx-e63c9.web.app/auth",
          send: (channel, payload) => {
            sentToRenderer.push({ channel, payload });
          },
        },
      }),
      trustedOrigins: ["https://buddyx-e63c9.web.app"],
      getLoopbackCallbackUrl: () => server.callbackUrl,
    });

    const server = await startDesktopLoopbackServer({
      port: 0,
      onCallback: (url) => {
        controller.dispatchCallbackUrl(url);
      },
    });
    serversToClose.push(server);

    expect(server.callbackUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);

    // Unauthorized sender must be rejected
    const unauthorizedOpen = await handlers.get(DESKTOP_IPC_CHANNELS.openExternalAuth)!(
      { sender: { id: 999 }, senderFrame: { url: "https://evil.com" } },
      "https://buddyx-e63c9.web.app/auth",
    );
    expect(unauthorizedOpen).toBe(false);

    // Authorized sender opens external auth URL with actual loopback port
    const authorizedOpen = await handlers.get(DESKTOP_IPC_CHANNELS.openExternalAuth)!(
      { sender: { id: 42 }, senderFrame: { url: "https://buddyx-e63c9.web.app/auth" } },
      "https://buddyx-e63c9.web.app/auth?state=abc123",
    );
    expect(authorizedOpen).toBe(true);
    expect(openedExternally[0]).toContain(encodeURIComponent(server.callbackUrl));

    // Loopback server accepts callback with PNA headers and buffers before rendererReady
    const res = await fetch(
      `${server.callbackUrl}?id_token=gid.jwt&oauth_access_token=ya29.tok&state=abc123&next=%2Fchat&evil=<script>alert(1)</script>`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-private-network")).toBe("true");
    const html = await res.text();
    expect(html).toContain("Signed in to BuddyX");
    expect(html).not.toContain("alert(1)");
    expect(sentToRenderer).toHaveLength(0);

    // Once preload signals rendererReady, buffered callback flushes with only allowlisted OAuth params
    onHandlers.get(DESKTOP_IPC_CHANNELS.rendererReady)!({
      sender: { id: 42 },
      senderFrame: { url: "https://buddyx-e63c9.web.app/auth" },
    });
    expect(sentToRenderer).toHaveLength(1);
    expect(sentToRenderer[0]?.channel).toBe(DESKTOP_IPC_CHANNELS.authCallback);
    expect(sentToRenderer[0]?.payload).toBe(
      `${server.callbackUrl}?id_token=gid.jwt&oauth_access_token=ya29.tok&state=abc123&next=%2Fchat`,
    );

    expect(sanitizeDesktopCallbackUrl("https://evil.com/callback?id_token=x&state=y")).toBeNull();
    controller.dispose();
  });
});
