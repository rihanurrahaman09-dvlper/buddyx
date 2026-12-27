import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Award, Lock, Music, Palette, Sparkles, Undo2, UserCheck, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { BuddyAvatar } from "@/components/BuddyAvatar";
import { BuddyLogo } from "@/components/BuddyLogo";
import { KokoroVoiceControls } from "@/components/KokoroVoiceControls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { supabase } from "@/integrations/supabase/client";
import { getCurrentFirebaseUser, waitForFirebaseAuth } from "@/lib/firebase-auth";
import { getUserProfile, updateUserProfile } from "@/lib/firebase-profile";
import { getAnimeCharacter, ANIME_CHARACTERS } from "@/lib/anime-characters";
import { getUnlockedAccessories } from "@/lib/avatar-life";
import { formatFounderLine } from "@/lib/founder";
import { DEFAULT_LANGUAGE_PRESETS, writeStoredPreferredLanguage } from "@/lib/language";
import { applyThemeMood, ROBOT_COLORS, ROBOT_STYLES, THEME_MOODS } from "@/lib/theme";
import { speakWithBuddyVoice } from "@/lib/voice-tts";
import { normalizeWakePhrase } from "@/lib/wake-word";
import { changeWorkspace } from "@/lib/workspace.functions";
import {
  defaultSettings,
  settingsSchema,
  type AvatarKind,
  type BotGender,
  type WorkspaceSettings,
} from "@/lib/workspace";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({ meta: [{ title: "Settings, Themes & Robot — BuddyX" }] }),
  component: SettingsPage,
});

function SettingsPage() {
  const qc = useQueryClient();
  const change = useServerFn(changeWorkspace);
  const voiceCtx = useBuddyVoice();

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
    queryFn: async () => {
      const r = await supabase.from("workspace_settings").select("settings").maybeSingle();
      if (r.error) throw r.error;
      return settingsSchema.parse(r.data?.settings ?? defaultSettings);
    },
  });

  const settings = workspace.data ?? defaultSettings;

  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [className, setClassName] = useState("");
  const [school, setSchool] = useState("");
  const [goals, setGoals] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState("");
  const [wakeWordDraft, setWakeWordDraft] = useState(settings.customWakeWord);
  const [voiceDraft, setVoiceDraft] = useState(settings.voiceTuning);
  const [busy, setBusy] = useState(false);
  const tuningSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const authUser = useQuery({
    queryKey: ["auth-user"],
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

  useEffect(() => {
    setName(profile.data?.name ?? "");
    setNickname(profile.data?.nickname ?? "");
  }, [profile.data]);

  useEffect(() => {
    setClassName(settings.userInfo.className);
    setSchool(settings.userInfo.school);
    setGoals(settings.userInfo.goals);
    setPreferredLanguage(settings.userInfo.preferredLanguage);
    if (settings.userInfo.preferredLanguage) {
      writeStoredPreferredLanguage(settings.userInfo.preferredLanguage);
    }
  }, [settings.userInfo]);

  useEffect(() => {
    setWakeWordDraft(settings.customWakeWord);
    setVoiceDraft(settings.voiceTuning);
  }, [settings.customWakeWord, settings.voiceTuning]);

  useEffect(() => {
    return () => {
      if (tuningSaveTimerRef.current) clearTimeout(tuningSaveTimerRef.current);
      if (volumeSaveTimerRef.current) clearTimeout(volumeSaveTimerRef.current);
    };
  }, []);

  function applyTuningLive(nextTuning: WorkspaceSettings["voiceTuning"]) {
    setVoiceDraft(nextTuning);
    voiceCtx.setVoiceTuning(nextTuning);
    if (tuningSaveTimerRef.current) clearTimeout(tuningSaveTimerRef.current);
    tuningSaveTimerRef.current = setTimeout(() => {
      void change({ data: { settings: { voiceTuning: nextTuning }, undo: false } })
        .then((next) => qc.setQueryData(["workspace"], next))
        .catch(() => {});
    }, 450);
  }

  function applyVolumeLive(target: "robotVolume" | "mediaVolume", level: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(level)));
    if (target === "robotVolume") {
      voiceCtx.setRobotVolume(clamped);
    } else {
      voiceCtx.setMediaVolume(clamped);
    }
    if (volumeSaveTimerRef.current) clearTimeout(volumeSaveTimerRef.current);
    volumeSaveTimerRef.current = setTimeout(() => {
      void change({ data: { settings: { [target]: clamped }, undo: false } })
        .then((next) => qc.setQueryData(["workspace"], next))
        .catch(() => {});
    }, 450);
  }

  async function updateWorkspace(patch: Partial<WorkspaceSettings>) {
    if (patch.theme) {
      applyThemeMood(patch.theme);
    }
    const prev = qc.getQueryData<WorkspaceSettings>(["workspace"]) ?? settings;
    const optimistic: WorkspaceSettings = {
      ...prev,
      ...patch,
      userInfo: { ...prev.userInfo, ...(patch.userInfo ?? {}) },
      aiCalibration: { ...prev.aiCalibration, ...(patch.aiCalibration ?? {}) },
      voiceTuning: { ...prev.voiceTuning, ...(patch.voiceTuning ?? {}) },
      focusStreak: { ...prev.focusStreak, ...(patch.focusStreak ?? {}) },
    };
    qc.setQueryData(["workspace"], optimistic);
    try {
      const next = await change({ data: { settings: patch, undo: false } });
      qc.setQueryData(["workspace"], next);
      await qc.invalidateQueries({ queryKey: ["workspace"] });
      toast.success("Preferences updated");
    } catch {
      qc.setQueryData(["workspace"], prev);
      toast.error("Could not update preferences.");
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const user = getCurrentFirebaseUser();
      if (user) {
        await updateUserProfile(user.uid, { name: name.trim(), nickname: nickname.trim() });
      }
      const nextLang = preferredLanguage.trim();
      if (nextLang) {
        writeStoredPreferredLanguage(nextLang);
        voiceCtx.setPreferredLanguage(nextLang);
      }
      const next = await change({
        data: {
          settings: {
            userInfo: {
              className: className.trim(),
              school: school.trim(),
              goals: goals.trim(),
              preferredLanguage: nextLang,
              onboardingDone: true,
            },
          },
          undo: false,
        },
      });
      qc.setQueryData(["workspace"], next);
      await qc.invalidateQueries();
      toast.success("Profile & personal context saved!");
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      toast.error(/missing firestore permissions/i.test(msg) ? msg : "Could not save profile.");
    } finally {
      setBusy(false);
    }
  }

  const founderInfo = formatFounderLine(authUser.data?.email);

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-4 pb-36 sm:px-6 sm:pt-6 md:px-8 md:pt-8 md:pb-12">
      <div className="mx-auto w-full max-w-4xl space-y-5">
        <header className="border-b pb-3">
          <h1 className="font-display text-xl font-semibold sm:text-2xl">Settings</h1>
          <p className="text-xs text-muted-foreground sm:text-sm">
            Talking language, voice, volume, and profile — with optional appearance customization
            below.
          </p>
        </header>

        <div className="grid gap-5 lg:grid-cols-2">
          <section className="space-y-4 rounded-2xl border bg-card/75 p-4 shadow-sm sm:p-5">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold">
              <Volume2 className="size-4 text-primary" /> Voice &amp; Language
            </h2>

            <div className="space-y-2">
              <Label htmlFor="set-lang" className="text-xs text-muted-foreground">
                Default AI Talking Language
              </Label>
              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_LANGUAGE_PRESETS.map((lang) => {
                  const active =
                    (preferredLanguage.trim() || "English").toLowerCase() === lang.toLowerCase();
                  return (
                    <Button
                      key={lang}
                      type="button"
                      size="sm"
                      variant={active ? "default" : "outline"}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => {
                        setPreferredLanguage(lang);
                        writeStoredPreferredLanguage(lang);
                        voiceCtx.setPreferredLanguage(lang);
                        void updateWorkspace({
                          userInfo: { ...settings.userInfo, preferredLanguage: lang },
                        });
                      }}
                    >
                      {lang}
                    </Button>
                  );
                })}
              </div>
              <Input
                id="set-lang"
                placeholder="Or type language (e.g. Bangla, English, Banglish…)"
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">Voice Persona</Label>
              <div className="grid grid-cols-3 gap-2">
                {(["neutral", "male", "female"] as BotGender[]).map((g) => (
                  <Button
                    key={g}
                    variant={settings.botGender === g ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      voiceCtx.setAvatarGender(g);
                      void updateWorkspace({ botGender: g });
                    }}
                  >
                    {g === "neutral" ? "Neutral" : g === "male" ? "Male" : "Female"}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t pt-3">
              <Label className="text-xs text-muted-foreground">Natural Voice</Label>
              <KokoroVoiceControls
                speed={voiceDraft.speed}
                volume={voiceCtx.robotVolume}
                showTest
              />
            </div>

            <div className="grid gap-3 border-t pt-3 text-xs text-muted-foreground sm:grid-cols-2">
              <label className="space-y-1">
                <span className="flex items-center justify-between tabular-nums">
                  <span className="flex items-center gap-1.5">
                    <Volume2 className="size-3.5 text-primary" /> BuddyX Voice
                  </span>
                  <span>{voiceCtx.robotVolume}%</span>
                </span>
                <input
                  type="range"
                  aria-label="BuddyX voice volume"
                  min={0}
                  max={100}
                  step={1}
                  value={voiceCtx.robotVolume}
                  onChange={(e) => applyVolumeLive("robotVolume", Number(e.target.value))}
                  className="w-full accent-primary"
                />
              </label>
              <label className="space-y-1">
                <span className="flex items-center justify-between tabular-nums">
                  <span className="flex items-center gap-1.5">
                    <Music className="size-3.5 text-primary" /> Media &amp; Songs
                  </span>
                  <span>{voiceCtx.mediaVolume}%</span>
                </span>
                <input
                  type="range"
                  aria-label="Media and song volume"
                  min={0}
                  max={100}
                  step={1}
                  value={voiceCtx.mediaVolume}
                  onChange={(e) => applyVolumeLive("mediaVolume", Number(e.target.value))}
                  className="w-full accent-primary"
                />
              </label>
            </div>
          </section>

          <section className="space-y-4">
            <form
              onSubmit={(e) => void saveProfile(e)}
              className="space-y-3 rounded-2xl border bg-card/75 p-4 shadow-sm sm:p-5"
            >
              <h2 className="flex items-center gap-2 font-display text-base font-semibold">
                <UserCheck className="size-4 text-primary" /> Profile
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="set-name">Full name</Label>
                  <Input
                    id="set-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="set-nick">Nickname</Label>
                  <Input
                    id="set-nick"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="set-class">Class / Role</Label>
                  <Input
                    id="set-class"
                    placeholder="Optional"
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="set-school">School / Org</Label>
                  <Input
                    id="set-school"
                    placeholder="Optional"
                    value={school}
                    onChange={(e) => setSchool(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="set-goals">Goals &amp; interests</Label>
                <Textarea
                  id="set-goals"
                  rows={2}
                  value={goals}
                  onChange={(e) => setGoals(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={busy}>
                Save profile
              </Button>
            </form>

            <div className="flex items-center gap-4 rounded-2xl border border-primary/30 bg-card/80 p-4 shadow-glow">
              <BuddyLogo
                state="speaking"
                avatarKind={settings.avatarKind}
                animeCharacterId={settings.animeCharacterId}
                robotStyle={settings.robotStyle}
                robotColor={settings.robotColor}
                size={46}
              />
              <div className="space-y-0.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
                  <Award className="size-3.5" /> Creators
                </p>
                <h3 className="font-display text-base font-semibold">
                  {founderInfo.primaryFounder} &amp; {founderInfo.coFounder}
                </h3>
                <p className="text-xs text-muted-foreground">
                  Founder: {founderInfo.primaryFounder} · Co-Founder: {founderInfo.coFounder}
                </p>
              </div>
            </div>
          </section>
        </div>

        <details open className="rounded-2xl border bg-card/60 p-4">
          <summary className="flex cursor-pointer select-none items-center gap-2 font-display text-sm font-semibold">
            <Palette className="size-4 text-primary" /> Theme &amp; Companion Appearance (Robot /
            Anime)
          </summary>
          <div className="mt-4 space-y-5">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {THEME_MOODS.map((mood) => {
                const selected = settings.theme === mood.id;
                return (
                  <button
                    key={mood.id}
                    type="button"
                    onClick={() => void updateWorkspace({ theme: mood.id })}
                    className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all ${
                      selected
                        ? "border-primary bg-primary/15 ring-2 ring-primary/40"
                        : "bg-background/60 hover:bg-accent/60"
                    }`}
                  >
                    <span
                      className="size-4 rounded-full border border-white/20"
                      style={{ background: mood.swatch }}
                    />
                    <span className="text-xs font-semibold">{mood.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col items-center gap-4 rounded-2xl border bg-background/60 p-4">
              <div className="flex flex-wrap items-center justify-center gap-4">
                <BuddyAvatar
                  state="speaking"
                  mood={voiceCtx.avatarMood}
                  accessory={settings.avatarAccessory}
                  gender={settings.botGender}
                  avatarKind={settings.avatarKind}
                  animeCharacterId={settings.animeCharacterId}
                  robotStyle={settings.robotStyle}
                  robotColor={settings.robotColor}
                  level={Math.max(voiceCtx.avatarLevel, 0.35)}
                  className="!h-28 !w-28"
                />
                <div className="flex flex-col items-start gap-1">
                  <div className="flex items-center gap-2">
                    <BuddyLogo
                      state="speaking"
                      avatarKind={settings.avatarKind}
                      animeCharacterId={settings.animeCharacterId}
                      robotStyle={settings.robotStyle}
                      robotColor={settings.robotColor}
                      size={44}
                    />
                    <div>
                      <p className="font-display text-sm font-semibold">
                        {settings.avatarKind === "anime"
                          ? `${getAnimeCharacter(settings.animeCharacterId).name} · ${getAnimeCharacter(settings.animeCharacterId).title}`
                          : "BuddyX Humanoid Robot"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {settings.avatarKind === "anime"
                          ? getAnimeCharacter(settings.animeCharacterId).tagline
                          : "Expressive animated robotics synced live to speech cadence"}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="w-full space-y-2 border-t pt-3">
                <Label className="text-xs text-muted-foreground">Companion Visual Style</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "robot", label: "Humanoid Robot", sub: "Expressive face & visor" },
                      { id: "anime", label: "Anime Companion", sub: "Woman & Man portraits" },
                    ] as Array<{ id: AvatarKind; label: string; sub: string }>
                  ).map((mode) => {
                    const active = settings.avatarKind === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          voiceCtx.setAvatarKind(mode.id);
                          void updateWorkspace({ avatarKind: mode.id });
                        }}
                        className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-all ${
                          active
                            ? "border-primary bg-primary/15 ring-2 ring-primary/35"
                            : "bg-card/60 hover:bg-accent/50"
                        }`}
                      >
                        <span className="text-xs font-semibold">{mode.label}</span>
                        <span className="text-[11px] text-muted-foreground">{mode.sub}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="w-full space-y-3 border-t pt-3">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">
                    Anime Companion Gallery (Woman &amp; Man)
                  </Label>
                  <span className="text-[11px] text-muted-foreground">
                    Select any character to activate Anime Mode
                  </span>
                </div>

                {(["woman", "man"] as const).map((groupGender) => {
                  const groupChars = ANIME_CHARACTERS.filter((c) => c.gender === groupGender);
                  return (
                    <div key={groupGender} className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {groupGender === "woman" ? "Anime Woman" : "Anime Man"}
                      </p>
                      <div className="grid gap-2.5 sm:grid-cols-3">
                        {groupChars.map((char) => {
                          const selected =
                            settings.avatarKind === "anime" &&
                            settings.animeCharacterId === char.id;
                          return (
                            <button
                              key={char.id}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => {
                                voiceCtx.setAvatarKind("anime");
                                voiceCtx.setAnimeCharacterId(char.id);
                                voiceCtx.setAvatarGender(char.voiceTone);
                                void updateWorkspace({
                                  avatarKind: "anime",
                                  animeCharacterId: char.id,
                                  botGender: char.voiceTone,
                                });
                              }}
                              className={`group flex items-center gap-3 rounded-xl border p-2.5 text-left transition-all ${
                                selected
                                  ? "border-primary bg-primary/15 ring-2 ring-primary/40"
                                  : "bg-card/70 hover:bg-accent/60"
                              }`}
                            >
                              <div
                                className="relative size-14 shrink-0 overflow-hidden rounded-full border-2"
                                style={{
                                  borderColor: selected ? char.accentHex : "var(--border)",
                                  boxShadow: selected ? `0 0 14px ${char.accentHex}55` : undefined,
                                }}
                              >
                                <img
                                  src={char.imageSrc}
                                  alt={`${char.name} (${char.gender === "woman" ? "Woman" : "Man"})`}
                                  className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate font-display text-xs font-semibold">
                                    {char.name}
                                  </span>
                                  <span className="rounded-md border border-border/70 bg-background/70 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                                    {char.gender === "woman" ? "Woman" : "Man"}
                                  </span>
                                </div>
                                <p className="truncate text-[11px] font-medium text-primary">
                                  {char.title}
                                </p>
                                <p className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">
                                  {char.tagline}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="w-full space-y-2 border-t pt-3">
                <Label className="text-xs text-muted-foreground">Robot Face Style</Label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {ROBOT_STYLES.map((st) => (
                    <Button
                      key={st.id}
                      variant={settings.robotStyle === st.id ? "default" : "outline"}
                      size="sm"
                      className="text-xs"
                      onClick={() => void updateWorkspace({ robotStyle: st.id })}
                    >
                      {st.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="w-full space-y-2">
                <Label className="text-xs text-muted-foreground">Robot Glow Color</Label>
                <div className="grid grid-cols-3 gap-2">
                  {ROBOT_COLORS.map((col) => (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => void updateWorkspace({ robotColor: col.id })}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                        settings.robotColor === col.id
                          ? "border-primary bg-primary/15 font-semibold"
                          : "bg-card/60 hover:bg-accent/50"
                      }`}
                    >
                      <span
                        className="size-3.5 shrink-0 rounded-full border border-white/25"
                        style={{ background: col.swatch }}
                      />
                      <span className="truncate">{col.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="w-full space-y-2 border-t pt-3">
                <div className="flex items-center justify-between text-xs">
                  <Label className="text-muted-foreground">Avatar Accessories</Label>
                  <span className="tabular-nums text-muted-foreground">
                    {settings.focusStreak.totalSessions} session(s) ·{" "}
                    {settings.focusStreak.currentStreak}d streak
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {getUnlockedAccessories(
                    settings.focusStreak.totalSessions,
                    settings.focusStreak.currentStreak,
                  ).map((acc) => {
                    const active = settings.avatarAccessory === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        disabled={!acc.unlocked}
                        title={acc.description}
                        onClick={() => void updateWorkspace({ avatarAccessory: acc.id })}
                        className={`flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? "border-primary bg-primary/15 font-semibold"
                            : acc.unlocked
                              ? "bg-card/60 hover:bg-accent/50"
                              : "cursor-not-allowed opacity-55"
                        }`}
                      >
                        <span className="flex items-center gap-1">
                          {!acc.unlocked && <Lock className="size-3 shrink-0" />}
                          {acc.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </details>

        <details className="rounded-2xl border bg-card/60 p-4">
          <summary className="flex cursor-pointer select-none items-center gap-2 font-display text-sm font-semibold">
            <Sparkles className="size-4 text-primary" /> Wake Word, Voice Tuning &amp; Layout
          </summary>
          <div className="mt-4 grid gap-5 lg:grid-cols-2">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="wake-word-input" className="text-xs text-muted-foreground">
                  Custom Wake Phrase
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="wake-word-input"
                    placeholder="Hey BuddyX"
                    value={wakeWordDraft}
                    onChange={(e) => setWakeWordDraft(e.target.value)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const clean = normalizeWakePhrase(wakeWordDraft);
                      setWakeWordDraft(clean);
                      void updateWorkspace({ customWakeWord: clean });
                    }}
                  >
                    Save
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">
                    Voice Speed, Pitch &amp; Warmth
                  </Label>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() =>
                        speakWithBuddyVoice(
                          "Hello! Feel how warm and natural my BuddyX voice sounds right now.",
                          {
                            gender: settings.botGender,
                            volumePercent: voiceCtx.robotVolume,
                            tuning: voiceDraft,
                          },
                        )
                      }
                    >
                      <Volume2 className="size-3.5" /> Test
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => void updateWorkspace({ voiceTuning: voiceDraft })}
                    >
                      Save Tuning
                    </Button>
                  </div>
                </div>
                <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="flex justify-between tabular-nums">
                      Speed <span>{voiceDraft.speed.toFixed(2)}x</span>
                    </span>
                    <input
                      type="range"
                      aria-label="Voice speed"
                      min={0.75}
                      max={1.35}
                      step={0.05}
                      value={voiceDraft.speed}
                      onChange={(e) =>
                        applyTuningLive({ ...voiceDraft, speed: Number(e.target.value) })
                      }
                      className="w-full accent-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="flex justify-between tabular-nums">
                      Pitch{" "}
                      <span>
                        {voiceDraft.pitchOffset >= 0 ? "+" : ""}
                        {voiceDraft.pitchOffset.toFixed(2)}
                      </span>
                    </span>
                    <input
                      type="range"
                      aria-label="Voice pitch"
                      min={-0.25}
                      max={0.25}
                      step={0.05}
                      value={voiceDraft.pitchOffset}
                      onChange={(e) =>
                        applyTuningLive({ ...voiceDraft, pitchOffset: Number(e.target.value) })
                      }
                      className="w-full accent-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="flex justify-between tabular-nums">
                      Warmth <span>{voiceDraft.warmth}%</span>
                    </span>
                    <input
                      type="range"
                      aria-label="Voice warmth"
                      min={0}
                      max={100}
                      step={5}
                      value={voiceDraft.warmth}
                      onChange={(e) =>
                        applyTuningLive({ ...voiceDraft, warmth: Number(e.target.value) })
                      }
                      className="w-full accent-primary"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <Label>Layout &amp; Player</Label>
              <div className="hidden gap-2 md:flex">
                {(["left", "right"] as const).map((side) => (
                  <Button
                    key={side}
                    variant={settings.side === side ? "default" : "outline"}
                    size="sm"
                    onClick={() => void updateWorkspace({ side })}
                  >
                    Sidebar {side}
                  </Button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.compact}
                  onChange={(e) => void updateWorkspace({ compact: e.target.checked })}
                />
                Compact sidebar
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.avatar}
                  onChange={(e) => void updateWorkspace({ avatar: e.target.checked })}
                />
                Show animated humanoid BuddyX stage
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.playerSize === "large"}
                  onChange={(e) =>
                    void updateWorkspace({ playerSize: e.target.checked ? "large" : "normal" })
                  }
                />
                Large audio/video player
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.focusAutoMusic}
                  onChange={(e) => void updateWorkspace({ focusAutoMusic: e.target.checked })}
                />
                Auto-play Focus Lo-Fi at 25% when timer starts
              </label>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const next = await change({ data: { undo: true } });
                  qc.setQueryData(["workspace"], next);
                  await qc.invalidateQueries({ queryKey: ["workspace"] });
                  toast.success("Previous layout restored.");
                }}
              >
                <Undo2 className="size-4" /> Undo layout change
              </Button>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
