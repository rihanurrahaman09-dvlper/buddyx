import { describe, expect, it } from "vitest";
import {
  evaluateNumberGuess,
  generateMathQuestion,
  getNumberHuntMaxAttempts,
  nextSimonSequence,
  parseGameNavigationFromText,
  pickNextScrambleWord,
  scrambleWord,
} from "@/lib/buddy-games";
import {
  buildModelFallbackChain,
  CHAT_BACKUP_MODELS,
  CHAT_FALLBACK_MODEL,
  CHAT_HIGH_MODEL,
  CHAT_LOW_MODEL,
  classifyChatModelTier,
  shouldUseLiveSearch,
} from "@/lib/model-routing";

describe("Chat model routing & real-time reliability", () => {
  it("prioritizes healthy Gemini models and includes deduplicated backup chain", () => {
    const lowChain = buildModelFallbackChain("low");
    const highChain = buildModelFallbackChain("high");
    expect(lowChain).toEqual([
      CHAT_LOW_MODEL,
      CHAT_FALLBACK_MODEL,
      CHAT_HIGH_MODEL,
      ...CHAT_BACKUP_MODELS,
    ]);
    expect(highChain).toEqual([
      CHAT_HIGH_MODEL,
      CHAT_LOW_MODEL,
      CHAT_FALLBACK_MODEL,
      ...CHAT_BACKUP_MODELS,
    ]);
    expect(new Set(highChain).size).toBe(highChain.length);
  });

  it("triggers live search for real-time topics while sparing personal queries", () => {
    expect(shouldUseLiveSearch("What is the bitcoin price right now?")).toBe(true);
    expect(shouldUseLiveSearch("Who won the match today?")).toBe(true);
    expect(shouldUseLiveSearch("Who is the CEO of Apple?")).toBe(true);
    expect(shouldUseLiveSearch("What is my schedule today?")).toBe(false);
    expect(shouldUseLiveSearch("hi buddy")).toBe(false);
    expect(classifyChatModelTier("Explain quantum physics step by step")).toBe("high");
  });
});

describe("New interactive games pure engines", () => {
  it("scrambles words without matching original and avoids repeating previous word", () => {
    const out = scrambleWord("ORBIT", () => 0.25);
    expect(out).not.toBe("ORBIT");
    expect(out.split("").sort()).toEqual("ORBIT".split("").sort());

    const next = pickNextScrambleWord("ORBIT", "chill", () => 0.15);
    expect(next.entry.word).not.toBe("ORBIT");
    expect(next.entry.word.length).toBeLessThanOrEqual(6);
  });

  it("generates Math Blitz questions with 4 distinct valid choices", () => {
    const q = generateMathQuestion("smart", 4, () => 0.62);
    expect(q.choices).toHaveLength(4);
    expect(new Set(q.choices).size).toBe(4);
    expect(q.choices).toContain(q.answer);
    expect(q.choices.every((c) => c >= 0)).toBe(true);
  });

  it("extends Simon Pulse sequence properly", () => {
    expect(nextSimonSequence([1, 3], () => 0.1)).toEqual([1, 3, 0]);
  });

  it("scores Number Hunt guesses with hot/cold feedback", () => {
    expect(getNumberHuntMaxAttempts("chill")).toBe(10);
    expect(getNumberHuntMaxAttempts("smart")).toBe(7);
    expect(evaluateNumberGuess(64, 64).relation).toBe("correct");
    expect(evaluateNumberGuess(64, 62).temperature).toBe("scorching");
    expect(evaluateNumberGuess(64, 62).relation).toBe("higher");
    expect(evaluateNumberGuess(64, 20).temperature).toBe("freezing");
    expect(evaluateNumberGuess(64, 95).relation).toBe("lower");
  });

  it("recognizes voice/chat intents for all 8 games", () => {
    expect(parseGameNavigationFromText("play word scramble")).toBe("wordscramble");
    expect(parseGameNavigationFromText("let's play math blitz")).toBe("mathblitz");
    expect(parseGameNavigationFromText("open simon pulse")).toBe("simon");
    expect(parseGameNavigationFromText("guess the number")).toBe("numberguess");
    expect(parseGameNavigationFromText("play connect 4")).toBe("connect4");
    expect(parseGameNavigationFromText("play tic tac toe")).toBe("tictactoe");
    expect(parseGameNavigationFromText("play rps")).toBe("rps");
    expect(parseGameNavigationFromText("play memory match")).toBe("memory");
  });
});
