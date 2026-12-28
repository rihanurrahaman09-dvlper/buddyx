import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildModelFallbackChain,
  CHAT_BACKUP_MODELS,
  CHAT_FALLBACK_MODEL,
  CHAT_HIGH_MODEL,
  CHAT_LOW_MODEL,
  classifyChatModelTier,
  shouldUseLiveSearch,
} from "./model-routing";

describe("Fast AI model tiering & fallback chain", () => {
  it("routes normal messages and controls to fast low model without live search", () => {
    assert.equal(classifyChatModelTier("hi buddy"), "low");
    assert.equal(classifyChatModelTier("What is my name?"), "low");
    assert.equal(classifyChatModelTier("Set an alarm for 10pm medicine"), "low");
    assert.equal(classifyChatModelTier("Take a screenshot of my PC screen"), "low");
    assert.equal(shouldUseLiveSearch("What is my schedule today?"), false);
    assert.deepEqual(buildModelFallbackChain("low"), [
      CHAT_LOW_MODEL,
      CHAT_FALLBACK_MODEL,
      CHAT_HIGH_MODEL,
      ...CHAT_BACKUP_MODELS,
    ]);
  });

  it("routes news, live search, complex reasoning, and attachments to high model with failover", () => {
    assert.equal(classifyChatModelTier("Tell me today's breaking news in Bangladesh"), "high");
    assert.equal(shouldUseLiveSearch("What is the weather in Dhaka right now?"), true);
    assert.equal(shouldUseLiveSearch("Who won the match today?"), true);
    assert.equal(classifyChatModelTier("Debug this TypeScript async bug step by step"), "high");
    assert.equal(classifyChatModelTier("Describe this", true), "high");
    assert.deepEqual(buildModelFallbackChain("high"), [
      CHAT_HIGH_MODEL,
      CHAT_LOW_MODEL,
      CHAT_FALLBACK_MODEL,
      ...CHAT_BACKUP_MODELS,
    ]);
  });
});
