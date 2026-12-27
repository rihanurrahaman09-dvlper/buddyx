import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BookOpenCheck, CheckCircle2, RefreshCw, Sparkles, Volume2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { supabase } from "@/integrations/supabase/client";
import { generateDailyRecap } from "@/lib/companion.functions";
import { buildRecapDigest } from "@/lib/routines";
import { speakWithBuddyVoice } from "@/lib/voice-tts";
import { defaultSettings, settingsSchema } from "@/lib/workspace";

export function DailyRecapCard({
  compact = false,
  onStartVoiceQuiz,
}: {
  compact?: boolean;
  onStartVoiceQuiz?: () => void;
}) {
  const qc = useQueryClient();
  const runRecap = useServerFn(generateDailyRecap);
  const { avatarGender, robotVolume, voiceTuning, isOnline } = useBuddyVoice();
  const [aiNarrative, setAiNarrative] = useState<string | null>(null);
  const [recommendation, setRecommendation] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: async () => {
      const r = await supabase.from("workspace_settings").select("settings").maybeSingle();
      if (r.error) throw r.error;
      return settingsSchema.parse(r.data?.settings ?? defaultSettings);
    },
  });

  const tasks = useQuery({
    queryKey: ["planner-overview"],
    queryFn: async () => {
      const r = await supabase
        .from("planner_tasks")
        .select("id,title,day,done,created_at")
        .order("created_at", { ascending: false })
        .limit(40);
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const messages = useQuery({
    queryKey: ["recap-messages"],
    queryFn: async () => {
      const r = await supabase
        .from("messages")
        .select("id,role,content,created_at")
        .gte("created_at", sinceIso)
        .order("created_at", { ascending: false })
        .limit(35);
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const flashcards = useQuery({
    queryKey: ["flashcards"],
    queryFn: async () => {
      const r = await supabase.from("flashcards").select("id").limit(60);
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const settings = workspace.data ?? defaultSettings;
  const digest = buildRecapDigest({
    tasks: tasks.data ?? [],
    messages: messages.data ?? [],
    flashcardsCount: flashcards.data?.length ?? 0,
    srProgress: settings.srProgress,
    totalSessions: settings.focusStreak.totalSessions,
    currentStreak: settings.focusStreak.currentStreak,
  });

  const defaultNarrative = `Over the last 24 hours, you finished ${digest.tasksCompleted} of ${digest.tasksTotal} tasks, completed ${digest.focusSessions} total focus sessions, and had ${digest.recentMessagesCount} chat exchanges.`;
  const shownNarrative = aiNarrative ?? defaultNarrative;

  async function refreshWithAi() {
    if (!isOnline) {
      toast.info("Showing offline 24h digest from your saved workspace.");
      return;
    }
    setRefreshing(true);
    try {
      const res = await runRecap({
        data: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
      });
      setAiNarrative(res.narrative);
      setRecommendation(res.nextRecommendation);
      await qc.invalidateQueries({ queryKey: ["recap-messages"] });
    } catch {
      toast.error("Could not refresh AI summary right now.");
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section
      aria-label="Daily Recap"
      className="space-y-3 rounded-2xl border bg-card/70 p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-primary">24-Hour Daily Recap</p>
          <h2 className="font-display text-base font-semibold sm:text-lg">
            Tasks, Study &amp; Chat Highlights
          </h2>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-2.5 text-xs"
            aria-label="Read daily recap aloud"
            onClick={() =>
              speakWithBuddyVoice(`${shownNarrative} ${recommendation ?? ""}`, {
                gender: avatarGender,
                volumePercent: robotVolume,
                tuning: voiceTuning,
              })
            }
          >
            <Volume2 className="size-3.5" /> Listen
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-2.5 text-xs"
            disabled={refreshing}
            onClick={() => void refreshWithAi()}
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Summarizing…" : "AI Summary"}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 border-y py-3 text-center">
        <div>
          <p className="text-lg font-semibold tabular-nums">
            {digest.tasksCompleted}/{digest.tasksTotal}
          </p>
          <p className="text-[11px] text-muted-foreground">Tasks Done</p>
        </div>
        <div>
          <p className="text-lg font-semibold tabular-nums">
            {digest.focusSessions} · {digest.focusStreak}d
          </p>
          <p className="text-[11px] text-muted-foreground">Focus &amp; Streak</p>
        </div>
        <div>
          <p className="text-lg font-semibold tabular-nums">
            {digest.dueFlashcards}/{digest.flashcardsTotal}
          </p>
          <p className="text-[11px] text-muted-foreground">Due / Cards</p>
        </div>
      </div>

      <p className="text-sm leading-relaxed text-foreground/90">{shownNarrative}</p>

      {!compact && (
        <div className="grid gap-3 pt-1 sm:grid-cols-2">
          <div className="space-y-1.5 text-xs">
            <p className="flex items-center gap-1.5 font-semibold text-foreground">
              <CheckCircle2 className="size-3.5 text-primary" /> Completed in last 24h
            </p>
            {digest.completedTitles.length > 0 ? (
              <ul className="space-y-1 text-muted-foreground">
                {digest.completedTitles.slice(0, 4).map((title, idx) => (
                  <li key={idx} className="truncate">
                    • {title}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No tasks checked off yet today.</p>
            )}
          </div>

          <div className="space-y-1.5 text-xs">
            <p className="flex items-center gap-1.5 font-semibold text-foreground">
              <Sparkles className="size-3.5 text-primary" /> Conversation highlights
            </p>
            {digest.chatHighlights.length > 0 ? (
              <ul className="space-y-1 text-muted-foreground">
                {digest.chatHighlights.slice(0, 3).map((item, idx) => (
                  <li key={idx} className="truncate">
                    “{item}”
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                Start a chat or voice session to log highlights.
              </p>
            )}
          </div>
        </div>
      )}

      {(recommendation || (digest.weakFlashcards > 0 && onStartVoiceQuiz)) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs">
          <span className="text-muted-foreground">
            {recommendation || `${digest.weakFlashcards} weak flashcard(s) due for quick review.`}
          </span>
          {onStartVoiceQuiz && digest.flashcardsTotal > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              onClick={onStartVoiceQuiz}
            >
              <BookOpenCheck className="size-3.5" /> Quiz weak spots
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
