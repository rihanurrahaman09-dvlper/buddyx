import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { BuddyOrb } from "@/components/BuddyOrb";
import {
  clearStoredDesktopTargets,
  extractDesktopAuthCallback,
  getDesktopBridge,
  isElectronDesktopEnvironment,
  readStoredDesktopTargets,
  stripAuthParamsFromCurrentUrl,
} from "@/lib/desktop-auth";
import {
  buildDesktopHandoffUrls,
  completeElectronDesktopCallback,
  deliverDesktopAuthResult,
  mapDesktopErrorToFriendlyMessage,
} from "@/lib/desktop-callback-handler";
import {
  clearPendingWebGoogleRedirect,
  completeGoogleRedirectSignIn,
  ensureCurrentFirebaseUserProfile,
  getFriendlyFirebaseAuthError,
  readPendingWebGoogleRedirect,
  resolveWebRedirectTargetPath,
  signOutFirebase,
  waitForFirebaseAuth,
} from "@/lib/firebase-auth";

export const OAUTH_CALLBACK_MESSAGE_TYPE = "BUDDYX_OAUTH_CALLBACK";

export const Route = createFileRoute("/auth_/callback")({
  ssr: false,
  component: AuthCallbackPage,
});

function AuthCallbackPage() {
  const navigate = useNavigate();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [handoffUrls, setHandoffUrls] = useState<{
    deepLinkUrl: string;
    localCallbackUrl: string | null;
  } | null>(null);
  const initialExtractedRef = useRef<ReturnType<typeof extractDesktopAuthCallback> | null>(null);
  const initialTargetsRef = useRef<ReturnType<typeof readStoredDesktopTargets> | null>(null);
  const initialPendingWebRedirectRef = useRef<
    ReturnType<typeof readPendingWebGoogleRedirect> | undefined
  >(undefined);
  const initialTargetNextRef = useRef<string | null>(null);

  useEffect(() => {
    const bridge = getDesktopBridge();
    const isElectronApp = isElectronDesktopEnvironment(bridge);
    if (!initialExtractedRef.current) {
      initialExtractedRef.current = extractDesktopAuthCallback(
        window.location.search,
        window.location.hash,
      );
    }
    if (!initialTargetsRef.current) {
      initialTargetsRef.current = readStoredDesktopTargets();
    }
    if (initialPendingWebRedirectRef.current === undefined) {
      initialPendingWebRedirectRef.current = readPendingWebGoogleRedirect();
    }
    const extracted = initialExtractedRef.current;
    if (!initialTargetNextRef.current) {
      initialTargetNextRef.current = resolveWebRedirectTargetPath(
        window.location.search,
        initialPendingWebRedirectRef.current,
        extracted.next || "/chat",
      );
    }
    const pendingWebRedirect = initialPendingWebRedirectRef.current;
    const targetNextPath = initialTargetNextRef.current;

    let active = true;
    void (async () => {
      try {
        if (isElectronApp && (extracted.idToken || extracted.oauthAccessToken || extracted.error)) {
          const result = await completeElectronDesktopCallback(
            window.location.search,
            window.location.hash,
            { stripCurrentUrl: true },
          );
          if (!active) return;
          if (result.status === "authenticated") {
            void navigate({ to: result.nextPath as never, replace: true });
            return;
          }
          if (result.status === "error") {
            setErrorMessage(result.message);
            return;
          }
        }

        if (extracted.error) {
          clearPendingWebGoogleRedirect();
          stripAuthParamsFromCurrentUrl();
          setErrorMessage(
            mapDesktopErrorToFriendlyMessage(extracted.error, extracted.errorDescription),
          );
          return;
        }

        const redirectResult = await completeGoogleRedirectSignIn();
        if (!active) return;
        if (redirectResult) {
          clearPendingWebGoogleRedirect();
          const targets = initialTargetsRef.current ?? readStoredDesktopTargets();
          if (!isElectronApp && (targets.callback || targets.redirect)) {
            if (!redirectResult.idToken && !redirectResult.oauthAccessToken) {
              setErrorMessage(
                "Google sign-in did not return an OAuth credential for BuddyX Desktop. Please try again.",
              );
              return;
            }
            const urls = buildDesktopHandoffUrls({
              idToken: redirectResult.idToken,
              oauthAccessToken: redirectResult.oauthAccessToken,
              callbackTarget: targets.callback,
              redirectTarget: targets.redirect,
              state: targets.state,
              next: extracted.next || targetNextPath,
            });
            clearStoredDesktopTargets();
            stripAuthParamsFromCurrentUrl();
            await signOutFirebase().catch(() => {});
            if (!active) return;
            setHandoffUrls({
              deepLinkUrl: urls.deepLinkUrl,
              localCallbackUrl: urls.localCallbackUrl,
            });
            deliverDesktopAuthResult(urls);
            return;
          }
          void navigate({ to: targetNextPath as never, replace: true });
          return;
        }

        const user = await waitForFirebaseAuth();
        if (!active) return;
        clearPendingWebGoogleRedirect();
        if (user) {
          await ensureCurrentFirebaseUserProfile(user).catch(() => {});
          if (!active) return;
          void navigate({ to: targetNextPath as never, replace: true });
          return;
        }
        if (pendingWebRedirect) {
          setErrorMessage(
            "Google redirect did not complete in this browser session. Return to sign in to retry or use a Google sign-in window.",
          );
          return;
        }
        setErrorMessage("No active sign-in session was found. Please sign in again.");
      } catch (err) {
        if (!active) return;
        clearPendingWebGoogleRedirect();
        setErrorMessage(getFriendlyFirebaseAuthError(err));
      }
    })();

    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4 text-foreground buddy-bg">
      <div className="w-full max-w-sm rounded-3xl border bg-card/80 p-8 text-center shadow-glow backdrop-blur-xl">
        <div className="mb-4 flex justify-center">
          <BuddyOrb talking={!errorMessage} />
        </div>
        {handoffUrls ? (
          <>
            <h1 className="font-display text-xl font-semibold">Return to BuddyX Desktop</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Google sign-in succeeded. Open BuddyX Desktop to finish connecting your account.
            </p>
            <div className="mt-6 flex flex-col gap-2">
              <a
                href={handoffUrls.deepLinkUrl}
                className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                Open BuddyX Desktop
              </a>
              {handoffUrls.localCallbackUrl && (
                <a
                  href={handoffUrls.localCallbackUrl}
                  className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                >
                  Complete via local desktop callback
                </a>
              )}
            </div>
          </>
        ) : errorMessage ? (
          <>
            <h1 className="font-display text-xl font-semibold">Sign-in didn&apos;t finish</h1>
            <p className="mt-2 break-words text-sm text-muted-foreground">{errorMessage}</p>
            <Link
              to="/auth"
              search={
                initialTargetNextRef.current && initialTargetNextRef.current !== "/chat"
                  ? ({ next: initialTargetNextRef.current } as never)
                  : undefined
              }
              className="mt-6 inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Back to sign in
            </Link>
          </>
        ) : (
          <>
            <h1 className="font-display text-xl font-semibold">Completing sign-in…</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Connecting your BuddyX account. This window will continue automatically.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
