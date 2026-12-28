import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BuddyLogo } from "@/components/BuddyLogo";
import { CO_FOUNDER_NAME, PUBLIC_FOUNDER_LABEL } from "@/lib/founder";
import {
  clearPendingWebGoogleRedirect,
  completeGoogleRedirectSignIn,
  ensureCurrentFirebaseUserProfile,
  getFriendlyFirebaseAuthError,
  isEmbeddedFrame,
  markPendingWebGoogleRedirect,
  readPendingWebGoogleRedirect,
  resolveWebRedirectTargetPath,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signInWithGoogleRedirect,
  signInWithGoogleWithTokens,
  signOutFirebase,
  signUpWithEmail,
  waitForFirebaseAuth,
} from "@/lib/firebase-auth";
import { readStoredBotGender, writeStoredBotGender } from "@/lib/voice-tts";
import type { BotGender } from "@/lib/workspace";
import {
  DEFAULT_DESKTOP_CALLBACK,
  DEFAULT_DESKTOP_REDIRECT,
  DESKTOP_AUTH_WAIT_TIMEOUT_MS,
  buildExternalAuthStartUrl,
  captureDesktopAuthParams,
  clearPendingDesktopAuthState,
  clearStoredDesktopTargets,
  createPendingDesktopAuthState,
  extractDesktopAuthCallback,
  getDesktopBridge,
  isElectronDesktopEnvironment,
  launchExternalBrowserAuth,
  readStoredDesktopTargets,
  shouldForceAccountSelect,
  stripAuthParamsFromCurrentUrl,
} from "@/lib/desktop-auth";
import {
  buildDesktopHandoffUrls,
  completeElectronDesktopCallback,
  deliverDesktopAuthResult,
  mapDesktopErrorToFriendlyMessage,
} from "@/lib/desktop-callback-handler";

const PENDING_VOICE_STORAGE_KEY = "buddyx:pending-bot-gender";
const REDIRECT_STARTED_PREFIX = "buddyxbrain_redirect_started_";

interface DesktopWaitingState {
  state: string;
  externalUrl: string;
  launchedInSystemBrowser: boolean;
}

interface DesktopHandoffState {
  deepLinkUrl: string;
  localCallbackUrl: string | null;
  email: string | null;
  deliveredVia: "loopback" | "deeplink" | "manual";
}

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — BuddyX" },
      { name: "description", content: "Sign in to BuddyX, your adaptive AI companion." },
      { property: "og:title", content: "Sign in — BuddyX" },
      { property: "og:description", content: "Your AI best friend that learns and remembers." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const [mode, setMode] = useState<"in" | "up" | "reset">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [voiceChoice, setVoiceChoice] = useState<BotGender>("neutral");
  const [desktopExternalReady, setDesktopExternalReady] = useState(false);
  const [desktopWaiting, setDesktopWaiting] = useState<DesktopWaitingState | null>(null);
  const [desktopHandoff, setDesktopHandoff] = useState<DesktopHandoffState | null>(null);
  const [desktopHandoffRecovery, setDesktopHandoffRecovery] = useState(false);
  const [webRedirectRecovery, setWebRedirectRecovery] = useState<string | null>(null);
  const [desktopStatusError, setDesktopStatusError] = useState<string | null>(null);
  const [popupBlockedFullTabUrl, setPopupBlockedFullTabUrl] = useState<string | null>(null);
  const navigate = useNavigate();
  const autoAuthStartedRef = useRef(false);
  const waitTimeoutRef = useRef<number | null>(null);
  const initialExtractedRef = useRef<ReturnType<typeof extractDesktopAuthCallback> | null>(null);
  const initialTargetsRef = useRef<ReturnType<typeof readStoredDesktopTargets> | null>(null);
  const initialPendingWebRedirectRef = useRef<
    ReturnType<typeof readPendingWebGoogleRedirect> | undefined
  >(undefined);
  const initialTargetNextRef = useRef<string | null>(null);

  function clearWaitTimer() {
    if (waitTimeoutRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(waitTimeoutRef.current);
      waitTimeoutRef.current = null;
    }
  }

  function startWaitTimer(pendingState: string) {
    clearWaitTimer();
    if (typeof window === "undefined") return;
    waitTimeoutRef.current = window.setTimeout(() => {
      clearPendingDesktopAuthState(pendingState);
      setDesktopWaiting(null);
      setGoogleBusy(false);
      const timeoutMsg = "Google sign-in timed out before returning to BuddyX. Please try again.";
      setDesktopStatusError(timeoutMsg);
      toast.error(timeoutMsg);
    }, DESKTOP_AUTH_WAIT_TIMEOUT_MS);
  }

  function selectSignInVoice(gender: BotGender) {
    setVoiceChoice(gender);
    writeStoredBotGender(gender);
    try {
      window.localStorage.setItem(PENDING_VOICE_STORAGE_KEY, gender);
    } catch {
      // ignore storage errors
    }
  }

  async function finishDesktopExternalHandoff(result: {
    user: { email: string | null };
    idToken: string | null;
    oauthAccessToken: string | null;
  }): Promise<boolean> {
    const activeTargets = initialTargetsRef.current ?? readStoredDesktopTargets();
    const urlParams = new URLSearchParams(window.location.search);
    const callbackTarget = activeTargets.callback || urlParams.get("desktop_callback");
    const redirectTarget = activeTargets.redirect || urlParams.get("desktop_redirect");
    const state = activeTargets.state || urlParams.get("state");
    if (!callbackTarget && !redirectTarget) {
      return false;
    }
    if (!result.idToken && !result.oauthAccessToken) {
      const missingCredMsg =
        "Google sign-in did not return an OAuth credential for BuddyX Desktop. Please try again.";
      setGoogleBusy(false);
      setDesktopStatusError(missingCredMsg);
      toast.error(missingCredMsg);
      return true;
    }
    const extracted = initialExtractedRef.current;
    const handoffUrls = buildDesktopHandoffUrls({
      idToken: result.idToken,
      oauthAccessToken: result.oauthAccessToken,
      callbackTarget,
      redirectTarget,
      state,
      next: extracted?.next || initialTargetNextRef.current || "/chat",
    });
    clearStoredDesktopTargets();
    stripAuthParamsFromCurrentUrl();
    try {
      window.sessionStorage.removeItem(`${REDIRECT_STARTED_PREFIX}${state || "default"}`);
    } catch {
      // ignore storage errors
    }
    await signOutFirebase().catch(() => {});
    const deliveredVia = await deliverDesktopAuthResult(handoffUrls);
    setGoogleBusy(false);
    setDesktopExternalReady(false);
    setDesktopHandoffRecovery(false);
    setDesktopHandoff({
      deepLinkUrl: handoffUrls.deepLinkUrl,
      localCallbackUrl: handoffUrls.localCallbackUrl,
      email: result.user.email,
      deliveredVia,
    });
    return true;
  }

  useEffect(() => {
    const onDesktopCompleted = () => {
      clearWaitTimer();
      setDesktopWaiting(null);
      setDesktopStatusError(null);
      setGoogleBusy(false);
    };
    const onDesktopError = (event: Event) => {
      clearWaitTimer();
      setDesktopWaiting(null);
      setGoogleBusy(false);
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      if (detail?.message) {
        setDesktopStatusError(detail.message);
      }
    };

    window.addEventListener("buddyx:desktop-auth-completed", onDesktopCompleted);
    window.addEventListener("buddyx:desktop-auth-error", onDesktopError);
    return () => {
      window.removeEventListener("buddyx:desktop-auth-completed", onDesktopCompleted);
      window.removeEventListener("buddyx:desktop-auth-error", onDesktopError);
      clearWaitTimer();
    };
  }, []);

  useEffect(() => {
    setVoiceChoice(readStoredBotGender());

    const urlParams = new URLSearchParams(window.location.search);
    const startAuth = urlParams.get("start_auth") === "1";
    const bridge = getDesktopBridge();
    const isElectronApp = isElectronDesktopEnvironment(bridge);

    captureDesktopAuthParams(window.location.search, bridge);
    if (!initialTargetsRef.current) {
      initialTargetsRef.current = readStoredDesktopTargets();
    }
    if (!initialExtractedRef.current) {
      initialExtractedRef.current = extractDesktopAuthCallback(
        window.location.search,
        window.location.hash,
      );
    }
    if (initialPendingWebRedirectRef.current === undefined) {
      initialPendingWebRedirectRef.current = readPendingWebGoogleRedirect();
    }
    if (!initialTargetNextRef.current) {
      initialTargetNextRef.current = resolveWebRedirectTargetPath(
        window.location.search,
        initialPendingWebRedirectRef.current,
        "/chat",
      );
    }

    const storedTargets = initialTargetsRef.current;
    const extracted = initialExtractedRef.current;
    const isDesktopExternalHandoff =
      !isElectronApp &&
      Boolean(
        startAuth ||
        urlParams.get("desktop_callback") ||
        urlParams.get("desktop_redirect") ||
        storedTargets.callback ||
        storedTargets.redirect,
      );
    const forceAccountSelect = shouldForceAccountSelect(window.location.search);
    const pendingWebRedirect = initialPendingWebRedirectRef.current;
    const targetNextPath = initialTargetNextRef.current;

    if (!isElectronApp && !isDesktopExternalHandoff && pendingWebRedirect) {
      setGoogleBusy(true);
    }

    let active = true;
    void (async () => {
      if (isElectronApp) {
        if (extracted.idToken || extracted.oauthAccessToken || extracted.error) {
          const result = await completeElectronDesktopCallback(
            window.location.search,
            window.location.hash,
            { stripCurrentUrl: true },
          );
          if (!active) return;
          if (result.status === "authenticated") {
            clearWaitTimer();
            setDesktopWaiting(null);
            toast.success("Signed in with Google");
            void navigate({ to: result.nextPath as never, replace: true });
            return;
          }
          if (result.status === "error") {
            clearWaitTimer();
            setDesktopWaiting(null);
            setDesktopStatusError(result.message);
            toast.error(result.message);
            return;
          }
        }

        const currentUser = await waitForFirebaseAuth();
        if (!active) return;
        if (currentUser) {
          await ensureCurrentFirebaseUserProfile(currentUser).catch(() => {});
          if (!active) return;
          void navigate({ to: targetNextPath as never, replace: true });
        }
        return;
      }

      if (extracted.error) {
        clearPendingWebGoogleRedirect();
        setGoogleBusy(false);
        const friendly = mapDesktopErrorToFriendlyMessage(
          extracted.error,
          extracted.errorDescription,
        );
        setDesktopStatusError(friendly);
        stripAuthParamsFromCurrentUrl();
        return;
      }

      // Silently honor any returning redirect credential without failing when none is present.
      try {
        const redirectResult = await completeGoogleRedirectSignIn();
        if (!active) return;
        if (redirectResult) {
          clearPendingWebGoogleRedirect();
          const activeTargets = initialTargetsRef.current ?? readStoredDesktopTargets();
          if (activeTargets.callback || activeTargets.redirect) {
            await finishDesktopExternalHandoff(redirectResult);
            return;
          }
          setGoogleBusy(false);
          setWebRedirectRecovery(null);
          toast.success("Signed in with Google");
          void navigate({ to: targetNextPath as never, replace: true });
          return;
        }
      } catch (error) {
        if (!active) return;
        clearPendingWebGoogleRedirect();
        setGoogleBusy(false);
        const friendly = getFriendlyFirebaseAuthError(error);
        setDesktopStatusError(friendly);
        toast.error(friendly);
        if (isDesktopExternalHandoff) {
          stripAuthParamsFromCurrentUrl();
        }
        return;
      }

      if (isDesktopExternalHandoff) {
        const stateGuardKey = `${REDIRECT_STARTED_PREFIX}${storedTargets.state || "default"}`;
        let alreadyStartedInSession = false;
        try {
          alreadyStartedInSession = window.sessionStorage.getItem(stateGuardKey) === "1";
        } catch {
          alreadyStartedInSession = false;
        }

        if (startAuth && !autoAuthStartedRef.current && !alreadyStartedInSession) {
          autoAuthStartedRef.current = true;
          try {
            window.sessionStorage.setItem(stateGuardKey, "1");
          } catch {
            // ignore storage errors
          }
          setGoogleBusy(true);
          try {
            if (forceAccountSelect) {
              await signOutFirebase().catch(() => {});
            }
            await signInWithGoogleRedirect();
          } catch (error) {
            if (!active) return;
            setGoogleBusy(false);
            const friendly = getFriendlyFirebaseAuthError(error);
            setDesktopStatusError(friendly);
            toast.error(friendly);
          }
        } else if (alreadyStartedInSession) {
          setGoogleBusy(false);
          setDesktopHandoffRecovery(true);
        } else {
          setGoogleBusy(false);
          setDesktopExternalReady(true);
        }
        return;
      }

      const currentUser = await waitForFirebaseAuth();
      if (!active) return;
      clearPendingWebGoogleRedirect();
      setGoogleBusy(false);
      if (currentUser) {
        await ensureCurrentFirebaseUserProfile(currentUser).catch(() => {});
        if (!active) return;
        void navigate({ to: targetNextPath as never, replace: true });
        return;
      }
      if (pendingWebRedirect) {
        setWebRedirectRecovery(
          "Google redirect did not complete in this browser session because cross-site redirect storage was not preserved. Retry Continue with Google or complete sign-in in a Google window below.",
        );
      }
    })();

    return () => {
      active = false;
    };
  }, [navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setDesktopStatusError(null);
    setWebRedirectRecovery(null);
    setPopupBlockedFullTabUrl(null);
    const targetNextPath =
      initialTargetNextRef.current ||
      resolveWebRedirectTargetPath(
        typeof window !== "undefined" ? window.location.search : "",
        readPendingWebGoogleRedirect(),
        "/chat",
      );
    try {
      if (mode === "reset") {
        await sendPasswordReset(email);
        setSentMessage(
          "If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.",
        );
        toast.success("Password reset email sent");
      } else if (mode === "up") {
        const { verificationEmailSent } = await signUpWithEmail(email, password, name);
        if (verificationEmailSent) {
          toast.success("Account created! We sent a verification link to your email.");
        } else {
          toast.success("Account created!");
        }
        clearPendingWebGoogleRedirect();
        void navigate({ to: targetNextPath as never, replace: true });
      } else {
        await signInWithEmail(email, password);
        clearPendingWebGoogleRedirect();
        void navigate({ to: targetNextPath as never, replace: true });
      }
    } catch (error) {
      toast.error(getFriendlyFirebaseAuthError(error));
    } finally {
      setBusy(false);
    }
  }

  async function completeDesktopHandoffWindowFallback() {
    setDesktopStatusError(null);
    setPopupBlockedFullTabUrl(null);
    setGoogleBusy(true);
    try {
      const result = await signInWithGoogleWithTokens();
      await finishDesktopExternalHandoff(result);
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      const friendly =
        code === "auth/popup-blocked"
          ? "Your browser blocked the Google sign-in window. Allow pop-ups for this site and click Continue with Google again."
          : getFriendlyFirebaseAuthError(error);
      setDesktopStatusError(friendly);
      toast.error(friendly);
      setGoogleBusy(false);
    }
  }

  async function completeWebWindowFallback() {
    setDesktopStatusError(null);
    setPopupBlockedFullTabUrl(null);
    setGoogleBusy(true);
    const targetNextPath =
      initialTargetNextRef.current ||
      resolveWebRedirectTargetPath(window.location.search, readPendingWebGoogleRedirect(), "/chat");
    try {
      await signInWithGoogle();
      clearPendingWebGoogleRedirect();
      setWebRedirectRecovery(null);
      toast.success("Signed in with Google");
      void navigate({ to: targetNextPath as never, replace: true });
    } catch (error) {
      const friendly = getFriendlyFirebaseAuthError(error);
      setDesktopStatusError(friendly);
      toast.error(friendly);
    } finally {
      setGoogleBusy(false);
    }
  }

  async function google() {
    setDesktopStatusError(null);
    setWebRedirectRecovery(null);
    setPopupBlockedFullTabUrl(null);
    setGoogleBusy(true);
    const bridge = getDesktopBridge();
    const isElectronApp = isElectronDesktopEnvironment(bridge);
    const targetNextPath =
      initialTargetNextRef.current ||
      resolveWebRedirectTargetPath(
        typeof window !== "undefined" ? window.location.search : "",
        readPendingWebGoogleRedirect(),
        "/chat",
      );

    if (isElectronApp) {
      if (desktopWaiting?.state) {
        clearPendingDesktopAuthState(desktopWaiting.state);
      }
      const pending = createPendingDesktopAuthState({
        callbackUrl: DEFAULT_DESKTOP_CALLBACK,
        redirectUrl: DEFAULT_DESKTOP_REDIRECT,
      });
      const externalUrl = buildExternalAuthStartUrl(window.location.origin, {
        callbackUrl: DEFAULT_DESKTOP_CALLBACK,
        redirectUrl: DEFAULT_DESKTOP_REDIRECT,
        state: pending.state,
        next: targetNextPath,
      });
      const launched = await launchExternalBrowserAuth(externalUrl, bridge);
      setDesktopWaiting({
        state: pending.state,
        externalUrl,
        launchedInSystemBrowser: launched,
      });
      startWaitTimer(pending.state);
      if (launched) {
        toast.info("Finish Google sign-in in your browser to continue in BuddyX.");
      }
      setGoogleBusy(false);
      return;
    }

    const targets = readStoredDesktopTargets();
    const urlParams = new URLSearchParams(window.location.search);
    const isDesktopHandoff = Boolean(
      desktopExternalReady ||
      desktopHandoffRecovery ||
      targets.callback ||
      targets.redirect ||
      urlParams.get("desktop_callback") ||
      urlParams.get("desktop_redirect") ||
      urlParams.get("start_auth") === "1",
    );

    if (isDesktopHandoff) {
      captureDesktopAuthParams(window.location.search, bridge);
      await completeDesktopHandoffWindowFallback();
      return;
    }

    if (isEmbeddedFrame()) {
      try {
        await signInWithGoogle();
        clearPendingWebGoogleRedirect();
        toast.success("Signed in with Google");
        void navigate({ to: targetNextPath as never, replace: true });
      } catch (error) {
        const code =
          error && typeof error === "object" && "code" in error
            ? String((error as { code?: unknown }).code)
            : "";
        if (code === "auth/popup-blocked") {
          setPopupBlockedFullTabUrl(window.location.href);
          const friendly =
            "This embedded preview blocked the sign-in window. Please open BuddyX in a full browser tab to sign in with Google.";
          setDesktopStatusError(friendly);
          toast.error(friendly);
        } else {
          const friendly = getFriendlyFirebaseAuthError(error);
          setDesktopStatusError(friendly);
          toast.error(friendly);
        }
      } finally {
        setGoogleBusy(false);
      }
      return;
    }

    markPendingWebGoogleRedirect(targetNextPath);
    try {
      await signInWithGoogleRedirect();
    } catch (error) {
      clearPendingWebGoogleRedirect();
      const friendly = getFriendlyFirebaseAuthError(error);
      setDesktopStatusError(friendly);
      toast.error(friendly);
      setGoogleBusy(false);
    }
  }

  function cancelDesktopWait() {
    clearWaitTimer();
    if (desktopWaiting?.state) {
      clearPendingDesktopAuthState(desktopWaiting.state);
    }
    setDesktopWaiting(null);
    setGoogleBusy(false);
    setDesktopStatusError("Google sign-in was cancelled. You can start again anytime.");
  }

  function cancelDesktopExternalHandoff() {
    clearStoredDesktopTargets();
    stripAuthParamsFromCurrentUrl();
    setDesktopExternalReady(false);
    setGoogleBusy(false);
    setDesktopStatusError("Desktop sign-in was cancelled. You can close this browser tab.");
  }

  async function copyExternalAuthUrl() {
    if (!desktopWaiting?.externalUrl || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(desktopWaiting.externalUrl);
      toast.success("Sign-in link copied");
    } catch {
      toast.error("Could not copy the link automatically.");
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10 buddy-bg">
      <div className="buddy-panel-enter w-full max-w-[380px]">
        <div className="rounded-2xl border border-border/80 bg-card/95 p-6 shadow-xs backdrop-blur-md sm:p-8">
          <div className="mb-7 flex flex-col items-center text-center">
            <BuddyLogo
              state={googleBusy || busy || desktopWaiting ? "thinking" : "listening"}
              size={48}
            />
            <h1 className="mt-3.5 font-display text-2xl font-semibold tracking-tight">BuddyX</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              Minimal AI companion &amp; workspace
            </p>
          </div>

          {desktopStatusError && (
            <div
              role="alert"
              className="mb-4 space-y-2.5 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
            >
              <p>{desktopStatusError}</p>
              {popupBlockedFullTabUrl && (
                <a
                  href={popupBlockedFullTabUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 w-full items-center justify-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  Open BuddyX in New Tab
                </a>
              )}
            </div>
          )}

          {webRedirectRecovery && !desktopStatusError && (
            <div
              role="status"
              className="mb-4 space-y-2.5 rounded-xl border border-border/80 bg-background/70 p-3 text-xs text-foreground"
            >
              <p className="text-muted-foreground">{webRedirectRecovery}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                disabled={busy || googleBusy}
                onClick={() => void completeWebWindowFallback()}
              >
                Sign in with Google window
              </Button>
            </div>
          )}

          {desktopHandoffRecovery && !desktopHandoff && (
            <div
              role="status"
              className="mb-4 space-y-2.5 rounded-xl border border-border/80 bg-background/70 p-3 text-xs text-foreground"
            >
              <p className="text-muted-foreground">
                Your browser didn&apos;t finish returning the Google redirect token for BuddyX
                Desktop. Complete sign-in below to send your session to BuddyX.
              </p>
              <Button
                type="button"
                size="sm"
                className="w-full"
                disabled={busy || googleBusy}
                onClick={() => void completeDesktopHandoffWindowFallback()}
              >
                Complete sign-in for BuddyX Desktop
              </Button>
            </div>
          )}

          {desktopHandoff ? (
            <div className="space-y-4 rounded-xl border border-border/70 bg-background/60 p-4 text-center text-sm">
              <div className="space-y-1">
                <p className="font-medium text-foreground">Signed in to Google</p>
                <p className="text-xs text-muted-foreground">
                  {desktopHandoff.deliveredVia === "loopback"
                    ? desktopHandoff.email
                      ? `Signed in as ${desktopHandoff.email}. BuddyX Desktop has been unlocked—you can return to the app and close this tab.`
                      : "BuddyX Desktop has been unlocked—you can return to the app and close this tab."
                    : desktopHandoff.email
                      ? `Signed in as ${desktopHandoff.email}. Returning you to BuddyX Desktop.`
                      : "Returning your verified sign-in session to BuddyX Desktop."}
                </p>
              </div>
              <a
                href={desktopHandoff.deepLinkUrl}
                className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                Open BuddyX Desktop
              </a>
              {desktopHandoff.localCallbackUrl && (
                <a
                  href={desktopHandoff.localCallbackUrl}
                  className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-border bg-background/80 px-4 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                >
                  Complete via local desktop callback
                </a>
              )}
            </div>
          ) : desktopExternalReady ? (
            <div className="space-y-4 rounded-xl border border-border/70 bg-background/60 p-4 text-center text-sm">
              <div className="space-y-1">
                <p className="font-medium text-foreground">Sign in for BuddyX Desktop</p>
                <p className="text-xs text-muted-foreground">
                  Click below to select your Google account and connect the BuddyX Desktop app.
                </p>
              </div>
              <Button
                type="button"
                disabled={googleBusy}
                className="h-10 w-full gap-2 rounded-lg"
                onClick={() => void completeDesktopHandoffWindowFallback()}
              >
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                {googleBusy ? "Signing in…" : "Continue with Google"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full"
                onClick={cancelDesktopExternalHandoff}
              >
                Cancel
              </Button>
            </div>
          ) : desktopWaiting ? (
            <div className="space-y-4 rounded-xl border border-border/70 bg-background/60 p-4 text-center text-sm">
              <div className="space-y-1">
                <p className="font-medium text-foreground">
                  {desktopWaiting.launchedInSystemBrowser
                    ? "Finish Google sign-in in your browser"
                    : "Continue Google sign-in in your browser"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {desktopWaiting.launchedInSystemBrowser
                    ? "Your default browser has been opened. Once you confirm your Google account, BuddyX will sign you in automatically."
                    : "Open this link in your default browser to complete Google sign-in and return securely to BuddyX."}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                {desktopWaiting.launchedInSystemBrowser ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      const bridge = getDesktopBridge();
                      const launched = await launchExternalBrowserAuth(
                        desktopWaiting.externalUrl,
                        bridge,
                      );
                      setDesktopWaiting((prev) =>
                        prev ? { ...prev, launchedInSystemBrowser: launched } : prev,
                      );
                      startWaitTimer(desktopWaiting.state);
                    }}
                  >
                    Re-open browser
                  </Button>
                ) : (
                  <>
                    <a
                      href={desktopWaiting.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                    >
                      Open browser sign-in
                    </a>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void copyExternalAuthUrl()}
                    >
                      Copy sign-in link
                    </Button>
                  </>
                )}
                <Button type="button" variant="ghost" size="sm" onClick={cancelDesktopWait}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : sentMessage ? (
            <div className="space-y-3 rounded-xl border border-border/70 bg-background/60 p-4 text-center text-sm">
              <p>{sentMessage}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSentMessage(null);
                  setMode("in");
                }}
              >
                Back to sign in
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-3.5">
              {mode === "up" && (
                <div className="space-y-1.5">
                  <Label htmlFor="name">Your full name</Label>
                  <Input
                    id="name"
                    className="h-10 rounded-lg"
                    placeholder="Enter your full name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  className="h-10 rounded-lg"
                  placeholder="you@example.com"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              {mode !== "reset" && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password">Password</Label>
                    {mode === "in" && (
                      <button
                        type="button"
                        className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                        onClick={() => {
                          setSentMessage(null);
                          setMode("reset");
                        }}
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <Input
                    id="password"
                    type="password"
                    className="h-10 rounded-lg"
                    placeholder="••••••••"
                    minLength={6}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              )}

              {mode !== "reset" && (
                <div className="space-y-1.5 pt-0.5">
                  <Label className="text-xs text-muted-foreground">Default voice</Label>
                  <div
                    className="grid grid-cols-3 gap-1 rounded-lg border border-border/70 bg-background/60 p-1"
                    role="group"
                    aria-label="BuddyX default voice"
                  >
                    {(["neutral", "male", "female"] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        className={`h-7 rounded-md text-xs font-medium transition-colors ${
                          voiceChoice === g
                            ? "bg-card text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                        onClick={() => selectSignInVoice(g)}
                      >
                        {g === "neutral" ? "Neutral" : g === "male" ? "Male" : "Female"}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <Button className="mt-1 h-10 w-full rounded-lg" disabled={busy || googleBusy}>
                {mode === "up"
                  ? "Create account"
                  : mode === "reset"
                    ? "Send reset link"
                    : "Sign in"}
              </Button>

              {mode !== "reset" && (
                <>
                  <div className="relative py-1 text-center text-[11px] text-muted-foreground">
                    <span className="bg-card px-2">or</span>
                    <span className="absolute inset-x-0 top-1/2 -z-10 h-px bg-border/70" />
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || googleBusy}
                    className="h-10 w-full whitespace-nowrap rounded-lg border-border bg-background/70 text-foreground hover:bg-accent"
                    onClick={() => void google()}
                  >
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                      />
                    </svg>
                    {googleBusy ? "Signing in…" : "Continue with Google"}
                  </Button>
                </>
              )}

              <button
                type="button"
                className="w-full pt-1 text-center text-xs text-muted-foreground transition-colors hover:text-foreground"
                onClick={() => {
                  setSentMessage(null);
                  setMode(mode === "in" ? "up" : "in");
                }}
              >
                {mode === "in"
                  ? "New to BuddyX? Create an account"
                  : mode === "reset"
                    ? "Back to sign in"
                    : "Already have an account? Sign in"}
              </button>
            </form>
          )}
        </div>

        <p className="mt-4 text-center text-[11px] text-muted-foreground/80">
          {PUBLIC_FOUNDER_LABEL} &amp; {CO_FOUNDER_NAME}
        </p>
      </div>
    </main>
  );
}
