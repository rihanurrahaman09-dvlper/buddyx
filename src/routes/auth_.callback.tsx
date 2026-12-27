import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { BuddyOrb } from "@/components/BuddyOrb";

import {
  buildDesktopCallbackUrl,
  clearStoredDesktopTargets,
  readStoredDesktopTargets,
} from "@/lib/desktop-auth";

export const OAUTH_CALLBACK_MESSAGE_TYPE = "BUDDYX_OAUTH_CALLBACK";

export const Route = createFileRoute("/auth_/callback")({
  ssr: false,
  component: AuthCallbackPage,
});

function AuthCallbackPage() {
  const navigate = useNavigate();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [desktopDeepLink, setDesktopDeepLink] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const code = params.get("code");
    const error = params.get("error") ?? hashParams.get("error");
    const errorDescription = params.get("error_description") ?? hashParams.get("error_description");

    if (window.opener && window.opener !== window) {
      window.opener.postMessage(
        {
          type: OAUTH_CALLBACK_MESSAGE_TYPE,
          code,
          error,
          errorDescription,
          hash: window.location.hash,
        },
        window.location.origin,
      );
      window.close();
      return;
    }

    if (error) {
      setErrorMessage(errorDescription || error);
      return;
    }

    let active = true;
    void (async () => {
      try {
        const { callback: desktopCallback, redirect: desktopRedirect } = readStoredDesktopTargets();
        clearStoredDesktopTargets();

        const { data, error: sessionError } = await supabase.auth.getSession();
        if (!active) return;
        if (sessionError) {
          setErrorMessage(sessionError.message);
          return;
        }

        let session = data.session;
        if (!session && code) {
          const { data: exchanged, error: exchangeError } =
            await supabase.auth.exchangeCodeForSession(code);
          if (!active) return;
          if (exchangeError || !exchanged.session) {
            setErrorMessage(exchangeError?.message || "Could not complete Google sign-in.");
            return;
          }
          session = exchanged.session;
        }

        if (session) {
          if (desktopCallback) {
            window.location.replace(buildDesktopCallbackUrl(desktopCallback, session, "/chat"));
            return;
          }
          if (desktopRedirect) {
            const deepLinkUrl = buildDesktopCallbackUrl(desktopRedirect, session, "/chat");
            setDesktopDeepLink(deepLinkUrl);
            try {
              window.location.replace(deepLinkUrl);
            } catch {
              // ignore
            }
            return;
          }
          void navigate({ to: "/chat", replace: true });
          return;
        }

        setErrorMessage("No sign-in session was returned. Please try again.");
      } catch (err) {
        if (!active) return;
        setErrorMessage(err instanceof Error ? err.message : "Google sign-in failed.");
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
          <BuddyOrb talking={!errorMessage && !desktopDeepLink} />
        </div>
        {desktopDeepLink ? (
          <div className="space-y-4">
            <h1 className="font-display text-xl font-semibold">Signed in!</h1>
            <p className="text-sm text-muted-foreground">
              Click here to open BuddyXBrain Desktop App.
            </p>
            <a
              href={desktopDeepLink}
              className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground shadow-lg transition-colors hover:bg-primary/90"
            >
              Open BuddyXBrain
            </a>
          </div>
        ) : errorMessage ? (
          <>
            <h1 className="font-display text-xl font-semibold">Sign-in didn&apos;t finish</h1>
            <p className="mt-2 break-words text-sm text-muted-foreground">{errorMessage}</p>
            <Link
              to="/auth"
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
