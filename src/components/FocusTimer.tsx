import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  Flame,
  GraduationCap,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Music,
  Pause,
  Play,
  RotateCcw,
  Timer,
} from "lucide-react";
import { toast } from "sonner";
import { BuddyAvatar } from "@/components/BuddyAvatar";
import { VoiceQuizModal } from "@/components/VoiceQuizModal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { supabase } from "@/integrations/supabase/client";
import { getUnlockedAccessories, updateFocusStreakStats } from "@/lib/avatar-life";
import { speakWithBuddyVoice } from "@/lib/voice-tts";
import { defaultSettings, settingsSchema, type CardSrEntry } from "@/lib/workspace";
import { changeWorkspace } from "@/lib/workspace.functions";

const PRESETS = [15, 25, 45, 60] as const;

export function FocusTimer() {
  const qc = useQueryClient();
  const updateWs = useServerFn(changeWorkspace);
  const {
    wake,
    voice,
    wakePhrase,
    avatarState,
    avatarMood,
    avatarLevel,
    avatarKind,
    animeCharacterId,
    avatarGender,
    avatarStyle,
    avatarColor,
    avatarAccessory,
    robotVolume,
    voiceTuning,
    focusAutoMusic,
    setFocusAutoMusic,
    startFocusCompanion,
    endFocusCompanion,
    focusControlRequest,
  } = useBuddyVoice();

  const [minutes, setMinutes] = useState(25);
  const [remaining, setRemaining] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [taskLabel, setTaskLabel] = useState("");
  const [sessionsDone, setSessionsDone] = useState(0);
  const [quizOpen, setQuizOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const deadline = useRef(0);
  const fullscreenRef = useRef<HTMLDivElement>(null);
  const lastHandledFocusIdRef = useRef<number>(0);

  useEffect(() => {
    if (!focusControlRequest || focusControlRequest.id === lastHandledFocusIdRef.current) return;
    lastHandledFocusIdRef.current = focusControlRequest.id;
    if (focusControlRequest.task) {
      setTaskLabel(focusControlRequest.task);
    }
    if (focusControlRequest.command === "reset") {
      const targetMins = focusControlRequest.minutes ?? minutes;
      setRunning(false);
      endFocusCompanion(false);
      setMinutes(targetMins);
      setRemaining(targetMins * 60);
    } else if (focusControlRequest.command === "pause") {
      setRunning(false);
      endFocusCompanion(false);
    } else if (focusControlRequest.command === "start") {
      const targetMins = focusControlRequest.minutes
        ? Math.max(1, Math.min(180, focusControlRequest.minutes))
        : minutes;
      const nextRemaining =
        focusControlRequest.minutes || remaining <= 0 ? targetMins * 60 : remaining;
      setMinutes(targetMins);
      setRemaining(nextRemaining);
      deadline.current = Date.now() + nextRemaining * 1000;
      setRunning(true);
      void startFocusCompanion();
    }
  }, [endFocusCompanion, focusControlRequest, minutes, remaining, startFocusCompanion]);

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: async () => {
      const r = await supabase.from("workspace_settings").select("settings").maybeSingle();
      if (r.error) throw r.error;
      return settingsSchema.parse(r.data?.settings ?? defaultSettings);
    },
  });

  const flashcards = useQuery({
    queryKey: ["flashcards"],
    queryFn: async () => {
      const r = await supabase.from("flashcards").select("*").order("created_at");
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const settings = workspace.data ?? defaultSettings;

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) {
        setRunning(false);
        setSessionsDone((n) => n + 1);
        endFocusCompanion(true);
        toast.success("Focus session complete!");
        speakWithBuddyVoice("Your focus session is complete. Time for a break.", {
          gender: avatarGender,
          volumePercent: robotVolume,
          tuning: voiceTuning,
        });

        const prevUnlockCount = getUnlockedAccessories(
          settings.focusStreak.totalSessions,
          settings.focusStreak.currentStreak,
        ).filter((u) => u.unlocked).length;

        const nextStreak = updateFocusStreakStats(
          settings.focusStreak,
          new Date().toLocaleDateString("en-CA"),
        );

        const nextUnlockList = getUnlockedAccessories(
          nextStreak.totalSessions,
          nextStreak.currentStreak,
        ).filter((u) => u.unlocked);
        if (nextUnlockList.length > prevUnlockCount) {
          const newest = nextUnlockList.at(-1);
          if (newest) toast.success(`Unlocked avatar accessory: ${newest.label}!`);
        }

        void updateWs({
          data: {
            settings: { focusStreak: nextStreak },
            undo: false,
          },
        })
          .then(() => qc.invalidateQueries({ queryKey: ["workspace"] }))
          .catch(() => {});
      }
    }, 250);
    return () => clearInterval(id);
  }, [
    running,
    avatarGender,
    robotVolume,
    voiceTuning,
    endFocusCompanion,
    settings.focusStreak,
    updateWs,
    qc,
  ]);

  const totalSeconds = Math.max(60, minutes * 60);
  const progress = Math.min(
    100,
    Math.max(0, Math.round(((totalSeconds - remaining) / totalSeconds) * 100)),
  );
  const minsText = Math.floor(remaining / 60)
    .toString()
    .padStart(2, "0");
  const secsText = (remaining % 60).toString().padStart(2, "0");

  function applyMinutes(n: number) {
    const clamped = Math.max(1, Math.min(180, n || 1));
    setRunning(false);
    endFocusCompanion(false);
    setMinutes(clamped);
    setRemaining(clamped * 60);
  }

  function toggleRun() {
    if (!running) {
      deadline.current = Date.now() + remaining * 1000;
      setRunning(true);
      void startFocusCompanion();
    } else {
      setRunning(false);
      endFocusCompanion(false);
    }
  }

  function enterFullscreenFocus() {
    setFullscreen(true);
    setTimeout(() => {
      void fullscreenRef.current?.requestFullscreen?.().catch(() => {});
    }, 0);
  }

  function exitFullscreenFocus() {
    setFullscreen(false);
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }

  async function saveCardRating(cardId: string, nextEntry: CardSrEntry) {
    const next = await updateWs({
      data: {
        settings: { srProgress: { [cardId]: nextEntry } },
        undo: false,
      },
    });
    qc.setQueryData(["workspace"], next);
    await qc.invalidateQueries({ queryKey: ["workspace"] });
  }

  const wakeActive = wake.status === "listening" || wake.status === "starting";

  const compactFocusTracksBar = (
    <div className="flex items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
      <label className="flex cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          checked={focusAutoMusic}
          onChange={(e) => {
            const checked = e.target.checked;
            setFocusAutoMusic(checked);
            void updateWs({ data: { settings: { focusAutoMusic: checked }, undo: false } }).catch(
              () => {},
            );
          }}
        />
        <Music className="size-3.5 text-primary" />
        <span>Focus tracks (Lo-Fi at 25%)</span>
      </label>
      <span className="text-[11px] opacity-75">{focusAutoMusic ? "On" : "Off"}</span>
    </div>
  );

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-4 sm:p-6 md:p-8">
      <div className="w-full max-w-md space-y-5 rounded-3xl border bg-card/80 p-6 text-center shadow-glow sm:p-7">
        <header className="flex items-start justify-between gap-2">
          <div className="text-left">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary">
              <Timer className="size-3.5" /> Focus Timer
            </p>
            <h1 className="font-display text-xl font-semibold sm:text-2xl">Deep Work Timer</h1>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
              <Flame className="size-3.5 text-primary" />
              {settings.focusStreak.totalSessions} · {settings.focusStreak.currentStreak}d
            </span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8"
              title="Fullscreen focus with BuddyX in wake mode"
              aria-label="Enter fullscreen focus mode"
              onClick={enterFullscreenFocus}
            >
              <Maximize2 className="size-4" />
            </Button>
          </div>
        </header>

        <Input
          aria-label="What are you focusing on?"
          placeholder="What are you working on? (optional)"
          className="text-center"
          value={taskLabel}
          onChange={(e) => setTaskLabel(e.target.value)}
        />

        <div className="space-y-3 py-1">
          <div
            className="font-display text-6xl font-bold tracking-tight tabular-nums sm:text-7xl"
            aria-live="off"
          >
            {minsText}:{secsText}
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {PRESETS.map((preset) => (
            <Button
              key={preset}
              type="button"
              size="sm"
              disabled={running}
              variant={minutes === preset ? "default" : "outline"}
              onClick={() => applyMinutes(preset)}
            >
              {preset}m
            </Button>
          ))}
          <Input
            aria-label="Focus minutes"
            type="number"
            min={1}
            max={180}
            value={minutes}
            disabled={running}
            className="h-8 w-16 text-center text-xs"
            onChange={(e) => applyMinutes(Number(e.target.value))}
          />
        </div>

        <div className="flex items-center justify-center gap-3">
          <Button
            size="lg"
            className="min-w-36 rounded-2xl"
            aria-label={running ? "Pause focus" : "Start focus"}
            onClick={toggleRun}
          >
            {running ? <Pause className="size-4" /> : <Play className="size-4" />}
            {running ? "Pause" : remaining === minutes * 60 ? "Start focus" : "Resume"}
          </Button>
          <Button
            size="icon"
            variant="outline"
            className="size-11 rounded-2xl"
            aria-label="Reset focus"
            onClick={() => {
              setRunning(false);
              endFocusCompanion(false);
              setRemaining(minutes * 60);
            }}
          >
            <RotateCcw className="size-4" />
          </Button>
        </div>

        {(sessionsDone > 0 || (flashcards.data?.length ?? 0) > 0) && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {sessionsDone > 0 && (
              <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <CheckCircle2 className="size-3.5 text-primary" />
                {sessionsDone} completed today
              </p>
            )}
            {(flashcards.data?.length ?? 0) > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => setQuizOpen(true)}
              >
                <GraduationCap className="size-3.5" /> Voice Quiz
              </Button>
            )}
          </div>
        )}

        {compactFocusTracksBar}
      </div>

      {fullscreen && (
        <div
          ref={fullscreenRef}
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen Focus with BuddyX in wake mode"
          className="fixed inset-0 z-[85] flex flex-col items-center justify-between bg-background p-6 text-center"
        >
          <div className="flex w-full max-w-2xl items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={wakeActive ? "default" : "outline"}
                className="h-8 px-3 text-xs"
                onClick={() => (wakeActive ? wake.stop() : wake.start())}
              >
                {wakeActive ? <Mic className="size-3.5" /> : <MicOff className="size-3.5" />}
                {wakeActive ? `Wake Active · "${wakePhrase}"` : "Enable Wake Mode"}
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 px-3 text-xs"
              aria-label="Exit fullscreen focus"
              onClick={exitFullscreenFocus}
            >
              <Minimize2 className="size-3.5" /> Exit Fullscreen
            </Button>
          </div>

          <div className="flex flex-col items-center gap-5">
            {taskLabel.trim() && (
              <p className="text-sm font-medium text-primary">{taskLabel.trim()}</p>
            )}
            <BuddyAvatar
              state={avatarState}
              mood={running ? "studying" : avatarMood}
              avatarKind={avatarKind}
              animeCharacterId={animeCharacterId}
              gender={avatarGender}
              robotStyle={avatarStyle}
              robotColor={avatarColor}
              accessory={avatarAccessory}
              level={avatarLevel}
              className="!h-44 !w-44"
            />
            <div className="font-display text-7xl font-bold tracking-tight tabular-nums sm:text-8xl">
              {minsText}:{secsText}
            </div>
            <div className="flex items-center gap-3">
              <Button size="lg" className="min-w-36 rounded-2xl" onClick={toggleRun}>
                {running ? <Pause className="size-4" /> : <Play className="size-4" />}
                {running ? "Pause" : remaining === minutes * 60 ? "Start focus" : "Resume"}
              </Button>
              <Button
                size="icon"
                variant="outline"
                className="size-11 rounded-2xl"
                aria-label="Reset focus timer"
                onClick={() => {
                  setRunning(false);
                  endFocusCompanion(false);
                  setRemaining(minutes * 60);
                }}
              >
                <RotateCcw className="size-4" />
              </Button>
            </div>
          </div>

          <div className="w-full max-w-md">{compactFocusTracksBar}</div>
        </div>
      )}

      <VoiceQuizModal
        open={quizOpen}
        onClose={() => setQuizOpen(false)}
        cards={flashcards.data ?? []}
        srProgress={settings.srProgress}
        onRateCard={saveCardRating}
      />
    </div>
  );
}
