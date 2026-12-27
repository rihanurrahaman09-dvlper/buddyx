import test from "node:test";
import assert from "node:assert/strict";
import { buildLibraryRagInstruction, classifyStudyDeck, scheduleCardReview } from "./study-sr";
import type { CardSrEntry } from "./workspace";

test("scheduleCardReview penalizes lapses and boosts easy intervals", () => {
  const now = new Date("2026-12-06T12:00:00Z");
  const missed = scheduleCardReview(undefined, "again", now);
  assert.equal(missed.lapses, 1);
  assert.equal(missed.intervalDays, 0);
  assert.ok(missed.ease < 2.5);

  const easy1 = scheduleCardReview(undefined, "easy", now);
  assert.equal(easy1.reps, 1);
  assert.equal(easy1.intervalDays, 3);

  const easy2 = scheduleCardReview(easy1, "easy", now);
  assert.equal(easy2.reps, 2);
  assert.equal(easy2.intervalDays, 6);
});

test("classifyStudyDeck puts weak and due cards ahead of mastered cards", () => {
  const now = new Date("2026-12-06T12:00:00Z");
  const cards = [
    { id: "c1", subject: "Bio", question: "Mastered Q", answer: "A" },
    { id: "c2", subject: "Bio", question: "Weak Q", answer: "B" },
    { id: "c3", subject: "Bio", question: "New Q", answer: "C" },
  ];
  const progress: Record<string, CardSrEntry> = {
    c1: {
      intervalDays: 10,
      ease: 2.6,
      dueAt: "2026-12-16T12:00:00Z",
      lapses: 0,
      reps: 3,
    },
    c2: {
      intervalDays: 0,
      ease: 1.9,
      dueAt: "2026-12-06T11:00:00Z",
      lapses: 2,
      reps: 0,
    },
  };
  const deck = classifyStudyDeck(cards, progress, now);
  assert.equal(deck.weakCount, 1);
  assert.equal(deck.dueCount, 2);
  assert.equal(deck.masteredCount, 1);
  assert.equal(deck.ranked[0]?.id, "c2");
});

test("buildLibraryRagInstruction incorporates student class and goals", () => {
  const prompt = buildLibraryRagInstruction({
    title: "Chapter 3 Cell Biology.pdf",
    mode: "quiz",
    className: "Grade 11",
    school: "Science Academy",
  });
  assert.ok(prompt.includes("Grade 11"));
  assert.ok(prompt.includes("Chapter 3 Cell Biology.pdf"));
});
