import type { CardSrEntry } from "./workspace";

export type ReviewRating = "again" | "hard" | "good" | "easy";

export type FlashcardLike = {
  id: string;
  subject: string;
  question: string;
  answer: string;
  created_at?: string;
};

export function scheduleCardReview(
  prev: CardSrEntry | undefined,
  rating: ReviewRating,
  now = new Date(),
): CardSrEntry {
  const easeBase = prev?.ease ?? 2.5;
  const prevInterval = prev?.intervalDays ?? 0;
  const prevLapses = prev?.lapses ?? 0;
  const prevReps = prev?.reps ?? 0;

  let ease = easeBase;
  let intervalDays = 1;
  let lapses = prevLapses;
  let reps = prevReps;

  if (rating === "again") {
    ease = Math.max(1.3, Number((easeBase - 0.2).toFixed(2)));
    intervalDays = 0; // Due immediately / same session weak spot
    lapses = prevLapses + 1;
    reps = 0;
  } else if (rating === "hard") {
    ease = Math.max(1.3, Number((easeBase - 0.12).toFixed(2)));
    intervalDays = prevInterval <= 1 ? 1 : Math.max(2, Math.round(prevInterval * 1.2));
    reps = prevReps + 1;
  } else if (rating === "good") {
    ease = Math.min(3.5, Number(easeBase.toFixed(2)));
    intervalDays =
      prevReps === 0 ? 1 : prevReps === 1 ? 3 : Math.max(4, Math.round(prevInterval * ease));
    reps = prevReps + 1;
  } else {
    ease = Math.min(3.5, Number((easeBase + 0.15).toFixed(2)));
    intervalDays =
      prevReps === 0 ? 3 : prevReps === 1 ? 6 : Math.max(6, Math.round(prevInterval * ease * 1.3));
    reps = prevReps + 1;
  }

  const dueDate = new Date(
    now.getTime() + (intervalDays === 0 ? 10 * 60_000 : intervalDays * 86_400_000),
  );

  return {
    intervalDays,
    ease,
    dueAt: dueDate.toISOString(),
    lapses,
    reps,
  };
}

export function classifyStudyDeck<T extends FlashcardLike>(
  cards: readonly T[],
  srProgress: Record<string, CardSrEntry>,
  now = new Date(),
) {
  const nowMs = now.getTime();
  const weakCards: T[] = [];
  const dueCards: T[] = [];
  const masteredCards: T[] = [];

  for (const card of cards) {
    const entry = srProgress[card.id];
    const isDue = !entry || !entry.dueAt || new Date(entry.dueAt).getTime() <= nowMs;
    const isWeak = Boolean(entry && (entry.lapses > 0 || entry.ease < 2.2));

    if (isWeak) weakCards.push(card);
    if (isDue) dueCards.push(card);
    if (entry && entry.reps >= 2 && entry.lapses === 0 && !isDue) {
      masteredCards.push(card);
    }
  }

  // Prioritize weak & due cards first for hands-free voice quizzes
  const ranked = [...cards].sort((a, b) => {
    const sa = srProgress[a.id];
    const sb = srProgress[b.id];
    const scoreA =
      (sa ? sa.lapses * 10 - sa.reps : 3) +
      (!sa || !sa.dueAt || new Date(sa.dueAt).getTime() <= nowMs ? 20 : 0);
    const scoreB =
      (sb ? sb.lapses * 10 - sb.reps : 3) +
      (!sb || !sb.dueAt || new Date(sb.dueAt).getTime() <= nowMs ? 20 : 0);
    return scoreB - scoreA;
  });

  return {
    ranked,
    weakCards,
    dueCards,
    masteredCards,
    dueCount: dueCards.length,
    weakCount: weakCards.length,
    masteredCount: masteredCards.length,
  };
}

export function buildLibraryRagInstruction(params: {
  title: string;
  mode: "summarize" | "quiz" | "ask";
  question?: string;
  className?: string;
  school?: string;
  goals?: string;
}): string {
  const studentContext = [
    params.className ? `Class/Grade: ${params.className}` : "",
    params.school ? `School: ${params.school}` : "",
    params.goals ? `Goals: ${params.goals}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const prefix = studentContext
    ? `Tailor explanation to student profile (${studentContext}). `
    : "";
  if (params.mode === "summarize") {
    return `${prefix}Read and summarize the study material "${params.title}" clearly in spoken-friendly sections with key takeaways so I can listen hands-free.`;
  }
  if (params.mode === "quiz") {
    return `${prefix}Create 4 crisp Q&A flashcards/quiz questions grounded strictly in "${params.title}" (focus on key concepts and common exam traps).${params.question ? ` Extra focus: ${params.question}` : ""}`;
  }
  return `${prefix}Answer the user's question grounded strictly in "${params.title}": ${params.question || "Explain the main ideas clearly."}`;
}
