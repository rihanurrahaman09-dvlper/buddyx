import { useEffect, useRef, useState } from "react";
import {
  createFileRoute,
  isRedirect,
  Link,
  Outlet,
  redirect,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Brain,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Gamepad2,
  ListTodo,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Phone,
  ScanFace,
  Settings,
  Sun,
  Timer,
  Video,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { AlarmAlertOverlay } from "@/components/AlarmAlertOverlay";
import { BuddyLogo } from "@/components/BuddyLogo";
import { GlobalCaptureBar } from "@/components/GlobalCaptureBar";
import { OnboardingModal } from "@/components/OnboardingModal";
import { Button } from "@/components/ui/button";
import { VisionProvider } from "@/vision";
import {
  readStoredFollowUps,
  useBuddyVoice,
  writeStoredFollowUps,
} from "@/contexts/LiveVoiceContext";
import { useDeviceMode } from "@/hooks/use-device";
import { signOutFirebase, waitForFirebaseAuth } from "@/lib/firebase-auth";
import { getUserProfile } from "@/lib/firebase-profile";
import {
  claimActiveReminder,
  fetchActiveReminders,
  fetchFolders,
  fetchWorkspaceSettings,
} from "@/lib/firestore-client";
import { formatFounderLine } from "@/lib/founder";
import { writeStoredPreferredLanguage } from "@/lib/language";
import { readCachedAlarms, writeCachedAlarms } from "@/lib/offline-store";
import { applyThemeMood, readStoredThemeMood } from "@/lib/theme";
import { changeWorkspace } from "@/lib/workspace.functions";
import { defaultSettings, nextReminder, type BotGender } from "@/lib/workspace";

const PENDING_VOICE_STORAGE_KEY = "buddyx:pending-bot-gender";

function AuthPendingShell() {
  return (
    <main className="grid min-h-dvh place-items-center bg-background px-4 text-foreground buddy-bg">
      <div className="buddy-panel-enter flex flex-col items-center gap-3.5 text-center">
        <BuddyLogo state="speaking" size={58} />
        <div className="space-y-0.5">
          <p className="font-display text-lg font-semibold tracking-tight">BuddyX</p>
          <p className="text-xs text-muted-foreground">Getting your workspace ready…</p>
        </div>
      </div>
    </main>
  );
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const redirectToAuth = () => {
      const rawSearch =
        location.searchStr || (typeof window !== "undefined" ? window.location.search : "");
      const params = new URLSearchParams(rawSearch.replace(/^\?/, ""));
      if (
        params.get("start_auth") === "1" ||
        params.get("desktop_callback") ||
        params.get("desktop_redirect") ||
        params.get("access_token") ||
        params.get("token") ||
        params.get("auth_token")
      ) {
        return redirect({
          to: "/auth",
          search: Object.fromEntries(params.entries()) as never,
        });
      }
      return redirect({ to: "/auth" });
    };

    try {
      const user = await waitForFirebaseAuth();
      if (!user) throw redirectToAuth();
    } catch (error) {
      if (isRedirect(error)) throw error;
      throw redirectToAuth();
    }
  },
  pendingComponent: AuthPendingShell,
  component: AuthenticatedShell,
});

const navItems = [
  { to: "/chat", short: "Home", label: "Assistant", icon: MessageSquare },
  { to: "/games", short: "Games", label: "Games", icon: Gamepad2 },
  { to: "/capture", short: "Capture", label: "Capture & Record", icon: Video },
  { to: "/calendar", short: "Alarms", label: "Calendar", icon: CalendarDays },
  { to: "/focus", short: "Timer", label: "Timer & Focus", icon: Timer },
  { to: "/planner", short: "Plan", label: "Planner", icon: ListTodo },
  { to: "/files", short: "Files", label: "Files", icon: Folder },
  { to: "/brain", short: "Brain", label: "Memory", icon: Brain },
  { to: "/vision", short: "Vision", label: "Vision", icon: ScanFace },
  { to: "/settings", short: "Style", label: "Settings", icon: Settings },
] as const;

function AuthenticatedShell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const voiceCtx = useBuddyVoice();
  const device = useDeviceMode();
  const updateWsFn = useServerFn(changeWorkspace);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [filesFoldersOpen, setFilesFoldersOpen] = useState(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [localTheme, setLocalTheme] = useState<"light" | "dark">(() =>
    readStoredThemeMood() === "light" ? "light" : "dark",
  );
  const alarming = useRef(false);
  const pendingVoiceSyncedRef = useRef(false);
  const volumeSyncedRef = useRef(false);

  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: async () => {
      const user = await waitForFirebaseAuth();
      if (!user) return null;
      return getUserProfile(user.uid);
    },
  });

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: fetchWorkspaceSettings,
  });

  const folders = useQuery({
    queryKey: ["folders"],
    queryFn: fetchFolders,
  });

  const reminders = useQuery({
    queryKey: ["reminders"],
    queryFn: fetchActiveReminders,
  });

  const authUser = useQuery({
    queryKey: ["auth-user"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const user = await waitForFirebaseAuth();
      if (!user) return null;
      return {
        id: user.uid,
        uid: user.uid,
        email: user.email,
        emailVerified: user.emailVerified,
        displayName: user.displayName,
        photoURL: user.photoURL,
      };
    },
  });

  const settings = workspace.data ?? defaultSettings;
  const displayName = profile.data?.nickname || profile.data?.name || "friend";
  const founderInfo = formatFounderLine(authUser.data?.email);

  const {
    setAvatarKind,
    setAnimeCharacterId,
    setAvatarGender,
    setAvatarStyle,
    setAvatarColor,
    setAvatarAccessory,
    setWakePhrase,
    setVoiceTuning,
    setPreferredLanguage,
    setFocusAutoMusic,
    setRobotVolume,
    setMediaVolume,
    setQuickCaptureOpen,
    setAuthenticated,
    setUserDisplayName,
    triggerAlarm,
    isOnline,
  } = voiceCtx;

  useEffect(() => {
    setUserDisplayName(displayName);
  }, [displayName, setUserDisplayName]);

  useEffect(() => {
    setAuthenticated(true);
    return () => setAuthenticated(false);
  }, [setAuthenticated]);

  useEffect(() => {
    const resolvedTheme = workspace.data?.theme ?? readStoredThemeMood() ?? settings.theme;
    applyThemeMood(resolvedTheme);
    setLocalTheme(resolvedTheme === "light" ? "light" : "dark");
    setAvatarKind(settings.avatarKind);
    setAnimeCharacterId(settings.animeCharacterId);
    setAvatarStyle(settings.robotStyle);
    setAvatarColor(settings.robotColor);
    setAvatarAccessory(settings.avatarAccessory);
    setWakePhrase(settings.customWakeWord);
    setVoiceTuning(settings.voiceTuning);
    setFocusAutoMusic(settings.focusAutoMusic);
    if (workspace.isSuccess) {
      const prefLang = settings.userInfo.preferredLanguage.trim() || "English";
      setPreferredLanguage(prefLang);
      writeStoredPreferredLanguage(prefLang);
    }

    if (workspace.isSuccess && !volumeSyncedRef.current) {
      volumeSyncedRef.current = true;
      setRobotVolume(settings.robotVolume);
      setMediaVolume(settings.mediaVolume);
    }

    if (workspace.isSuccess && !pendingVoiceSyncedRef.current) {
      pendingVoiceSyncedRef.current = true;
      let pendingVoice: string | null = null;
      try {
        pendingVoice = window.localStorage.getItem(PENDING_VOICE_STORAGE_KEY);
        window.localStorage.removeItem(PENDING_VOICE_STORAGE_KEY);
      } catch {
        pendingVoice = null;
      }
      if (
        (pendingVoice === "male" || pendingVoice === "female" || pendingVoice === "neutral") &&
        pendingVoice !== settings.botGender
      ) {
        const chosen = pendingVoice as BotGender;
        setAvatarGender(chosen);
        void updateWsFn({ data: { settings: { botGender: chosen }, undo: false } })
          .then((next) => qc.setQueryData(["workspace"], next))
          .catch(() => {});
      } else {
        setAvatarGender(settings.botGender);
      }
    } else if (!workspace.isSuccess) {
      setAvatarGender(settings.botGender);
    } else {
      setAvatarGender(settings.botGender);
    }
  }, [
    workspace.isSuccess,
    workspace.data?.theme,
    settings.theme,
    settings.avatarKind,
    settings.animeCharacterId,
    settings.botGender,
    settings.robotStyle,
    settings.robotColor,
    settings.avatarAccessory,
    settings.customWakeWord,
    settings.voiceTuning,
    settings.userInfo.preferredLanguage,
    settings.focusAutoMusic,
    settings.robotVolume,
    settings.mediaVolume,
    setAvatarKind,
    setAnimeCharacterId,
    setAvatarGender,
    setAvatarStyle,
    setAvatarColor,
    setAvatarAccessory,
    setWakePhrase,
    setVoiceTuning,
    setPreferredLanguage,
    setFocusAutoMusic,
    setRobotVolume,
    setMediaVolume,
    updateWsFn,
    qc,
  ]);

  useEffect(() => {
    if (reminders.data) {
      writeCachedAlarms(
        reminders.data.map((r) => ({
          id: r.id,
          title: r.title,
          due_at: r.due_at,
          recurrence: r.recurrence,
        })),
      );
    }
  }, [reminders.data]);

  useEffect(() => {
    const id = setInterval(async () => {
      if (alarming.current) return;
      alarming.current = true;
      try {
        const followUps = readStoredFollowUps();
        const dueFollowUp = followUps.find((entry) => entry.dueAtMs <= Date.now());
        if (dueFollowUp) {
          writeStoredFollowUps(followUps.filter((entry) => entry.id !== dueFollowUp.id));
          triggerAlarm({
            id: dueFollowUp.id,
            title: dueFollowUp.title,
            due_at: new Date().toISOString(),
            recurrence: "once",
            mode: "followup",
            triggeredAt: Date.now(),
          });
          return;
        }

        if (typeof navigator !== "undefined" && !navigator.onLine) {
          const cached = readCachedAlarms();
          const dueCached = cached.find((r) => new Date(r.due_at).getTime() <= Date.now());
          if (dueCached) {
            const next = nextReminder(dueCached.due_at, dueCached.recurrence);
            const updated = next
              ? cached.map((item) => (item.id === dueCached.id ? { ...item, due_at: next } : item))
              : cached.filter((item) => item.id !== dueCached.id);
            writeCachedAlarms(updated);
            triggerAlarm({
              id: dueCached.id,
              title: dueCached.title,
              due_at: dueCached.due_at,
              recurrence: dueCached.recurrence,
              mode: "alarm",
              triggeredAt: Date.now(),
            });
          }
          return;
        }

        for (const r of reminders.data ?? []) {
          if (new Date(r.due_at).getTime() > Date.now()) continue;
          const next = nextReminder(r.due_at, r.recurrence);
          const claimed = await claimActiveReminder(r.id, r.due_at, next);
          if (!claimed) continue;
          triggerAlarm({
            id: r.id,
            title: r.title,
            due_at: r.due_at,
            recurrence: r.recurrence,
            mode: "alarm",
            triggeredAt: Date.now(),
          });
          void qc.invalidateQueries({ queryKey: ["reminders"] });
          break;
        }
      } finally {
        alarming.current = false;
      }
    }, 5000);
    return () => clearInterval(id);
  }, [reminders.data, qc, triggerAlarm]);

  function toggleThemeQuick() {
    const nextTheme = localTheme === "light" ? "dark" : "light";
    setLocalTheme(nextTheme);
    applyThemeMood(nextTheme);
    const prev = qc.getQueryData<typeof settings>(["workspace"]);
    if (prev) {
      qc.setQueryData(["workspace"], { ...prev, theme: nextTheme });
    }
    void updateWsFn({ data: { settings: { theme: nextTheme }, undo: false } })
      .then((next) => qc.setQueryData(["workspace"], next))
      .catch(() => {});
  }

  async function signOut() {
    voiceCtx.stopVoice();
    await signOutFirebase();
    await qc.cancelQueries();
    qc.clear();
    void navigate({ to: "/auth", replace: true });
  }

  const showOnboarding =
    workspace.isSuccess && !settings.userInfo.onboardingDone && !onboardingDismissed;

  return (
    <VisionProvider>
      <div
        className={`assistant-shell ${
          !device.isMobile && settings.side === "right" ? "assistant-shell-right" : ""
        } ${settings.compact ? "assistant-compact" : ""}`}
      >
        {drawerOpen && (
          <div
            className="fixed inset-0 z-30 bg-background/80 backdrop-blur-xs md:hidden"
            onClick={() => setDrawerOpen(false)}
          />
        )}

        <aside className={`assistant-sidebar ${drawerOpen ? "assistant-sidebar-open" : ""}`}>
          <div className="flex items-center justify-between border-b px-3.5 py-3">
            <Link
              to="/chat"
              onClick={() => setDrawerOpen(false)}
              className="flex items-center gap-2.5 rounded-xl transition-opacity hover:opacity-90"
            >
              <BuddyLogo
                state={voiceCtx.avatarState}
                robotStyle={settings.robotStyle}
                robotColor={settings.robotColor}
                avatarKind={settings.avatarKind}
                animeCharacterId={settings.animeCharacterId}
                size={36}
              />
              <div>
                <p className="font-display text-base font-semibold leading-tight">BuddyX</p>
                <p className="text-[11px] text-muted-foreground">AI Companion</p>
              </div>
            </Link>
            <Button
              className="md:hidden"
              size="icon"
              variant="ghost"
              aria-label="Close navigation"
              onClick={() => setDrawerOpen(false)}
            >
              <X className="size-4" />
            </Button>
          </div>

          <nav
            className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2.5"
            aria-label="Workspace pages"
          >
            {navItems.map((item) => {
              const active =
                item.to === "/files"
                  ? pathname.startsWith("/files")
                  : pathname === item.to || pathname.startsWith(`${item.to}/`);
              const Icon = item.icon;
              const isFilesWithFolders = item.to === "/files" && (folders.data?.length ?? 0) > 0;
              return (
                <div key={item.to}>
                  <div className="flex items-center gap-0.5">
                    <Link
                      to={item.to}
                      onClick={() => setDrawerOpen(false)}
                      className={`flex min-w-0 flex-1 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition-colors ${
                        active
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                      }`}
                    >
                      <Icon className={`size-4 shrink-0 ${active ? "text-primary" : ""}`} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                    {isFilesWithFolders && (
                      <button
                        type="button"
                        aria-label={filesFoldersOpen ? "Collapse folders" : "Expand folders"}
                        aria-expanded={filesFoldersOpen}
                        onClick={() => setFilesFoldersOpen((prev) => !prev)}
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
                      >
                        {filesFoldersOpen ? (
                          <ChevronDown className="size-4" />
                        ) : (
                          <ChevronRight className="size-4" />
                        )}
                      </button>
                    )}
                  </div>

                  {isFilesWithFolders && filesFoldersOpen && (
                    <div className="mt-1 ml-4 space-y-0.5 border-l pl-2">
                      {folders.data?.map((folder) => {
                        const folderActive = pathname === `/files/${folder.id}`;
                        return (
                          <Link
                            key={folder.id}
                            to="/files/$folderId"
                            params={{ folderId: folder.id }}
                            onClick={() => setDrawerOpen(false)}
                            className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1 text-xs transition-colors ${
                              folderActive
                                ? "bg-accent font-semibold text-primary"
                                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                            }`}
                          >
                            <FolderOpen className="size-3.5 shrink-0" />
                            <span className="truncate">{folder.name}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          <div className="space-y-2 border-t p-2.5">
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-between whitespace-nowrap text-xs"
              onClick={() => {
                setQuickCaptureOpen(true);
                setDrawerOpen(false);
              }}
            >
              <span className="flex items-center gap-1.5">
                <Zap className="size-3.5 text-primary" /> Quick Capture
              </span>
              <kbd className="rounded border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
                Alt+B
              </kbd>
            </Button>

            {voiceCtx.canStart ? (
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start whitespace-nowrap"
                onClick={() => {
                  voiceCtx.startVoice();
                  setDrawerOpen(false);
                }}
              >
                <Phone className="size-3.5 text-primary" /> Talk with BuddyX
              </Button>
            ) : (
              <div className="flex items-center justify-between rounded-lg bg-accent/60 px-2.5 py-1.5 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <Phone className="size-3.5 text-primary" /> Voice active
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={voiceCtx.pauseVoice}
                >
                  Pause
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 px-1 pt-1">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{displayName}</p>
                {settings.userInfo.className && (
                  <p className="truncate text-[11px] text-muted-foreground">
                    {settings.userInfo.className}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={
                    localTheme === "light" ? "Switch to dark theme" : "Switch to light theme"
                  }
                  title={localTheme === "light" ? "Dark theme" : "Light theme"}
                  onClick={toggleThemeQuick}
                >
                  {localTheme === "light" ? (
                    <Moon className="size-4" />
                  ) : (
                    <Sun className="size-4" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="Sign out"
                  title="Sign out"
                  onClick={() => void signOut()}
                >
                  <LogOut className="size-4" />
                </Button>
              </div>
            </div>

            <p className="px-1 text-[10px] text-muted-foreground/70">
              {founderInfo.primaryFounder} &amp; {founderInfo.coFounder}
            </p>
          </div>
        </aside>

        <div className="assistant-main">
          {device.isMobile && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-card/75 px-3 py-2 backdrop-blur-md md:hidden">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="Open menu"
                  onClick={() => setDrawerOpen(true)}
                >
                  <Menu className="size-4.5" />
                </Button>
                <BuddyLogo
                  state={voiceCtx.avatarState}
                  robotStyle={settings.robotStyle}
                  robotColor={settings.robotColor}
                  avatarKind={settings.avatarKind}
                  animeCharacterId={settings.animeCharacterId}
                  size={28}
                />
                <span className="font-display text-sm font-semibold">BuddyX</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label="Quick capture task"
                  onClick={() => setQuickCaptureOpen(true)}
                >
                  <Zap className="size-4 text-primary" />
                </Button>
                {voiceCtx.canStart ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs"
                    onClick={voiceCtx.startVoice}
                  >
                    <Phone className="size-3.5" /> Talk
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs"
                    onClick={voiceCtx.pauseVoice}
                  >
                    Pause
                  </Button>
                )}
              </div>
            </div>
          )}

          {!isOnline && (
            <div className="flex shrink-0 items-center justify-center gap-2 border-b bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300">
              <WifiOff className="size-3.5 shrink-0" />
              <span>
                Offline fallback active — local wake word, timer, alarms &amp; task capture
                continue.
              </span>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <Outlet />
          </div>

          {device.isMobile && (
            <nav
              aria-label="Mobile navigation"
              className="flex shrink-0 items-center justify-start gap-1 overflow-x-auto border-t bg-card/90 px-2 py-1 backdrop-blur-md md:hidden"
            >
              {navItems.map((item) => {
                const active =
                  item.to === "/files"
                    ? pathname.startsWith("/files")
                    : pathname === item.to || pathname.startsWith(`${item.to}/`);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`flex min-w-11 flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 py-1.5 text-[10px] font-medium transition-colors ${
                      active ? "text-primary" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-4" />
                    <span>{item.short}</span>
                  </Link>
                );
              })}
            </nav>
          )}
        </div>

        {showOnboarding && (
          <OnboardingModal
            settings={settings}
            initialName={profile.data?.name ?? ""}
            onClose={() => setOnboardingDismissed(true)}
          />
        )}
        <GlobalCaptureBar />
        <AlarmAlertOverlay />
      </div>
    </VisionProvider>
  );
}
