import type { CardSrEntry } from "./workspace";

export type TaskLike = {
  id: string;
  title: string;
  day: string;
  done: boolean;
  created_at?: string;
};

export type MessageLike = {
  id: string;
  role: string;
  content: string;
  created_at: string;
};

export type ReminderLike = {
  id: string;
  title: string;
  due_at: string;
  recurrence: string;
  done?: boolean;
};

export type RecapDigest = {
  windowLabel: string;
  tasksCompleted: number;
  tasksTotal: number;
  completedTitles: string[];
  pendingTitles: string[];
  focusSessions: number;
  focusStreak: number;
  flashcardsTotal: number;
  weakFlashcards: number;
  dueFlashcards: number;
  recentMessagesCount: number;
  chatHighlights: string[];
};

export function buildRecapDigest(params: {
  tasks: readonly TaskLike[];
  messages: readonly MessageLike[];
  flashcardsCount: number;
  srProgress: Record<string, CardSrEntry>;
  totalSessions: number;
  currentStreak: number;
  now?: Date;
}): RecapDigest {
  const now = params.now ?? new Date();
  const cutoffMs = now.getTime() - 24 * 60 * 60 * 1000;
  const todayStr = now.toLocaleDateString("en-CA");
  const yesterdayStr = new Date(now.getTime() - 86_400_000).toLocaleDateString("en-CA");

  const windowTasks = params.tasks.filter(
    (t) =>
      t.day === todayStr ||
      t.day === yesterdayStr ||
      (t.created_at ? new Date(t.created_at).getTime() >= cutoffMs : false),
  );
  const completedTasks = windowTasks.filter((t) => t.done);
  const pendingTasks = windowTasks.filter((t) => !t.done);

  const recentMsgs = params.messages.filter((m) => new Date(m.created_at).getTime() >= cutoffMs);
  const chatHighlights = recentMsgs
    .filter((m) => m.role === "user")
    .map((m) => m.content.replace(/\s+/g, " ").trim())
    .filter((txt) => txt.length >= 8)
    .slice(0, 5)
    .map((txt) => (txt.length > 96 ? `${txt.slice(0, 93)}…` : txt));

  let weakFlashcards = 0;
  let dueFlashcards = 0;
  for (const entry of Object.values(params.srProgress)) {
    if (entry.lapses > 0 || entry.ease < 2.2) weakFlashcards++;
    if (!entry.dueAt || new Date(entry.dueAt).getTime() <= now.getTime()) dueFlashcards++;
  }

  return {
    windowLabel: "Last 24 hours",
    tasksCompleted: completedTasks.length,
    tasksTotal: windowTasks.length,
    completedTitles: completedTasks.map((t) => t.title).slice(0, 8),
    pendingTitles: pendingTasks.map((t) => t.title).slice(0, 6),
    focusSessions: params.totalSessions,
    focusStreak: params.currentStreak,
    flashcardsTotal: params.flashcardsCount,
    weakFlashcards,
    dueFlashcards,
    recentMessagesCount: recentMsgs.length,
    chatHighlights,
  };
}

export type HabitNudge = {
  key: string;
  taskTitle: string;
  snoozeCount: number;
  suggestion: string;
};

export function normalizeTaskKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, "")
    .replace(/[^a-z0-9\u0980-\u09ff]+/g, " ")
    .trim();
}

export function detectSnoozedHabits(
  tasks: readonly TaskLike[],
  snoozeCounts: Record<string, number>,
  threshold = 2,
): HabitNudge[] {
  const seen = new Set<string>();
  const nudges: HabitNudge[] = [];

  // Check active incomplete tasks against explicit snooze counts AND repeated carried-over incomplete tasks
  const unfinishedCounts = new Map<string, number>();
  for (const t of tasks) {
    if (t.done) continue;
    const key = normalizeTaskKey(t.title);
    if (!key) continue;
    unfinishedCounts.set(key, (unfinishedCounts.get(key) ?? 0) + 1);
  }

  for (const t of tasks) {
    if (t.done) continue;
    const key = normalizeTaskKey(t.title);
    if (!key || seen.has(key)) continue;
    const explicitSnoozes = snoozeCounts[key] ?? snoozeCounts[t.title] ?? 0;
    const carriedCount = (unfinishedCounts.get(key) ?? 1) - 1;
    const total = Math.max(explicitSnoozes, carriedCount >= 1 ? carriedCount + 1 : 0);
    if (total >= threshold) {
      seen.add(key);
      nudges.push({
        key,
        taskTitle: t.title,
        snoozeCount: total,
        suggestion: `You deferred "${t.title}" ${total} times. Want to break it into 2 smaller steps or pick a calmer time?`,
      });
    }
  }

  return nudges.slice(0, 3);
}

export function plannerToMarkdown(day: string, tasks: readonly TaskLike[]): string {
  const header = `# BuddyX Daily Plan — ${day}\n\n`;
  if (!tasks.length) return `${header}_No tasks scheduled yet._\n`;
  const lines = tasks.map((t) => `- [${t.done ? "x" : " "}] ${t.title}`);
  const done = tasks.filter((t) => t.done).length;
  return `${header}Progress: ${done}/${tasks.length} completed\n\n${lines.join("\n")}\n`;
}

export function memoriesToMarkdown(
  memories: readonly { tag: string; text: string; created_at?: string }[],
  heading = "BuddyX Memory & Knowledge Summary",
): string {
  const lines = memories.map(
    (m) => `- **${m.tag}**: ${m.text}${m.created_at ? ` (${m.created_at.slice(0, 10)})` : ""}`,
  );
  return `# ${heading}\n\n${lines.length ? lines.join("\n") : "_No saved memories yet._"}\n`;
}

function formatIcsUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

export function plannerToIcs(
  day: string,
  tasks: readonly TaskLike[],
  reminders: readonly ReminderLike[] = [],
): string {
  const nowStamp = formatIcsUtc(new Date());
  const events: string[] = [];

  reminders.forEach((rem, idx) => {
    const start = new Date(rem.due_at);
    if (!Number.isFinite(start.getTime())) return;
    const end = new Date(start.getTime() + 30 * 60_000);
    events.push(
      [
        "BEGIN:VEVENT",
        `UID:buddyx-rem-${rem.id || idx}@buddyx.app`,
        `DTSTAMP:${nowStamp}`,
        `DTSTART:${formatIcsUtc(start)}`,
        `DTEND:${formatIcsUtc(end)}`,
        `SUMMARY:${escapeIcsText(rem.title)}`,
        "DESCRIPTION:Scheduled in BuddyX",
        "END:VEVENT",
      ].join("\r\n"),
    );
  });

  tasks.forEach((task, idx) => {
    const baseHour = Math.min(20, 9 + idx);
    const start = new Date(`${day}T${String(baseHour).padStart(2, "0")}:00:00`);
    const safeStart = Number.isFinite(start.getTime()) ? start : new Date();
    const end = new Date(safeStart.getTime() + 45 * 60_000);
    events.push(
      [
        "BEGIN:VEVENT",
        `UID:buddyx-task-${task.id || idx}@buddyx.app`,
        `DTSTAMP:${nowStamp}`,
        `DTSTART:${formatIcsUtc(safeStart)}`,
        `DTEND:${formatIcsUtc(end)}`,
        `SUMMARY:${escapeIcsText(`${task.done ? "[Done] " : ""}${task.title}`)}`,
        "DESCRIPTION:BuddyX Planner Task",
        "END:VEVENT",
      ].join("\r\n"),
    );
  });

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//BuddyX//Personal Assistant//EN",
    ...events,
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

export function buildGoogleCalendarUrl(params: {
  title: string;
  details?: string;
  startIso?: string;
  durationMinutes?: number;
}): string {
  const start = params.startIso ? new Date(params.startIso) : new Date(Date.now() + 60 * 60_000);
  const safeStart = Number.isFinite(start.getTime()) ? start : new Date();
  const end = new Date(safeStart.getTime() + (params.durationMinutes ?? 45) * 60_000);
  const url = new URL("https://calendar.google.com/calendar/render");
  url.searchParams.set("action", "TEMPLATE");
  url.searchParams.set("text", params.title);
  url.searchParams.set("dates", `${formatIcsUtc(safeStart)}/${formatIcsUtc(end)}`);
  if (params.details) url.searchParams.set("details", params.details);
  return url.toString();
}
