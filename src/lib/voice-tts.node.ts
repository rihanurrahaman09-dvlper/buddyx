import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTtsStyleInstruction,
  getSpeechConfigForGender,
  liveVoiceNameForGender,
  pickBrowserSpeechVoice,
  resolveLiveAudioFilterConfig,
  type MinimalSpeechVoice,
} from "./voice-tts";

const SAMPLE_VOICES: MinimalSpeechVoice[] = [
  { name: "Microsoft Zira - English (United States)", lang: "en-US", default: true },
  { name: "Microsoft David - English (United States)", lang: "en-US" },
  { name: "Google UK English Female", lang: "en-GB" },
  { name: "Google UK English Male", lang: "en-GB" },
];

describe("voice gender selection", () => {
  it("maps male, female, and neutral personas to distinct Gemini Live voices and pitches", () => {
    const male = getSpeechConfigForGender("male");
    const female = getSpeechConfigForGender("female");
    const neutral = getSpeechConfigForGender("neutral");

    assert.equal(liveVoiceNameForGender("male"), "Puck");
    assert.equal(liveVoiceNameForGender("female"), "Aoede");
    assert.equal(liveVoiceNameForGender("neutral"), "Zephyr");
    assert.ok(male.pitch < neutral.pitch);
    assert.ok(female.pitch > neutral.pitch);
  });

  it("picks a genuine male voice when botGender is male even if a female voice is default", () => {
    const picked = pickBrowserSpeechVoice(SAMPLE_VOICES, "male", "en");
    assert.ok(picked);
    assert.match(picked.name, /David|Male/i);
  });

  it("picks a genuine female voice when botGender is female", () => {
    const picked = pickBrowserSpeechVoice(SAMPLE_VOICES, "female", "en");
    assert.ok(picked);
    assert.match(picked.name, /Zira|Female/i);
  });

  it("applies custom speed, pitchOffset, and warmth tuning", () => {
    const tuned = getSpeechConfigForGender("neutral", {
      speed: 1.25,
      pitchOffset: 0.15,
      warmth: 80,
    });
    assert.ok(tuned.rate > 1.2);
    assert.ok(tuned.pitch > 1.05);
  });

  it("builds emotional human TTS style instructions and WebAudio filter config", () => {
    const style = buildTtsStyleInstruction("female", { speed: 1.2, warmth: 85 });
    assert.match(style, /cheerful expressive young woman companion/);
    assert.match(style, /very warm/);
    assert.match(style, /upbeat conversational pace/);
    assert.match(style, /never robotic/);

    const warmFilter = resolveLiveAudioFilterConfig({ speed: 1.15, pitchOffset: 0.1, warmth: 85 });
    const crispFilter = resolveLiveAudioFilterConfig({ speed: 0.9, pitchOffset: 0, warmth: 15 });
    assert.ok(warmFilter.playbackRate > 1.15);
    assert.ok(warmFilter.lowShelfDb > 0);
    assert.ok(warmFilter.lowpassHz < crispFilter.lowpassHz);
  });
});
