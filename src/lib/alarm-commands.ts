export type AlarmVoiceIntent =
  | { intent: "snooze"; minutes: number }
  | { intent: "starting" }
  | { intent: "done" }
  | { intent: "dismiss" };

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  half: 0.5,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  "forty five": 45,
  "forty-five": 45,
  fifty: 50,
  sixty: 60,
};

function parseQty(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  return NUMBER_WORDS[trimmed] ?? null;
}

export function parseAlarmVoiceCommand(transcript: string): AlarmVoiceIntent | null {
  const clean = transcript
    .trim()
    .toLowerCase()
    .replace(/[,!?]+/g, " ")
    .replace(/\.(?!\d)/g, " ");
  if (!clean) return null;

  if (
    /\b(i have done it|i've done it|i did it|have done it|all done|finished it|i am done|i'm done|completed|already done|took it|i took it|taken it|taken|already took|^done$|^finished$|^ok done$|^yes done$)\b/i.test(
      clean,
    )
  ) {
    return { intent: "done" };
  }

  if (
    /\b(i am starting|i'm starting|starting now|started now|just started|getting started|let's start|im starting|start now)\b/i.test(
      clean,
    )
  ) {
    return { intent: "starting" };
  }

  const decimalHourMatch = clean.match(/(?:^|\s)(\.\d+|0\.\d+)\s*(hours?|hrs?|hr|h)\b/i);
  if (decimalHourMatch && decimalHourMatch[1]) {
    const qty = Number(decimalHourMatch[1]);
    if (Number.isFinite(qty) && qty > 0) {
      const minutes = Math.max(1, Math.min(24 * 60, Math.round(qty * 60)));
      return { intent: "snooze", minutes };
    }
  }

  const durationMatch = clean.match(
    /(?:wait|w8|snooze|remind me in|after|later|in|for)?\s*(\d+(?:\.\d+)?|half(?:\s+an?)?|an?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|forty(?:-|\s)?five|fifty|sixty)\s*(hours?|hrs?|hr|h|minutes?|mins?|min|m)\b/i,
  );
  if (durationMatch && durationMatch[1] && durationMatch[2]) {
    const rawQty = durationMatch[1].replace(/\s+an?$/i, "").trim();
    const qty = parseQty(rawQty);
    if (qty !== null) {
      const isHours = /^(hours?|hrs?|hr|h)$/i.test(durationMatch[2]);
      const minutes = Math.max(1, Math.min(24 * 60, Math.round(qty * (isHours ? 60 : 1))));
      return { intent: "snooze", minutes };
    }
  }

  if (/\b(snooze|wait|w8|later|not yet|hold on|sleep|remind later)\b/i.test(clean)) {
    return { intent: "snooze", minutes: 60 };
  }

  if (/\b(stop alarm|dismiss|cancel alarm|close alarm|turn off)\b/i.test(clean)) {
    return { intent: "dismiss" };
  }

  return null;
}

export function computeSnoozeDueIso(minutes: number, now = new Date()): string {
  const safeMinutes = Math.max(1, Math.min(24 * 60, Math.round(minutes)));
  return new Date(now.getTime() + safeMinutes * 60_000).toISOString();
}

export function computeFollowUpDueMs(minutes = 60, nowMs = Date.now()): number {
  return nowMs + Math.max(1, minutes) * 60_000;
}
