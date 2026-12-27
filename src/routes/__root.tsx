import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { CornerTalkingBuddy } from "@/components/CornerTalkingBuddy";
import { QuickCaptureModal } from "@/components/QuickCaptureModal";
import { Toaster } from "@/components/ui/sonner";
import { LiveVoiceProvider } from "@/contexts/LiveVoiceContext";
import { supabase } from "@/integrations/supabase/client";
import { applyThemeMood, readStoredThemeMood } from "@/lib/theme";
import {
  buildDesktopCallbackUrl,
  captureDesktopAuthParams,
  clearStoredDesktopTargets,
  extractAuthTokensFromUrl,
  getDesktopBridge,
  readStoredDesktopTargets,
  shouldForceAccountSelect,
  stripAuthTokensFromSearch,
} from "@/lib/desktop-auth";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  const message =
    error instanceof Error && error.message
      ? error.message
      : "Something went wrong on our end. You can try refreshing or head back home.";

  return (
    <main
      role="alert"
      className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground buddy-bg"
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-card/90 p-6 text-center shadow-glow backdrop-blur-xl sm:p-8">
        <h1 className="font-display text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 break-words text-sm text-muted-foreground">{message}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex h-9 cursor-pointer items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </main>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "BuddyX" },
      {
        name: "description",
        content:
          "A voice-first personal AI assistant and friend for reminders, daily plans, study flashcards, saved library, and conversations.",
      },
      { property: "og:title", content: "BuddyX" },
      {
        property: "og:description",
        content:
          "A voice-first personal AI assistant and friend for reminders, daily plans, study flashcards, saved library, and conversations.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700&display=swap",
      },
      { rel: "icon", href: "/buddyx-logo.png", type: "image/png" },
      { rel: "alternate icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "apple-touch-icon", href: "/buddyx-logo.png" },
      { rel: "manifest", href: "/manifest.json" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground">
        <ErrorBoundary name="root_shell">{children}</ErrorBoundary>
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  // 1. On initial page load (before any route change or auth check), read desktop params
  if (typeof window !== "undefined") {
    captureDesktopAuthParams(window.location.search, getDesktopBridge());
  }

  useEffect(() => {
    const storedTheme = readStoredThemeMood();
    if (storedTheme) applyThemeMood(storedTheme);
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const bridge = getDesktopBridge();

    const maybeReturnToDesktop = (
      session: { access_token: string; refresh_token: string } | null,
    ) => {
      if (
        !session ||
        bridge?.isDesktopApp ||
        shouldForceAccountSelect(window.location.search) ||
        window.location.pathname === "/auth/callback"
      ) {
        return false;
      }
      const { callback } = readStoredDesktopTargets();
      if (!callback) return false;
      clearStoredDesktopTargets();
      window.location.replace(buildDesktopCallbackUrl(callback, session, "/chat"));
      return true;
    };

    const restoreSessionFromUrl = async (rawUrl: string, hash = "") => {
      const { accessToken, refreshToken, next } = extractAuthTokensFromUrl(rawUrl, hash);
      if (!accessToken || !refreshToken) return false;
      try {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (!error && data.session) {
          const cleanSearch = stripAuthTokensFromSearch(window.location.search);
          const targetPath = next && next.startsWith("/") ? next : "/chat";
          window.history.replaceState({}, document.title, `${targetPath}${cleanSearch}`);
          await queryClient.invalidateQueries();
          await router.navigate({ to: targetPath as "/chat", replace: true });
          return true;
        }
      } catch {
        // ignore token restore errors
      }
      return false;
    };

    void (async () => {
      try {
        const restored = await restoreSessionFromUrl(window.location.search, window.location.hash);
        if (restored) return;
        const { data } = await supabase.auth.getSession();
        maybeReturnToDesktop(data.session);
      } catch {
        // ignore
      }
    })();

    const unsubscribeBridge = bridge?.onAuthCallback?.((callbackUrl) => {
      void restoreSessionFromUrl(callbackUrl);
    });

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      if (event === "SIGNED_IN" && maybeReturnToDesktop(session)) {
        return;
      }
      void router.invalidate();
      if (event !== "SIGNED_OUT") void queryClient.invalidateQueries();
    });
    return () => {
      data.subscription.unsubscribe();
      if (typeof unsubscribeBridge === "function") unsubscribeBridge();
    };
  }, [router, queryClient]);

  return (
    <ErrorBoundary
      name="root_layout"
      resetKeys={[pathname]}
      onReset={() => {
        void queryClient.invalidateQueries();
        void router.invalidate();
      }}
    >
      <QueryClientProvider client={queryClient}>
        <LiveVoiceProvider>
          {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
          <Outlet />
          <CornerTalkingBuddy />
          <QuickCaptureModal />
          <Toaster />
        </LiveVoiceProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
