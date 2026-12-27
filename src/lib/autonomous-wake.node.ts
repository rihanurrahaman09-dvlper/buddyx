import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAlarmVoiceCommand } from "./alarm-commands";
import {
  ALARM_MAX_PERSIST_MS,
  ALARM_REPLY_WAIT_MS,
  computeCycleRemainingSeconds,
  resolveDefaultAutoSnoozeMinutes,
  shouldAutoSnoozeAndSleep,
} from "./autonomous-wake";

describe("autonomous wake loop and alarm voice commands", () => {
  it("defaults medicine and health alarms to 0.5 hr (30m) auto-snooze and standard alarms to 1 hr (60m)", () => {
    assert.equal(resolveDefaultAutoSnoozeMinutes("Take blood pressure medicine"), 30);
    assert.equal(resolveDefaultAutoSnoozeMinutes("Night insulin dose"), 30);
    assert.equal(resolveDefaultAutoSnoozeMinutes("Physics homework check"), 60);
    assert.equal(resolveDefaultAutoSnoozeMinutes("Physics homework check", 30), 30);
    assert.equal(resolveDefaultAutoSnoozeMinutes("Take medicine", 60), 60);
  });

  it("enforces 30s reply window per cycle and 2.5 minute total persistence before auto-sleep", () => {
    const start = 1_000_000;
    assert.equal(ALARM_REPLY_WAIT_MS, 30_000);
    assert.equal(ALARM_MAX_PERSIST_MS, 150_000);
    assert.equal(shouldAutoSnoozeAndSleep(start, start + 149_999), false);
    assert.equal(shouldAutoSnoozeAndSleep(start, start + 150_000), true);
    assert.equal(computeCycleRemainingSeconds(start, start + 5_200), 25);
    assert.equal(computeCycleRemainingSeconds(start, start + 35_000), 0);
  });

  it("parses .5 hour, 0.5 hour, half hour, medicine taken, and sleep intents", () => {
    assert.deepEqual(parseAlarmVoiceCommand("remind me after .5 hour"), {
      intent: "snooze",
      minutes: 30,
    });
    assert.deepEqual(parseAlarmVoiceCommand("wait 0.5 hours"), {
      intent: "snooze",
      minutes: 30,
    });
    assert.deepEqual(parseAlarmVoiceCommand("remind me in half an hour"), {
      intent: "snooze",
      minutes: 30,
    });
    assert.deepEqual(parseAlarmVoiceCommand("yes I took it"), { intent: "done" });
    assert.deepEqual(parseAlarmVoiceCommand("ok done"), { intent: "done" });
    assert.deepEqual(parseAlarmVoiceCommand("go back to sleep"), {
      intent: "snooze",
      minutes: 60,
    });
  });
});
