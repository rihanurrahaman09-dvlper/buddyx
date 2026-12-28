import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, ChevronDown, ChevronUp, Plus, Sparkles, Trash2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import {
  addPlannerTask,
  fetchPlannerTasksByDay,
  patchPlannerTask,
  removePlannerTask,
} from "@/lib/firestore-client";
import { sendToBuddy } from "@/lib/buddy.functions";
import { enqueueOfflineTask } from "@/lib/offline-store";
import { assembleDaySchedule } from "@/lib/planner.functions";

export const Route = createFileRoute("/_authenticated/planner")({
  head: () => ({ meta: [{ title: "Planner — BuddyX" }] }),
  component: PlannerPage,
});

function localDayString(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString("en-CA");
}

function PlannerPage() {
  const qc = useQueryClient();
  const assemble = useServerFn(assembleDaySchedule);
  const send = useServerFn(sendToBuddy);
  const voiceCtx = useBuddyVoice();

  const todayStr = localDayString(0);
  const tomorrowStr = localDayString(1);
  const [day, setDay] = useState(todayStr);
  const [manualTitle, setManualTitle] = useState("");
  const [aiOpen, setAiOpen] = useState(false);
  const [works, setWorks] = useState("");
  const [createReminders, setCreateReminders] = useState(true);
  const [adjustPrompt, setAdjustPrompt] = useState("");
  const [summary, setSummary] = useState<string | null>(null);

  const tasks = useQuery({
    queryKey: ["planner", day],
    queryFn: () => fetchPlannerTasksByDay(day),
  });

  const assembleMut = useMutation({
    mutationFn: () =>
      assemble({
        data: {
          works: works.trim(),
          day,
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          createReminders,
        },
      }),
    onSuccess: async (res) => {
      setWorks("");
      setSummary(res.summary);
      await qc.invalidateQueries({ queryKey: ["planner"] });
      await qc.invalidateQueries({ queryKey: ["reminders"] });
      toast.success(
        `Added ${res.tasks.length} task(s)${
          res.remindersCreated ? ` and ${res.remindersCreated} alarm(s)` : ""
        }.`,
      );
    },
    onError: () => toast.error("Could not auto-assemble schedule right now."),
  });

  const adjustMut = useMutation({
    mutationFn: (instruction: string) =>
      send({
        data: {
          text: `Update or delete my planner tasks for ${day}: ${instruction}`,
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          topicId: null,
        },
      }),
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.error(sanitizeUserErrorMessage(res.error, "Could not update schedule."));
        return;
      }
      setAdjustPrompt("");
      setSummary(res.reply);
      await qc.invalidateQueries({ queryKey: ["planner"] });
      await qc.invalidateQueries({ queryKey: ["reminders"] });
      toast.success("Planner updated.");
    },
    onError: () => toast.error("Could not update schedule."),
  });

  // Strict per-day filtering so non-selected days never leak into Today
  const dayTasks = (tasks.data ?? []).filter((t) => t.day === day);
  const totalCount = dayTasks.length;
  const doneCount = dayTasks.filter((t) => t.done).length;

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6 md:p-8">
      <div className="mx-auto w-full max-w-xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <div>
            <h1 className="font-display text-xl font-semibold sm:text-2xl">Planner</h1>
            <p className="text-xs tabular-nums text-muted-foreground">
              {doneCount} of {totalCount} done ·{" "}
              {day === todayStr ? "Today" : day === tomorrowStr ? "Tomorrow" : day}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant={day === todayStr ? "default" : "outline"}
              className="h-8 px-2.5 text-xs"
              onClick={() => setDay(todayStr)}
            >
              Today
            </Button>
            <Button
              size="sm"
              variant={day === tomorrowStr ? "default" : "outline"}
              className="h-8 px-2.5 text-xs"
              onClick={() => setDay(tomorrowStr)}
            >
              Tomorrow
            </Button>
            <Input
              id="planner-day"
              aria-label="Planner date"
              type="date"
              className="h-8 w-36 text-xs"
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </div>
        </header>

        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const clean = manualTitle.trim();
            if (!clean) return;
            if (!voiceCtx.isOnline) {
              enqueueOfflineTask({ title: clean, day });
              setManualTitle("");
              toast.success("Saved offline — will sync automatically.");
              return;
            }
            try {
              await addPlannerTask({ title: clean, day });
              setManualTitle("");
              void qc.invalidateQueries({ queryKey: ["planner"] });
            } catch {
              toast.error("Could not add task.");
            }
          }}
        >
          <Input
            placeholder={`Add task for ${day === todayStr ? "today" : day}…`}
            aria-label="New task"
            value={manualTitle}
            onChange={(e) => setManualTitle(e.target.value)}
          />
          <Button type="submit" disabled={!manualTitle.trim()} aria-label="Add task">
            <Plus className="size-4" /> Add
          </Button>
        </form>

        <section className="space-y-1.5 rounded-2xl border bg-card/60 p-3.5">
          {dayTasks.map((t) => (
            <div
              key={t.id}
              className="flex items-center gap-2.5 rounded-xl bg-background/60 px-3 py-2"
            >
              <Button
                size="icon"
                variant={t.done ? "secondary" : "outline"}
                className="size-7 shrink-0"
                aria-label={`${t.done ? "Reopen" : "Complete"} ${t.title}`}
                onClick={async () => {
                  try {
                    await patchPlannerTask(t.id, { done: !t.done });
                    void qc.invalidateQueries({ queryKey: ["planner"] });
                  } catch {
                    toast.error("Could not update task.");
                  }
                }}
              >
                <Check className={`size-3.5 ${t.done ? "" : "opacity-30"}`} />
              </Button>
              <span
                className={`min-w-0 flex-1 break-words text-sm ${
                  t.done ? "text-muted-foreground line-through" : ""
                }`}
              >
                {t.title}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="size-7 shrink-0"
                aria-label={`Delete task ${t.title}`}
                onClick={async () => {
                  try {
                    await removePlannerTask(t.id);
                    void qc.invalidateQueries({ queryKey: ["planner"] });
                  } catch {
                    toast.error("Could not delete task.");
                  }
                }}
              >
                <Trash2 className="size-3.5 text-destructive" />
              </Button>
            </div>
          ))}
          {dayTasks.length === 0 && (
            <p className="py-5 text-center text-xs text-muted-foreground">
              No tasks scheduled for {day === todayStr ? "today" : day}.
            </p>
          )}
        </section>

        <section className="rounded-2xl border bg-card/50">
          <button
            type="button"
            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
            aria-expanded={aiOpen}
            onClick={() => setAiOpen((open) => !open)}
          >
            <span className="flex items-center gap-1.5">
              <Wand2 className="size-3.5 text-primary" /> AI Plan Day
            </span>
            {aiOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>

          {aiOpen && (
            <div className="space-y-2.5 border-t p-3.5">
              <Textarea
                rows={2}
                placeholder="Tell BuddyX what you have to do on this date…"
                aria-label="List of works to schedule"
                value={works}
                onChange={(e) => setWorks(e.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={createReminders}
                    onChange={(e) => setCreateReminders(e.target.checked)}
                  />
                  Auto-set alarms
                </label>
                <Button
                  size="sm"
                  disabled={assembleMut.isPending || !works.trim()}
                  onClick={() => assembleMut.mutate()}
                >
                  <Sparkles className="size-3.5" />
                  {assembleMut.isPending ? "Planning…" : "Assemble"}
                </Button>
              </div>
              <div className="flex gap-2 border-t pt-2.5">
                <Input
                  aria-label="Ask BuddyX to change schedule"
                  placeholder="Move or adjust a task…"
                  value={adjustPrompt}
                  onChange={(e) => setAdjustPrompt(e.target.value)}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={adjustMut.isPending || !adjustPrompt.trim()}
                  onClick={() => adjustMut.mutate(adjustPrompt.trim())}
                >
                  Apply
                </Button>
              </div>
              {summary && (
                <p className="rounded-xl bg-primary/5 p-2.5 text-xs text-muted-foreground">
                  {summary}
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
