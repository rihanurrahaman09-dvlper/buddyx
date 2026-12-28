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
import { toast } from "sonner";
import { onAuthStateChanged } from "firebase/auth";
import { FirebaseAuthProvider } from "@/contexts/FirebaseAuthContext";
import { LiveVoiceProvider } from "@/contexts/LiveVoiceContext";
import { VisionProvider } from "@/vision";
import { getFirebaseAuth, isFirebaseConfigured } from "@/lib/firebase";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import { applyThemeMood, readStoredThemeMood } from "@/lib/theme";
import {
  captureDesktopAuthParams,
  extractDesktopAuthCallback,
  getDesktopBridge,
  isElectronDesktopEnvironment,
} from "@/lib/desktop-auth";
import { completeElectronDesktopCallback } from "@/lib/desktop-callback-handler";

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

  const message = sanitizeUserErrorMessage(
    error,
    "Something went wrong on our end. You can try refreshing or head back home.",
  );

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
        href: "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Outfit:wght@500;600;700&display=swap",
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "alternate icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "apple-touch-icon", href: "/buddyx-icon-192.png" },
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
      if (import.meta.env.PROD) {
        void navigator.serviceWorker.register("/sw.js").catch(() => {});
      } else {
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {});
        if ("caches" in window) {
          void caches
            .keys()
            .then((keys) =>
              Promise.all(
                keys.filter((k) => k.startsWith("buddyx-shell-")).map((k) => caches.delete(k)),
              ),
            )
            .catch(() => {});
        }
      }
    }

    const bridge = getDesktopBridge();
    const handleDesktopCallbackUrl = async (urlOrSearch: string, hash = "") => {
      const result = await completeElectronDesktopCallback(urlOrSearch, hash, {
        stripCurrentUrl: true,
      });
      if (result.status === "ignored") return;
      if (result.status === "authenticated") {
        window.dispatchEvent(new CustomEvent("buddyx:desktop-auth-completed", { detail: result }));
        void queryClient.invalidateQueries();
        void router.invalidate();
        toast.success("Signed in with Google");
        void router.navigate({ to: result.nextPath as never, replace: true });
        return;
      }
      window.dispatchEvent(new CustomEvent("buddyx:desktop-auth-error", { detail: result }));
      toast.error(result.message);
    };

    const unsubscribeBridge =
      typeof bridge?.onAuthCallback === "function"
        ? bridge.onAuthCallback((callbackUrl) => {
            void handleDesktopCallbackUrl(callbackUrl);
          })
        : undefined;

    if (typeof window !== "undefined" && isElectronDesktopEnvironment(bridge)) {
      const parsedLocation = extractDesktopAuthCallback(
        window.location.search,
        window.location.hash,
      );
      if (parsedLocation.idToken || parsedLocation.oauthAccessToken) {
        void handleDesktopCallbackUrl(window.location.search, window.location.hash);
      }
    }

    if (!isFirebaseConfigured) {
      return () => {
        if (typeof unsubscribeBridge === "function") unsubscribeBridge();
      };
    }
    let lastUid: string | null | undefined = undefined;
    const unsubscribe = onAuthStateChanged(getFirebaseAuth(), (user) => {
      const nextUid = user?.uid ?? null;
      if (lastUid === undefined) {
        lastUid = nextUid;
        return;
      }
      if (nextUid === lastUid) return;
      lastUid = nextUid;
      void router.invalidate();
      if (nextUid) void queryClient.invalidateQueries();
    });
    return () => {
      unsubscribe();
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
        <FirebaseAuthProvider>
          <LiveVoiceProvider>
            <VisionProvider>
              {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
              <Outlet />
              <CornerTalkingBuddy />
              <QuickCaptureModal />
              <Toaster />
            </VisionProvider>
          </LiveVoiceProvider>
        </FirebaseAuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
