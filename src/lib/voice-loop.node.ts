import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeSilenceAutoSendDelayMs,
  createBargeInMonitor,
  endsWithTrailingFiller,
} from "./voice-loop";

describe("Smarter silence detection & 180ms debounced barge-in", () => {
  it("detects trailing connector and filler words before delaying auto-send", () => {
    assert.equal(endsWithTrailingFiller("Tell me the Google news today and"), true);
    assert.equal(endsWithTrailingFiller("Play relaxing music, or..."), true);
    assert.equal(endsWithTrailingFiller("Check weather in Dhaka um"), true);
    assert.equal(endsWithTrailingFiller("Show me top tech news, so"), true);
    assert.equal(endsWithTrailingFiller("Tell me the news today."), false);
    assert.equal(endsWithTrailingFiller("Explain photosynthesis simply"), false);

    const normalDelay = computeSilenceAutoSendDelayMs("Tell me the news today");
    const extendedDelay = computeSilenceAutoSendDelayMs("Tell me the news and");
    assert.ok(extendedDelay > normalDelay);
    assert.equal(extendedDelay - normalDelay, 1550);
  });

  it("ignores brief keystrokes (<180ms) while AI speaks and triggers only after continuous 180ms speech", () => {
    const monitor = createBargeInMonitor({ threshold: 0.18, holdMs: 180 });

    // Brief keystroke spike (50ms) then silence -> NO interruption
    assert.equal(monitor.evaluate(0.35, 1000, true), false);
    assert.equal(monitor.evaluate(0.32, 1050, true), false);
    assert.equal(monitor.evaluate(0.05, 1080, true), false);
    assert.equal(monitor.isTriggered(), false);

    // Continuous speech staying above threshold >= 180ms -> triggers interruption
    assert.equal(monitor.evaluate(0.28, 2000, true), false);
    assert.equal(monitor.evaluate(0.31, 2120, true), false);
    assert.equal(monitor.evaluate(0.29, 2180, true), true);
    assert.equal(monitor.isTriggered(), true);

    // Resets cleanly when AI stops speaking
    assert.equal(monitor.evaluate(0.35, 2250, false), false);
    assert.equal(monitor.isTriggered(), false);
  });
});
