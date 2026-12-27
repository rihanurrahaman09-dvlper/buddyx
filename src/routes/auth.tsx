import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BuddyLogo } from "@/components/BuddyLogo";
import { CO_FOUNDER_NAME, PUBLIC_FOUNDER_LABEL } from "@/lib/founder";
import { readStoredBotGender, writeStoredBotGender } from "@/lib/voice-tts";
import type { BotGender } from "@/lib/workspace";
import {
  buildDesktopCallbackUrl,
  buildExternalAuthStartUrl,
  captureDesktopAuthParams,
  clearStoredDesktopTargets,
  extractAuthTokensFromUrl,
  getDesktopBridge,
  readStoredDesktopTargets,
  shouldForceAccountSelect,
  stripAuthTokensFromSearch,
} from "@/lib/desktop-auth";

const OAUTH_CALLBACK_MESSAGE_TYPE = "BUDDYX_OAUTH_CALLBACK";
const PENDING_VOICE_STORAGE_KEY = "buddyx:pending-bot-gender";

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
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [voiceChoice, setVoiceChoice] = useState<BotGender>("neutral");
  const navigate = useNavigate();
  const popupWatchRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const autoAuthStartedRef = useRef(false);

  function selectSignInVoice(gender: BotGender) {
    setVoiceChoice(gender);
    writeStoredBotGender(gender);
    try {
      window.localStorage.setItem(PENDING_VOICE_STORAGE_KEY, gender);
    } catch {
      // ignore storage errors
    }
  }

  useEffect(() => {
    setVoiceChoice(readStoredBotGender());

    const urlParams = new URLSearchParams(window.location.search);
    const startAuth = urlParams.get("start_auth") === "1";
    const bridge = getDesktopBridge();

    captureDesktopAuthParams(window.location.search, bridge);

    const forceAccountSelect = shouldForceAccountSelect(window.location.search);

    const checkAndReturnDesktop = async (
      sessionParam?: { access_token: string; refresh_token: string } | null,
    ) => {
      if (bridge?.isDesktopApp || forceAccountSelect) return false;
      const { callback } = readStoredDesktopTargets();
      if (!callback) return false;
      const session = sessionParam ?? (await supabase.auth.getSession()).data.session;
      if (session) {
        clearStoredDesktopTargets();
        window.location.replace(buildDesktopCallbackUrl(callback, session, "/chat"));
        return true;
      }
      return false;
    };

    const checkAndRestoreTokens = async (accessToken: string, refreshToken: string) => {
      try {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (!error && data.session) {
          const returned = await checkAndReturnDesktop(data.session);
          if (returned) return;

          const cleanSearch = stripAuthTokensFromSearch(window.location.search);
          window.history.replaceState({}, document.title, `/chat${cleanSearch}`);
          void navigate({ to: "/chat", replace: true });
        }
      } catch {
        // ignore restoration errors
      }
    };

    const { accessToken: qToken, refreshToken: qRefresh } = extractAuthTokensFromUrl(
      window.location.search,
      window.location.hash,
    );
    if (qToken && qRefresh) {
      void checkAndRestoreTokens(qToken, qRefresh);
    } else {
      void (async () => {
        if (forceAccountSelect && !bridge?.isDesktopApp) {
          await supabase.auth.signOut({ scope: "local" }).catch(() => {});
          if (startAuth && !autoAuthStartedRef.current) {
            autoAuthStartedRef.current = true;
            void google();
          }
          return;
        }
        const returned = await checkAndReturnDesktop();
        if (!returned && startAuth && !bridge?.isDesktopApp && !autoAuthStartedRef.current) {
          autoAuthStartedRef.current = true;
          void google();
        }
      })();
    }

    if (bridge?.onAuthCallback) {
      const unsubscribe = bridge.onAuthCallback((callbackUrl) => {
        const { accessToken: dToken, refreshToken: dRefresh } =
          extractAuthTokensFromUrl(callbackUrl);
        if (dToken && dRefresh) {
          void checkAndRestoreTokens(dToken, dRefresh);
        }
      });
      return () => {
        if (typeof unsubscribe === "function") unsubscribe();
      };
    }
  }, [navigate]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin) return;
      const payload = event.data as {
        type?: string;
        code?: string | null;
        error?: string | null;
        errorDescription?: string | null;
        hash?: string;
      } | null;
      if (!payload || payload.type !== OAUTH_CALLBACK_MESSAGE_TYPE) return;

      if (popupWatchRef.current) {
        clearInterval(popupWatchRef.current);
        popupWatchRef.current = undefined;
      }

      if (payload.error) {
        setGoogleBusy(false);
        toast.error(payload.errorDescription || payload.error || "Google sign-in failed");
        return;
      }

      void (async () => {
        try {
          if (payload.code) {
            const { data, error } = await supabase.auth.exchangeCodeForSession(payload.code);
            if (error || !data.session) {
              toast.error(error?.message || "Could not complete Google sign-in");
              return;
            }
            void navigate({ to: "/chat", replace: true });
            return;
          }

          if (payload.hash) {
            const hashParams = new URLSearchParams(payload.hash.replace(/^#/, ""));
            const accessToken = hashParams.get("access_token");
            const refreshToken = hashParams.get("refresh_token");
            if (accessToken && refreshToken) {
              const { error } = await supabase.auth.setSession({
                access_token: accessToken,
                refresh_token: refreshToken,
              });
              if (error) {
                toast.error(error.message || "Could not complete Google sign-in");
                return;
              }
              void navigate({ to: "/chat", replace: true });
              return;
            }
          }

          toast.error(
            "Google sign-in did not return a session. Try email sign-in or open the app in a new tab.",
          );
        } finally {
          setGoogleBusy(false);
        }
      })();
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      if (popupWatchRef.current) clearInterval(popupWatchRef.current);
    };
  }, [navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    if (mode === "up") {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin, data: { name: name.trim() } },
      });
      if (error) toast.error(error.message);
      else if (data.session) void navigate({ to: "/chat", replace: true });
      else setSent(true);
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) toast.error(error.message);
      else {
        void navigate({ to: "/chat", replace: true });
      }
    }
    setBusy(false);
  }

  async function google() {
    setGoogleBusy(true);
    const bridge = getDesktopBridge();

    if (bridge?.isDesktopApp && bridge?.openExternalAuth) {
      bridge.openExternalAuth(buildExternalAuthStartUrl(window.location.origin));
      toast.info("Finish Google sign-in in your browser to continue in BuddyX.");
      setGoogleBusy(false);
      return;
    }

    const inIframe = window.self !== window.top;
    const redirectTo = `${window.location.origin}/auth/callback`;

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        queryParams: { prompt: "select_account" },
        skipBrowserRedirect: inIframe,
      },
    });

    if (error) {
      setGoogleBusy(false);
      toast.error(error.message || "Google sign-in failed");
      return;
    }

    if (inIframe) {
      if (!data?.url) {
        setGoogleBusy(false);
        toast.error("Could not start Google sign-in.");
        return;
      }
      const width = 520;
      const height = 660;
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
      const popup = window.open(
        data.url,
        "buddyx_google_oauth",
        `width=${width},height=${height},left=${left},top=${top},popup=yes`,
      );
      if (!popup) {
        setGoogleBusy(false);
        toast.error("Please allow pop-ups in your browser to sign in with Google.");
        return;
      }
      if (popupWatchRef.current) clearInterval(popupWatchRef.current);
      popupWatchRef.current = setInterval(() => {
        if (popup.closed) {
          clearInterval(popupWatchRef.current);
          popupWatchRef.current = undefined;
          setGoogleBusy(false);
        }
      }, 400);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-8 buddy-bg">
      <div className="buddy-panel-enter w-full max-w-sm rounded-3xl border border-border/80 bg-card/90 p-6 shadow-glow backdrop-blur-xl sm:p-7">
        <div className="mb-6 flex flex-col items-center text-center">
          <BuddyLogo state={googleBusy || busy ? "thinking" : "listening"} size={54} />
          <h1 className="mt-3.5 font-display text-2xl font-bold tracking-tight">BuddyX</h1>
          <p className="mt-1 text-xs text-muted-foreground">Personal voice &amp; AI workspace</p>
        </div>

        {sent ? (
          <div className="space-y-3 rounded-2xl border bg-background/70 p-4 text-center text-sm">
            <p>Check your email to confirm your account, then sign back in.</p>
            <Button variant="outline" size="sm" onClick={() => setSent(false)}>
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
                  className="h-10"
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
                className="h-10"
                placeholder="you@example.com"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                className="h-10"
                placeholder="••••••••"
                minLength={6}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">BuddyX default voice</Label>
              <div
                className="grid grid-cols-3 gap-1.5"
                role="group"
                aria-label="BuddyX default voice"
              >
                {(["neutral", "male", "female"] as const).map((g) => (
                  <Button
                    key={g}
                    type="button"
                    size="sm"
                    variant={voiceChoice === g ? "default" : "outline"}
                    className="h-8 text-xs"
                    onClick={() => selectSignInVoice(g)}
                  >
                    {g === "neutral" ? "Neutral" : g === "male" ? "Male" : "Female"}
                  </Button>
                ))}
              </div>
            </div>

            <Button className="h-10 w-full rounded-xl" disabled={busy || googleBusy}>
              {mode === "up" ? "Create account" : "Sign in"}
            </Button>

            <div className="relative py-1 text-center text-[11px] text-muted-foreground">
              <span className="bg-card px-2">or</span>
              <span className="absolute inset-x-0 top-1/2 -z-10 h-px bg-border/70" />
            </div>

            <Button
              type="button"
              variant="outline"
              disabled={busy || googleBusy}
              className="h-10 w-full rounded-xl border-[#747775]/40 bg-[#FFFFFF] text-[#1F1F1F] hover:bg-[#f2f2f2] hover:text-[#1F1F1F]"
              onClick={google}
            >
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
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
              {googleBusy ? "Signing in with Google…" : "Continue with Google"}
            </Button>

            <button
              type="button"
              className="w-full pt-1 text-center text-xs text-muted-foreground transition-colors hover:text-foreground"
              onClick={() => setMode(mode === "in" ? "up" : "in")}
            >
              {mode === "in"
                ? "New to BuddyX? Create an account"
                : "Already have an account? Sign in"}
            </button>
          </form>
        )}

        <div className="mt-5 rounded-2xl border border-border/60 bg-background/50 px-3 py-2 text-center text-[11px] text-muted-foreground">
          <div className="space-y-0.5">
            <p>
              <span className="font-semibold text-foreground">Founder:</span>{" "}
              <span className="font-medium text-foreground">{PUBLIC_FOUNDER_LABEL}</span>
            </p>
            <p>
              <span className="font-semibold text-foreground">Co-Founder:</span>{" "}
              <span className="font-medium text-foreground">{CO_FOUNDER_NAME}</span>
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
