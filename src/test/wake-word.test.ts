import { describe, expect, it } from "vitest";
import {
  buildWakeActivationGreeting,
  matchesWakePhrase,
  readStoredWakeConsent,
  shouldFallbackToMicWake,
  voiceUsage,
  writeStoredWakeConsent,
} from "@/lib/wake-word";

describe("BuddyX wake activation", () => {
  it("activates strictly on Hey BuddyX, Hey Buddy, and explicit BuddyX variants", () => {
    expect(matchesWakePhrase("Hey BuddyX")).toBe(true);
    expect(matchesWakePhrase("Hey Buddy")).toBe(true);
    expect(matchesWakePhrase("hey buddy x, help me")).toBe(true);
    expect(matchesWakePhrase("hi buddy ex what time is it")).toBe(true);
    expect(matchesWakePhrase("hey badi x open capture")).toBe(true);
    expect(matchesWakePhrase("buddy eks start voice")).toBe(true);
    expect(matchesWakePhrase("BuddyX")).toBe(true);
  });
  it("does not activate on ordinary conversation, look-alikes, or bare buddy", () => {
    expect(matchesWakePhrase("My buddy is coming over")).toBe(false);
    expect(matchesWakePhrase("Buddy")).toBe(false);
    expect(matchesWakePhrase("Hi Buddy")).toBe(false);
    expect(matchesWakePhrase("Okay buddy, help me")).toBe(false);
    expect(matchesWakePhrase("a body of water")).toBe(false);
    expect(matchesWakePhrase("he said body")).toBe(false);
    expect(matchesWakePhrase("yo buddy how are you")).toBe(false);
    expect(matchesWakePhrase("hello buddy")).toBe(false);
    expect(matchesWakePhrase("body eggs")).toBe(false);
    expect(matchesWakePhrase("Hey look at this")).toBe(false);
    expect(matchesWakePhrase("ok fine let's go")).toBe(false);
  });
  it("does not match a longer unrelated word", () =>
    expect(matchesWakePhrase("Hey BuddyXylophone")).toBe(false));
  it("supports custom user-renamed wake phrases", () => {
    expect(matchesWakePhrase("Hey Nova help me", "Hey Nova")).toBe(true);
    expect(matchesWakePhrase("Hey BuddyX", "Hey Nova")).toBe(false);
    expect(matchesWakePhrase("Hey Buddy", "Hey Nova")).toBe(false);
  });
  it("classifies network and service errors for mic VAD fallback", () => {
    expect(shouldFallbackToMicWake("network")).toBe(true);
    expect(shouldFallbackToMicWake("service-not-allowed")).toBe(true);
    expect(shouldFallbackToMicWake("not-available")).toBe(true);
    expect(shouldFallbackToMicWake("audio-capture")).toBe(true);
    expect(shouldFallbackToMicWake("not-allowed")).toBe(false);
    expect(shouldFallbackToMicWake("no-speech")).toBe(false);
  });
  it("persists wake consent in localStorage cleanly", () => {
    localStorage.clear();
    expect(readStoredWakeConsent()).toBe(false);
    writeStoredWakeConsent(true);
    expect(readStoredWakeConsent()).toBe(true);
  });
  it("formats wake activation confirmation greeting with user name or generic fallback", () => {
    expect(buildWakeActivationGreeting("Rihan")).toBe("Hello Rihan, I'm active!");
    expect(buildWakeActivationGreeting("  Alex  ")).toBe("Hello Alex, I'm active!");
    expect(buildWakeActivationGreeting("friend")).toBe("I'm active!");
    expect(buildWakeActivationGreeting("")).toBe("I'm active!");
    expect(buildWakeActivationGreeting(null)).toBe("I'm active!");
  });
  it("reports the voice initialization minimum without adding it again", () => {
    expect(voiceUsage(10)).toBe(15);
    expect(voiceUsage(90)).toBe(90);
  });
});
