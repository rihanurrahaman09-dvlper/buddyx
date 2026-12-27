import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGoogleCalendarUrl,
  buildRecapDigest,
  detectSnoozedHabits,
  memoriesToMarkdown,
  plannerToIcs,
  plannerToMarkdown,
} from "./routines";

test("buildRecapDigest counts 24h tasks, highlights, and weak flashcards", () => {
  const now = new Date("2026-12-06T15:00:00Z");
  const digest = buildRecapDigest({
    tasks: [
      { id: "1", title: "Physics chapter 2", day: "2026-12-06", done: true },
      { id: "2", title: "Lab report", day: "2026-12-06", done: false },
      {
        id: "3",
        title: "Old task",
        day: "2026-11-01",
        done: true,
        created_at: "2026-11-01T10:00:00Z",
      },
    ],
    messages: [
      {
        id: "m1",
        role: "user",
        content: "Quiz me on Newton laws",
        created_at: "2026-12-06T12:00:00Z",
      },
      { id: "m2", role: "user", content: "Old chat", created_at: "2026-12-01T12:00:00Z" },
    ],
    flashcardsCount: 5,
    srProgress: {
      f1: { intervalDays: 0, ease: 1.8, dueAt: "2026-12-06T12:00:00Z", lapses: 1, reps: 0 },
    },
    totalSessions: 4,
    currentStreak: 2,
    now,
  });

  assert.equal(digest.tasksCompleted, 1);
  assert.equal(digest.tasksTotal, 2);
  assert.equal(digest.focusSessions, 4);
  assert.equal(digest.weakFlashcards, 1);
  assert.deepEqual(digest.chatHighlights, ["Quiz me on Newton laws"]);
});

test("detectSnoozedHabits flags tasks snoozed or repeated >= 2 times", () => {
  const nudges = detectSnoozedHabits(
    [
      { id: "t1", title: "05:00 PM · Math problem set", day: "2026-12-06", done: false },
      { id: "t2", title: "Finish essay", day: "2026-12-06", done: true },
    ],
    { "math problem set": 3 },
  );
  assert.equal(nudges.length, 1);
  assert.equal(nudges[0]?.snoozeCount, 3);
});

test("export generators produce valid Markdown, ICS, and Google Calendar links", () => {
  const md = plannerToMarkdown("2026-12-06", [
    { id: "1", title: "Review Calculus", day: "2026-12-06", done: true },
  ]);
  assert.ok(md.includes("- [x] Review Calculus"));

  const memMd = memoriesToMarkdown([{ tag: "PERMANENT", text: "Exam is on Friday" }]);
  assert.ok(memMd.includes("**PERMANENT**: Exam is on Friday"));

  const ics = plannerToIcs("2026-12-06", [
    { id: "1", title: "Chemistry", day: "2026-12-06", done: false },
  ]);
  assert.ok(ics.includes("BEGIN:VCALENDAR"));
  assert.ok(ics.includes("SUMMARY:Chemistry"));

  const gcal = buildGoogleCalendarUrl({ title: "Study Physics", durationMinutes: 60 });
  assert.ok(gcal.startsWith("https://calendar.google.com/calendar/render?"));
  assert.ok(gcal.includes("Study+Physics"));
});
