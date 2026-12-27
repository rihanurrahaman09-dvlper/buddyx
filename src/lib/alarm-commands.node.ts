import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFollowUpDueMs,
  computeSnoozeDueIso,
  parseAlarmVoiceCommand,
} from "./alarm-commands";

test("parseAlarmVoiceCommand recognizes snooze durations including 'w8 for an hour'", () => {
  assert.deepEqual(parseAlarmVoiceCommand("w8 for an hour"), { intent: "snooze", minutes: 60 });
  assert.deepEqual(parseAlarmVoiceCommand("wait 20 minutes please"), {
    intent: "snooze",
    minutes: 20,
  });
  assert.deepEqual(parseAlarmVoiceCommand("snooze for 2 hours"), {
    intent: "snooze",
    minutes: 120,
  });
  assert.deepEqual(parseAlarmVoiceCommand("wait half hour"), { intent: "snooze", minutes: 30 });
  assert.deepEqual(parseAlarmVoiceCommand("snooze"), { intent: "snooze", minutes: 60 });
});

test("parseAlarmVoiceCommand recognizes starting and done responses", () => {
  assert.deepEqual(parseAlarmVoiceCommand("I am starting"), { intent: "starting" });
  assert.deepEqual(parseAlarmVoiceCommand("okay I'm starting now"), { intent: "starting" });
  assert.deepEqual(parseAlarmVoiceCommand("I have done it"), { intent: "done" });
  assert.deepEqual(parseAlarmVoiceCommand("finished it!"), { intent: "done" });
  assert.deepEqual(parseAlarmVoiceCommand("stop alarm"), { intent: "dismiss" });
  assert.equal(parseAlarmVoiceCommand("hello buddy how is weather"), null);
});

test("computeSnoozeDueIso and computeFollowUpDueMs advance clock accurately", () => {
  const base = new Date("2026-12-06T10:00:00.000Z");
  assert.equal(computeSnoozeDueIso(60, base), "2026-12-06T11:00:00.000Z");
  assert.equal(computeSnoozeDueIso(15, base), "2026-12-06T10:15:00.000Z");
  assert.equal(computeFollowUpDueMs(60, base.getTime()), base.getTime() + 3_600_000);
});
