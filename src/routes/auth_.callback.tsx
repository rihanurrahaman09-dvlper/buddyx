import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { BuddyOrb } from "@/components/BuddyOrb";
import { waitForFirebaseAuth } from "@/lib/firebase-auth";

export const OAUTH_CALLBACK_MESSAGE_TYPE = "BUDDYX_OAUTH_CALLBACK";

export const Route = createFileRoute("/auth_/callback")({
  ssr: false,
  component: AuthCallbackPage,
});

function AuthCallbackPage() {
  const navigate = useNavigate();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const error = params.get("error") ?? hashParams.get("error");
    const errorDescription = params.get("error_description") ?? hashParams.get("error_description");

    if (error) {
      setErrorMessage(errorDescription || error);
      return;
    }

    let active = true;
    void (async () => {
      try {
        const user = await waitForFirebaseAuth();
        if (!active) return;
        if (user) {
          void navigate({ to: "/chat", replace: true });
          return;
        }
        setErrorMessage("No active sign-in session was found. Please sign in again.");
      } catch (err) {
        if (!active) return;
        setErrorMessage(err instanceof Error ? err.message : "Sign-in failed.");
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
        {errorMessage ? (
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
