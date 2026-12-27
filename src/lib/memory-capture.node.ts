import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isDuplicateMemoryContent,
  shouldAttemptAutoMemory,
  stripMemoryTagPrefix,
} from "./memory-capture";

describe("memory capture deduplication and filtering", () => {
  it("strips memory category tags cleanly", () => {
    assert.equal(stripMemoryTagPrefix("[CHAT_LEARNED] Likes iced coffee"), "Likes iced coffee");
    assert.equal(stripMemoryTagPrefix("[PERMANENT] Preparing for SAT"), "Preparing for SAT");
  });

  it("detects exact, substring, and high-overlap duplicate memories", () => {
    const existing = [
      "[PERMANENT] Studies Physics at BUET",
      "Chemistry exam scheduled for Friday morning",
    ];
    assert.equal(isDuplicateMemoryContent(existing, "studies physics at buet!"), true);
    assert.equal(
      isDuplicateMemoryContent(existing, "Has Chemistry exam scheduled on Friday morning"),
      true,
    );
    assert.equal(isDuplicateMemoryContent(existing, "Plays acoustic guitar every weekend"), false);
  });

  it("skips trivial greetings, media commands, and generic non-personal queries", () => {
    assert.equal(shouldAttemptAutoMemory("hi"), false);
    assert.equal(shouldAttemptAutoMemory("play lofi beats"), false);
    assert.equal(shouldAttemptAutoMemory("what is the weather today?"), false);
    assert.equal(shouldAttemptAutoMemory("I have my organic chemistry exam next Monday."), true);
    assert.equal(shouldAttemptAutoMemory("I study math at 8pm"), true);
    assert.equal(shouldAttemptAutoMemory("Always quiz me briefly after my notes"), true);
  });
});
