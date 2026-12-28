import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  clearPendingDesktopAuthState,
  clearStoredDesktopTargets,
  createPendingDesktopAuthState,
} from "@/lib/desktop-auth";
import { completeElectronDesktopCallback } from "@/lib/desktop-callback-handler";

const mockNavigate = vi.fn();
const mockSignInWithGoogle = vi.fn();
const mockSignInWithGoogleRedirect = vi.fn();
const mockCompleteGoogleRedirectSignIn = vi.fn();
const mockSignInWithGoogleCredential = vi.fn();
const mockWaitForFirebaseAuth = vi.fn();
const mockSignOutFirebase = vi.fn();
const mockGetCurrentFirebaseUser = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockToastInfo = vi.fn();

const mockSignInWithGoogleWithTokens = vi.fn();
const mockEnsureCurrentFirebaseUserProfile = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("@/lib/firebase-auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/firebase-auth")>("@/lib/firebase-auth");
  return {
    ...actual,
    signInWithGoogle: (...args: unknown[]) => mockSignInWithGoogle(...args),
    signInWithGoogleWithTokens: (...args: unknown[]) => mockSignInWithGoogleWithTokens(...args),
    signInWithGoogleRedirect: (...args: unknown[]) => mockSignInWithGoogleRedirect(...args),
    completeGoogleRedirectSignIn: (...args: unknown[]) => mockCompleteGoogleRedirectSignIn(...args),
    signInWithGoogleCredential: (...args: unknown[]) => mockSignInWithGoogleCredential(...args),
    waitForFirebaseAuth: (...args: unknown[]) => mockWaitForFirebaseAuth(...args),
    ensureCurrentFirebaseUserProfile: (...args: unknown[]) =>
      mockEnsureCurrentFirebaseUserProfile(...args),
    signOutFirebase: (...args: unknown[]) => mockSignOutFirebase(...args),
    getCurrentFirebaseUser: (...args: unknown[]) => mockGetCurrentFirebaseUser(...args),
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
  },
}));

describe("Electron desktop and web Google Sign-In flows", () => {
  const originalUserAgent = navigator.userAgent;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearPendingDesktopAuthState();
    clearStoredDesktopTargets();
    delete (window as unknown as { desktopBridge?: unknown }).desktopBridge;
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
    });
    window.history.replaceState({}, "", "/auth");
    mockWaitForFirebaseAuth.mockResolvedValue(null);
    mockCompleteGoogleRedirectSignIn.mockResolvedValue(null);
    mockEnsureCurrentFirebaseUserProfile.mockResolvedValue(undefined);
    mockSignOutFirebase.mockResolvedValue(undefined);
    mockGetCurrentFirebaseUser.mockReturnValue(null);
    mockSignInWithGoogleCredential.mockResolvedValue({
      uid: "firebase-uid-desktop",
      email: "desktop@example.com",
    });
    mockSignInWithGoogle.mockResolvedValue({
      uid: "firebase-uid-web",
      email: "web@example.com",
    });
    mockSignInWithGoogleWithTokens.mockResolvedValue({
      user: { uid: "firebase-uid-ext", email: "ext@example.com" },
      idToken: "ext-id-token",
      oauthAccessToken: "ext-oauth-token",
    });
    mockSignInWithGoogleRedirect.mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: originalUserAgent,
    });
    delete (window as unknown as { desktopBridge?: unknown }).desktopBridge;
  });

  it("launches OS external browser with OAuth state and buddyxbrain:// redirect inside Electron without calling signInWithPopup", async () => {
    const openExternalAuth = vi.fn();
    (window as unknown as { desktopBridge?: unknown }).desktopBridge = {
      isDesktopApp: true,
      openExternalAuth,
      onAuthCallback: () => () => {},
    };

    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    const googleBtn = await screen.findByRole("button", { name: /Continue with Google/i });
    fireEvent.click(googleBtn);

    await waitFor(() => {
      expect(openExternalAuth).toHaveBeenCalledTimes(1);
    });
    expect(mockSignInWithGoogle).not.toHaveBeenCalled();

    const launchedUrl = new URL(openExternalAuth.mock.calls[0][0] as string);
    expect(launchedUrl.pathname).toBe("/auth");
    expect(launchedUrl.searchParams.get("desktop_callback")).toBe(
      "http://127.0.0.1:43821/callback",
    );
    expect(launchedUrl.searchParams.get("desktop_redirect")).toBe("buddyxbrain://auth");
    expect(launchedUrl.searchParams.get("start_auth")).toBe("1");
    expect(launchedUrl.searchParams.get("state")).toBeTruthy();

    expect(await screen.findByText(/Finish Google sign-in in your browser/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
    expect(
      await screen.findByText(/Google sign-in was cancelled\. You can start again anytime\./i),
    ).toBeInTheDocument();
  });

  it("never falls back to popup inside Electron even when openExternalAuth bridge is absent", async () => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 BuddyX/1.0 Electron/33.0.0 Chrome/131.0.0.0",
    });

    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));

    expect(mockSignInWithGoogle).not.toHaveBeenCalled();
    const externalLink = await screen.findByRole("link", { name: /Open browser sign-in/i });
    expect(externalLink.getAttribute("href")).toContain(
      "desktop_redirect=buddyxbrain%3A%2F%2Fauth",
    );
    expect(screen.queryByText(/allow pop-ups/i)).not.toBeInTheDocument();
  });

  it("uses redirect flow in external browser desktop handoff and delivers buddyxbrain:// deep link with state", async () => {
    window.history.replaceState(
      {},
      "",
      "/auth?desktop_callback=http%3A%2F%2F127.0.0.1%3A43821%2Fcallback&desktop_redirect=buddyxbrain%3A%2F%2Fauth&state=ext_state_99&start_auth=1&prompt=select_account",
    );

    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    await waitFor(() => {
      expect(mockSignInWithGoogleRedirect).toHaveBeenCalledTimes(1);
    });
    expect(mockSignInWithGoogle).not.toHaveBeenCalled();
    cleanup();

    // Simulate returning from Google redirect in the external browser with stored targets
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));
    window.history.replaceState({}, "", "/auth");
    mockCompleteGoogleRedirectSignIn.mockResolvedValueOnce({
      user: { uid: "ext-u1", email: "user@buddyx.app" },
      idToken: "google-oidc-id-token",
      oauthAccessToken: "google-oauth-access-token",
    });

    render(<AuthPage />);

    const openDesktopLink = await screen.findByRole("link", { name: /Open BuddyX Desktop/i });
    const href = openDesktopLink.getAttribute("href") || "";
    expect(href.startsWith("buddyxbrain://auth#")).toBe(true);
    const parsedDeepLink = new URL(href);
    const hashParams = new URLSearchParams(parsedDeepLink.hash.slice(1));
    expect(hashParams.get("id_token")).toBe("google-oidc-id-token");
    expect(hashParams.get("oauth_access_token")).toBe("google-oauth-access-token");
    expect(hashParams.get("state")).toBe("ext_state_99");
    expect(hashParams.get("next")).toBe("/chat");

    const localLink = screen.getByRole("link", { name: /Complete via local desktop callback/i });
    expect(localLink.getAttribute("href")).toContain("http://127.0.0.1:43821/callback?");
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("http://127.0.0.1:43821/callback?"),
      expect.objectContaining({ mode: "no-cors" }),
    );
    expect(mockSignOutFirebase).toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("validates state, prevents replay, rejects expired/mismatched callbacks, and restores Firebase session via GoogleAuthProvider.credential", async () => {
    const pending = createPendingDesktopAuthState({ nowMs: 10_000, ttlMs: 60_000 });
    const callbackUrl = `buddyxbrain://auth#id_token=gid.token.1&oauth_access_token=oa.1&state=${pending.state}&next=%2Fchat`;

    // Mismatched state is rejected without calling signInWithGoogleCredential
    const mismatch = await completeElectronDesktopCallback(
      `buddyxbrain://auth#id_token=gid.token.1&state=wrong-state`,
      "",
      { nowMs: 12_000, stripCurrentUrl: false },
    );
    expect(mismatch.status).toBe("error");
    expect(mockSignInWithGoogleCredential).not.toHaveBeenCalled();

    // Valid callback restores Firebase session
    const success = await completeElectronDesktopCallback(callbackUrl, "", {
      nowMs: 15_000,
      stripCurrentUrl: true,
    });
    expect(success).toEqual({ status: "authenticated", nextPath: "/chat" });
    expect(mockSignInWithGoogleCredential).toHaveBeenCalledWith({
      idToken: "gid.token.1",
      accessToken: "oa.1",
    });

    // Replayed callback while unauthenticated is rejected
    const replay = await completeElectronDesktopCallback(callbackUrl, "", {
      nowMs: 16_000,
      stripCurrentUrl: false,
    });
    expect(replay.status).toBe("error");
    if (replay.status === "error") {
      expect(replay.reason).toBe("replayed");
    }

    // Expired state is rejected
    const expiring = createPendingDesktopAuthState({ nowMs: 20_000, ttlMs: 1_000 });
    const expired = await completeElectronDesktopCallback(
      `buddyxbrain://auth#id_token=gid.token.2&state=${expiring.state}`,
      "",
      { nowMs: 25_000, stripCurrentUrl: false },
    );
    expect(expired.status).toBe("error");
    if (expired.status === "error") {
      expect(expired.reason).toBe("expired");
    }

    // Cancellation error is mapped cleanly
    const cancelled = await completeElectronDesktopCallback(
      `buddyxbrain://auth#error=access_denied&state=${pending.state}`,
      "",
      { nowMs: 25_000, stripCurrentUrl: false },
    );
    expect(cancelled.status).toBe("error");
    if (cancelled.status === "error") {
      expect(cancelled.message).toMatch(/cancelled/i);
    }
  });

  it("handles waiting timeout cleanly inside Electron", async () => {
    vi.useFakeTimers();
    const openExternalAuth = vi.fn();
    (window as unknown as { desktopBridge?: unknown }).desktopBridge = {
      isDesktopApp: true,
      openExternalAuth,
      onAuthCallback: () => () => {},
    };

    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Continue with Google/i }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText(/Finish Google sign-in in your browser/i)).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(5 * 60 * 1000 + 50);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/timed out/i);
  });

  it("uses Firebase redirect flow on normal top-level web browsers instead of popup and never triggers popup-blocked error", async () => {
    window.history.replaceState({}, "", "/auth?next=%2Fplanner");
    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));

    await waitFor(() => {
      expect(mockSignInWithGoogleRedirect).toHaveBeenCalledTimes(1);
    });
    expect(mockSignInWithGoogle).not.toHaveBeenCalled();

    const storedRaw = window.sessionStorage.getItem("buddyxbrain_web_google_redirect_pending");
    expect(storedRaw).toBeTruthy();
    expect(JSON.parse(storedRaw || "{}")).toMatchObject({ nextPath: "/planner" });
  });

  it("completes web Google redirect return, restores session, and returns to the exact original page", async () => {
    window.history.replaceState({}, "", "/auth?next=%2Fplanner");
    window.sessionStorage.setItem(
      "buddyxbrain_web_google_redirect_pending",
      JSON.stringify({ startedAt: Date.now(), nextPath: "/planner" }),
    );
    mockCompleteGoogleRedirectSignIn.mockResolvedValueOnce({
      user: { uid: "web-u1", email: "web@example.com" },
      idToken: "web-id-token",
      oauthAccessToken: null,
    });

    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: "/planner", replace: true });
    });
    expect(window.sessionStorage.getItem("buddyxbrain_web_google_redirect_pending")).toBeNull();
    expect(mockSignInWithGoogleRedirect).not.toHaveBeenCalled();
  });

  it("shows cross-site storage recovery instead of false cancellation on null redirect, restores auth via waitForFirebaseAuth, and maps explicit cancellation or unauthorized-domain errors cleanly", async () => {
    window.sessionStorage.setItem(
      "buddyxbrain_web_google_redirect_pending",
      JSON.stringify({ startedAt: Date.now(), nextPath: "/settings" }),
    );
    mockCompleteGoogleRedirectSignIn.mockResolvedValueOnce(null);

    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    const recoveryStatus = await screen.findByRole("status");
    expect(recoveryStatus).toHaveTextContent(/cross-site redirect storage was not preserved/i);
    expect(screen.queryByText(/Google sign-in was cancelled before completing\./i)).toBeNull();
    expect(screen.getByRole("button", { name: /Sign in with Google window/i })).toBeInTheDocument();
    expect(window.sessionStorage.getItem("buddyxbrain_web_google_redirect_pending")).toBeNull();
    expect(mockSignInWithGoogleRedirect).not.toHaveBeenCalled();
    cleanup();

    // If Firebase still persisted the signed-in user even when getRedirectResult returned null, restore & redirect
    window.sessionStorage.setItem(
      "buddyxbrain_web_google_redirect_pending",
      JSON.stringify({ startedAt: Date.now(), nextPath: "/planner" }),
    );
    mockCompleteGoogleRedirectSignIn.mockResolvedValueOnce(null);
    mockWaitForFirebaseAuth.mockResolvedValueOnce({
      uid: "web-restored",
      email: "restored@example.com",
    });
    render(<AuthPage />);

    await waitFor(() => {
      expect(mockEnsureCurrentFirebaseUserProfile).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith({ to: "/planner", replace: true });
    });
    cleanup();

    // Explicit cancellation error from Firebase IS mapped to cancellation
    mockCompleteGoogleRedirectSignIn.mockRejectedValueOnce({
      code: "auth/redirect-cancelled-by-user",
    });
    render(<AuthPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Google sign-in was cancelled before completing\./i,
    );
    cleanup();

    mockCompleteGoogleRedirectSignIn.mockRejectedValueOnce({ code: "auth/unauthorized-domain" });
    render(<AuthPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/Authorized domains/i);
    expect(mockSignInWithGoogleRedirect).not.toHaveBeenCalled();
  });

  it("shows fallback external browser link when Electron IPC openExternalAuth resolves false", async () => {
    const openExternalAuth = vi.fn(async () => false);
    (window as unknown as { desktopBridge?: unknown }).desktopBridge = {
      isDesktopApp: true,
      openExternalAuth,
      onAuthCallback: () => () => {},
    };

    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));

    await waitFor(() => {
      expect(openExternalAuth).toHaveBeenCalledTimes(1);
    });
    expect(mockSignInWithGoogle).not.toHaveBeenCalled();
    expect(await screen.findByRole("link", { name: /Open browser sign-in/i })).toBeInTheDocument();
  });

  it("offers desktop handoff recovery button when external browser redirect returns null and delivers buddyxbrain:// on completion", async () => {
    window.history.replaceState(
      {},
      "",
      "/auth?desktop_callback=http%3A%2F%2F127.0.0.1%3A43821%2Fcallback&desktop_redirect=buddyxbrain%3A%2F%2Fauth&state=ext_rec_1&start_auth=1",
    );
    window.sessionStorage.setItem("buddyxbrain_redirect_started_ext_rec_1", "1");
    mockCompleteGoogleRedirectSignIn.mockResolvedValueOnce(null);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    const { Route } = await import("@/routes/auth");
    const AuthPage = Route.options.component as React.ComponentType;
    render(<AuthPage />);

    const recoverBtn = await screen.findByRole("button", {
      name: /Complete sign-in for BuddyX Desktop/i,
    });
    fireEvent.click(recoverBtn);

    await waitFor(() => {
      expect(mockSignInWithGoogleWithTokens).toHaveBeenCalledTimes(1);
    });
    const openDesktopLink = await screen.findByRole("link", { name: /Open BuddyX Desktop/i });
    expect(openDesktopLink.getAttribute("href")).toContain("buddyxbrain://auth#");
    expect(openDesktopLink.getAttribute("href")).toContain("id_token=ext-id-token");
    fetchSpy.mockRestore();
  });

  it("uses popup safely only inside embedded preview iframes where Google blocks iframe redirects", async () => {
    const topDescriptor = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", {
      configurable: true,
      value: {},
    });

    try {
      const { Route } = await import("@/routes/auth");
      const AuthPage = Route.options.component as React.ComponentType;
      render(<AuthPage />);

      fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));

      await waitFor(() => {
        expect(mockSignInWithGoogle).toHaveBeenCalledTimes(1);
      });
      expect(mockSignInWithGoogleRedirect).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith({ to: "/chat", replace: true });
    } finally {
      if (topDescriptor) {
        Object.defineProperty(window, "top", topDescriptor);
      }
    }
  });

  it("deduplicates concurrent loopback and buddyxbrain:// callback deliveries without raising a false replay error", async () => {
    let resolveSignIn: ((value: { uid: string; email: string }) => void) | undefined;
    mockSignInWithGoogleCredential.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSignIn = resolve;
        }),
    );

    const pending = createPendingDesktopAuthState({ nowMs: 10_000, ttlMs: 60_000 });
    const loopbackPromise = completeElectronDesktopCallback(
      `http://127.0.0.1:43821/callback?id_token=gid.concurrent&state=${pending.state}&next=%2Fchat`,
      "",
      { nowMs: 11_000, stripCurrentUrl: false },
    );
    const deepLinkPromise = completeElectronDesktopCallback(
      `buddyxbrain://auth#id_token=gid.concurrent&state=${pending.state}&next=%2Fchat`,
      "",
      { nowMs: 11_050, stripCurrentUrl: false },
    );

    resolveSignIn?.({ uid: "firebase-uid-desktop", email: "desktop@example.com" });
    const [firstResult, secondResult] = await Promise.all([loopbackPromise, deepLinkPromise]);

    expect(firstResult).toEqual({ status: "authenticated", nextPath: "/chat" });
    expect(secondResult).toEqual({ status: "ignored", reason: "already_completed" });
    expect(mockSignInWithGoogleCredential).toHaveBeenCalledTimes(1);
  });
});
