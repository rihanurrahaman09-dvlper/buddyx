export const ALARM_REPLY_WAIT_MS = 30_000;
export const ALARM_MAX_PERSIST_MS = 150_000;
export const ALARM_REPEAT_INTERVAL_MS = 32_000;

const HALF_HOUR_URGENT_RE =
  /\b(medicine|meds|pill|tablet|capsule|dose|insulin|inhaler|drop|eye drop|doctor|clinic|hospital|emergency|urgent|water|hydrate|exam|test|class|prayer|namaz)\b/i;

export function resolveDefaultAutoSnoozeMinutes(title: string, preferredMinutes?: number): number {
  if (
    typeof preferredMinutes === "number" &&
    (preferredMinutes === 30 || preferredMinutes === 60)
  ) {
    return preferredMinutes;
  }
  if (HALF_HOUR_URGENT_RE.test(title)) {
    return 30;
  }
  return 60;
}

export function shouldAutoSnoozeAndSleep(
  startedAtMs: number,
  nowMs = Date.now(),
  maxPersistMs = ALARM_MAX_PERSIST_MS,
): boolean {
  if (!Number.isFinite(startedAtMs) || startedAtMs <= 0) return false;
  return nowMs - startedAtMs >= maxPersistMs;
}

export function computeCycleRemainingSeconds(
  cycleStartedAtMs: number,
  nowMs = Date.now(),
  waitMs = ALARM_REPLY_WAIT_MS,
): number {
  const elapsed = Math.max(0, nowMs - cycleStartedAtMs);
  const remaining = Math.max(0, waitMs - elapsed);
  return Math.ceil(remaining / 1000);
}
