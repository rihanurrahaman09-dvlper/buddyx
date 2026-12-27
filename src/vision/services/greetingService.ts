import { VISION_CONFIG } from "../config/vision.config";
import type { GreetingEvent } from "../types/person.types";

/**
 * Per-person greeting cooldown manager (60 seconds default).
 *
 * UI notifications only — never invokes browser `speechSynthesis` automatically.
 */
export class GreetingService {
  private lastGreetedAt = new Map<string, number>();
  private activePresentIds = new Set<string>();
  private readonly cooldownMs: number;

  constructor(cooldownMs: number = VISION_CONFIG.greeting.cooldownMs) {
    this.cooldownMs = cooldownMs;
  }

  evaluatePresence(
    recognizedPeople: ReadonlyArray<{ personId: string; name: string; isOwner: boolean }>,
    nowMs = Date.now(),
  ): GreetingEvent[] {
    const newGreetings: GreetingEvent[] = [];
    const currentIds = new Set(recognizedPeople.map((p) => p.personId));

    for (const person of recognizedPeople) {
      const alreadyPresent = this.activePresentIds.has(person.personId);
      const last = this.lastGreetedAt.get(person.personId);
      const cooldownElapsed = last === undefined || nowMs - last >= this.cooldownMs;

      // Greet newly arrived confirmed people only when cooldown has elapsed.
      if (!alreadyPresent && cooldownElapsed) {
        this.lastGreetedAt.set(person.personId, nowMs);
        newGreetings.push({
          id: `greet-${person.personId}-${nowMs}`,
          personId: person.personId,
          name: person.name,
          message: person.isOwner
            ? `Welcome back, ${person.name}!`
            : `Welcome back, ${person.name}!`,
          timestamp: nowMs,
        });
      }
    }

    this.activePresentIds = currentIds;
    return newGreetings;
  }

  reset(): void {
    this.lastGreetedAt.clear();
    this.activePresentIds.clear();
  }
}
