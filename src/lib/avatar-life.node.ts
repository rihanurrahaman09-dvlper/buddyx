import test from "node:test";
import assert from "node:assert/strict";
import { getUnlockedAccessories, resolveAvatarMood, updateFocusStreakStats } from "./avatar-life";

test("resolveAvatarMood switches between studying, celebrating, sleepy, and happy", () => {
  assert.equal(
    resolveAvatarMood({ recentlyCompletedFocus: true, focusActive: true }),
    "celebrating",
  );
  assert.equal(resolveAvatarMood({ focusActive: true }), "studying");
  assert.equal(resolveAvatarMood({ voiceState: "speaking" }), "happy");
  assert.equal(
    resolveAvatarMood({ now: new Date("2026-12-06T23:30:00"), voiceState: "ready" }),
    "sleepy",
  );
  assert.equal(
    resolveAvatarMood({ now: new Date("2026-12-06T10:30:00"), voiceState: "ready" }),
    "default",
  );
});

test("getUnlockedAccessories unlocks progression items by sessions and streak", () => {
  const starter = getUnlockedAccessories(0, 0);
  assert.equal(starter.find((a) => a.id === "headphones")?.unlocked, true);
  assert.equal(starter.find((a) => a.id === "glasses")?.unlocked, false);

  const mid = getUnlockedAccessories(3, 1);
  assert.equal(mid.find((a) => a.id === "glasses")?.unlocked, true);
  assert.equal(mid.find((a) => a.id === "halo")?.unlocked, true);
  assert.equal(mid.find((a) => a.id === "crown")?.unlocked, false);

  const streakMaster = getUnlockedAccessories(2, 3);
  assert.equal(streakMaster.find((a) => a.id === "crown")?.unlocked, true);
});

test("updateFocusStreakStats increments consecutive day streak properly", () => {
  const day1 = updateFocusStreakStats(
    { totalSessions: 0, currentStreak: 0, lastFocusDate: "" },
    "2026-12-05",
  );
  assert.deepEqual(day1, { totalSessions: 1, currentStreak: 1, lastFocusDate: "2026-12-05" });

  const day2 = updateFocusStreakStats(day1, "2026-12-06");
  assert.deepEqual(day2, { totalSessions: 2, currentStreak: 2, lastFocusDate: "2026-12-06" });
});
