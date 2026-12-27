import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildAlarmConfirmText,
  buildAlarmSpeechText,
  buildLanguageDirective,
  detectSpokenLanguageFromText,
  resolveSpeechRecognitionLang,
  resolveTurnLanguage,
} from "./language";

describe("Default talking language & dynamic turn matching", () => {
  it("resolves speech recognition locales properly", () => {
    assert.equal(resolveSpeechRecognitionLang("Bangla"), "bn-BD");
    assert.equal(resolveSpeechRecognitionLang("Hindi"), "hi-IN");
    assert.equal(resolveSpeechRecognitionLang("Arabic"), "ar-SA");
    assert.equal(resolveSpeechRecognitionLang("Spanish"), "es-ES");
    assert.equal(resolveSpeechRecognitionLang("English"), "en-US");
  });

  it("uses default language by default and switches dynamically when user uses another language", () => {
    assert.equal(resolveTurnLanguage("Bangla", ""), "Bangla");
    assert.equal(resolveTurnLanguage("Bangla", "ami ekhon porbo"), "Banglish");
    assert.equal(resolveTurnLanguage("English", "আমি এখন পড়াশোনা করবো"), "Bangla");
    assert.equal(resolveTurnLanguage("Auto", "Hola necesito ayuda"), "Spanish");
    assert.equal(detectSpokenLanguageFromText("आप कैसे हैं"), "Hindi");
    const directive = buildLanguageDirective("Bangla", "Set an alarm for 8pm");
    assert.match(directive, /default talking language is Bangla/i);
    assert.match(directive, /right now: English/i);
  });

  it("produces natural localized alarm speech instead of robotic prompts", () => {
    const bn = buildAlarmSpeechText("ওষুধ খাওয়া", "alarm", "Bangla");
    assert.match(bn, /ওষুধ খাওয়া/);
    assert.match(bn, /৩০ সেকেন্ড/);
    const enConfirm = buildAlarmConfirmText("done", "Take Medicine", "", "English");
    assert.match(enConfirm, /Alarm removed/);
  });
});
