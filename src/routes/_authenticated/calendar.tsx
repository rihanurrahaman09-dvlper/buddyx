import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { Bell, Check, ChevronLeft, ChevronRight, Clock, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/calendar")({
  head: () => ({ meta: [{ title: "Calendar & Alarms — BuddyX" }] }),
  component: CalendarPage,
});

function CalendarPage() {
  const qc = useQueryClient();
  const [cursorMonth, setCursorMonth] = useState(() => startOfMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState(() => new Date());
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [recurrence, setRecurrence] = useState<"once" | "daily" | "weekly">("once");
  const [saving, setSaving] = useState(false);

  const reminders = useQuery({
    queryKey: ["reminders"],
    queryFn: async () => {
      const r = await supabase.from("reminders").select("*").eq("done", false).order("due_at");
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const selectedDayStr = format(selectedDay, "yyyy-MM-dd");
  const dayTasks = useQuery({
    queryKey: ["planner", selectedDayStr],
    queryFn: async () => {
      const r = await supabase
        .from("planner_tasks")
        .select("*")
        .eq("day", selectedDayStr)
        .order("created_at");
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(cursorMonth));
    const end = endOfWeek(endOfMonth(cursorMonth));
    return eachDayOfInterval({ start, end });
  }, [cursorMonth]);

  async function addReminder(e: React.FormEvent) {
    e.preventDefault();
    const date = new Date(due);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
      toast.error("Choose a future reminder time.");
      return;
    }
    setSaving(true);
    const r = await supabase
      .from("reminders")
      .insert({ title: title.trim(), due_at: date.toISOString(), recurrence });
    setSaving(false);
    if (r.error) {
      toast.error("Could not save alarm.");
      return;
    }
    setTitle("");
    setDue("");
    void qc.invalidateQueries({ queryKey: ["reminders"] });
    toast.success("Alarm set!");
  }

  async function deleteReminder(id: string) {
    const r = await supabase.from("reminders").delete().eq("id", id);
    if (r.error) toast.error("Could not delete alarm.");
    else {
      void qc.invalidateQueries({ queryKey: ["reminders"] });
      toast.success("Alarm removed.");
    }
  }

  const dayReminders = (reminders.data ?? []).filter((r) =>
    isSameDay(new Date(r.due_at), selectedDay),
  );
  const filteredDayTasks = (dayTasks.data ?? []).filter((t) => t.day === selectedDayStr);

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6 md:p-8">
      <div className="mx-auto w-full max-w-4xl space-y-5">
        <header className="flex items-center justify-between gap-3 border-b pb-3">
          <h1 className="font-display text-xl font-semibold sm:text-2xl">Calendar &amp; Alarms</h1>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-xs"
            onClick={async () => {
              if (!("Notification" in window)) {
                toast.error("Notifications are unavailable here.");
                return;
              }
              const res = await Notification.requestPermission();
              toast(res === "granted" ? "Notifications enabled" : "Permission not granted");
            }}
          >
            <Bell className="size-3.5" /> Alerts
          </Button>
        </header>

        <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
          <section className="space-y-4 rounded-2xl border bg-card/60 p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold">
                {format(cursorMonth, "MMMM yyyy")}
              </h2>
              <div className="flex items-center gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label="Previous month"
                  onClick={() => setCursorMonth((m) => subMonths(m, 1))}
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-2.5 text-xs"
                  onClick={() => {
                    const today = new Date();
                    setCursorMonth(startOfMonth(today));
                    setSelectedDay(today);
                  }}
                >
                  Today
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label="Next month"
                  onClick={() => setCursorMonth((m) => addMonths(m, 1))}
                >
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted-foreground">
              {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
                <div key={i} className="py-1">
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {days.map((day) => {
                const count = (reminders.data ?? []).filter((r) =>
                  isSameDay(new Date(r.due_at), day),
                ).length;
                const active = isSameDay(day, selectedDay);
                const today = isSameDay(day, new Date());
                const inMonth = isSameMonth(day, cursorMonth);
                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    onClick={() => setSelectedDay(day)}
                    className={`flex h-10 flex-col items-center justify-center rounded-xl text-xs transition-colors ${
                      active
                        ? "bg-primary font-semibold text-primary-foreground"
                        : today
                          ? "border border-primary/50 bg-primary/10 font-medium"
                          : "hover:bg-accent/60"
                    } ${!inMonth ? "opacity-35" : ""}`}
                  >
                    <span>{format(day, "d")}</span>
                    {count > 0 && (
                      <span
                        className={`mt-0.5 size-1.5 rounded-full ${
                          active ? "bg-primary-foreground" : "bg-primary"
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5 border-t pt-3">
              <p className="text-xs font-semibold text-muted-foreground">
                {format(selectedDay, "EEE, MMM d")} · {dayReminders.length} alarm ·{" "}
                {filteredDayTasks.length} task
              </p>
              {dayReminders.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-background/60 px-3 py-1.5 text-xs"
                >
                  <span className="truncate font-medium">{r.title}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {new Date(r.due_at).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              ))}
              {filteredDayTasks.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-background/40 px-3 py-1.5 text-xs text-muted-foreground"
                >
                  <span className={t.done ? "line-through" : ""}>{t.title}</span>
                  <span>{t.done ? "Done" : "Task"}</span>
                </div>
              ))}
              {dayReminders.length === 0 && filteredDayTasks.length === 0 && (
                <p className="text-xs text-muted-foreground">Clear day.</p>
              )}
            </div>
          </section>

          <section className="space-y-4">
            <form
              onSubmit={(e) => void addReminder(e)}
              className="space-y-2.5 rounded-2xl border bg-card/60 p-4"
            >
              <h2 className="flex items-center gap-1.5 font-display text-sm font-semibold">
                <Plus className="size-4 text-primary" /> New Alarm
              </h2>
              <Input
                id="cal-title"
                aria-label="Alarm title"
                placeholder="Alarm or reminder title…"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <Input
                  id="cal-due"
                  aria-label="Date and time"
                  type="datetime-local"
                  required
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                />
                <Label htmlFor="cal-rec" className="sr-only">
                  Repeat
                </Label>
                <select
                  id="cal-rec"
                  value={recurrence}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "once" || v === "daily" || v === "weekly") setRecurrence(v);
                  }}
                  className="h-9 rounded-md border bg-background px-2.5 text-xs"
                >
                  <option value="once">Once</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </select>
              </div>
              <Button type="submit" size="sm" disabled={saving || !title.trim()} className="w-full">
                Set alarm
              </Button>
            </form>

            <div className="space-y-1.5 rounded-2xl border bg-card/60 p-4">
              <h2 className="font-display text-sm font-semibold">Upcoming Alarms</h2>
              {(reminders.data ?? []).map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 border-b py-2 last:border-b-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{r.title}</p>
                    <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Clock className="size-3" />
                      {new Date(r.due_at).toLocaleString()}
                      {r.recurrence !== "once" ? ` · ${r.recurrence}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label={`Mark ${r.title} done`}
                      onClick={async () => {
                        await supabase.from("reminders").update({ done: true }).eq("id", r.id);
                        void qc.invalidateQueries({ queryKey: ["reminders"] });
                      }}
                    >
                      <Check className="size-3.5 text-primary" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label={`Delete ${r.title}`}
                      onClick={() => void deleteReminder(r.id)}
                    >
                      <Trash2 className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
              {(reminders.data?.length ?? 0) === 0 && (
                <p className="text-xs text-muted-foreground">No upcoming alarms.</p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
