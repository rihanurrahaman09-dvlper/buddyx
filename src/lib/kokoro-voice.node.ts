import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  KOKORO_VOICES,
  detectAdaptiveVoiceProfile,
  kokoroVoiceForBotGender,
  resolveEffectiveVoiceEngine,
  sanitizeTextForSpeech,
  splitIntoSpeechSentences,
  stripMarkdownForSpeech,
} from "./kokoro-voice";

describe("Kokoro-82M speech sanitizer, sentence queueing & adaptive device routing", () => {
  it("strips URLs, fenced code blocks, markdown symbols, and repeated punctuation", () => {
    const raw = [
      "## **Today's Update**!!!",
      "Check _this_ `code_snippet` & [BBC News](https://bbc.co.uk) at https://example.com/live?x=1&y=2 or www.google.com.",
      "```ts\nconst secret = 123;\nconsole.log(secret);\n```",
      "Wait.... are we ready??? Yes --- let's go!!",
      "<!--actions:[{}]-->",
    ].join("\n");
    const cleaned = sanitizeTextForSpeech(raw);
    assert.equal(stripMarkdownForSpeech(raw), cleaned);
    assert.equal(cleaned.includes("*"), false);
    assert.equal(cleaned.includes("#"), false);
    assert.equal(cleaned.includes("_"), false);
    assert.equal(cleaned.includes("`"), false);
    assert.equal(cleaned.includes("https://"), false);
    assert.equal(cleaned.includes("www.google.com"), false);
    assert.equal(cleaned.includes("console.log"), false);
    assert.equal(cleaned.includes("!!!"), false);
    assert.equal(cleaned.includes("???"), false);
    assert.equal(cleaned.includes("...."), false);
    assert.equal(cleaned.includes("---"), false);
    assert.match(cleaned, /Today's Update!/);
    assert.match(cleaned, /BBC News/);
  });

  it("splits responses into sequential sentences without breaking decimal values", () => {
    const raw =
      "**Breaking:** GDP grew by 3.5% this quarter. Are investors upbeat? Yes, markets rallied!\n\nSee details below.";
    const sentences = splitIntoSpeechSentences(raw);
    assert.deepEqual(sentences, [
      "Breaking: GDP grew by 3.5% this quarter.",
      "Are investors upbeat?",
      "Yes, markets rallied!",
      "See details below.",
    ]);
  });

  it("selects Kokoro neural on desktop >= 4GB RAM and system voice on mobile or < 4GB RAM", () => {
    const desktopProfile = detectAdaptiveVoiceProfile({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      deviceMemory: 8,
      innerWidth: 1440,
      coarsePointer: false,
    });
    assert.equal(desktopProfile.deviceTier, "desktop");
    assert.equal(resolveEffectiveVoiceEngine("auto", desktopProfile), "neural");
    assert.equal(resolveEffectiveVoiceEngine("system", desktopProfile), "system");

    const androidProfile = detectAdaptiveVoiceProfile({
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile",
      deviceMemory: 8,
      innerWidth: 390,
      coarsePointer: true,
    });
    assert.equal(androidProfile.deviceTier, "mobile");
    assert.equal(resolveEffectiveVoiceEngine("auto", androidProfile), "system");
    assert.equal(resolveEffectiveVoiceEngine("neural", androidProfile), "neural");

    const lowRamPc = detectAdaptiveVoiceProfile({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      deviceMemory: 2,
      innerWidth: 1280,
      coarsePointer: false,
    });
    assert.equal(lowRamPc.isMobileOrLowMemory, true);
    assert.equal(resolveEffectiveVoiceEngine("auto", lowRamPc), "system");
  });

  it("exposes all four natural Kokoro voices and maps genders cleanly", () => {
    const ids = KOKORO_VOICES.map((v) => v.id);
    assert.deepEqual(ids, ["af_heart", "am_adam", "bf_emma", "bm_george"]);
    assert.equal(kokoroVoiceForBotGender("male"), "am_adam");
    assert.equal(kokoroVoiceForBotGender("female"), "af_heart");
  });
});
