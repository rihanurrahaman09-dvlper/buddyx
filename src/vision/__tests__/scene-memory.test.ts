import { describe, expect, it } from "vitest";
import { SceneMemoryService } from "../services/sceneMemoryService";
import type { BackgroundSignature } from "../types/scene.types";

function makeBg(val: number, hash: string): BackgroundSignature {
  return { cols: 4, rows: 3, cells: new Array(12).fill(val), hash };
}

describe("SceneMemoryService", () => {
  it("records baseline, debounces arrivals/departures/background changes, avoids jitter duplicates, and resets cleanly", () => {
    const svc = new SceneMemoryService();

    // Baseline snapshot commits immediately
    const baseline = svc.evaluate({
      userId: "user-1",
      presentRecognized: [{ personId: "p-rihan", name: "Rihan", isOwner: true }],
      presentUnknownTrackIds: [],
      backgroundSignature: makeBg(0.3, "bg-0001"),
      timestampIso: "2026-12-18T10:00:00.000Z",
    });
    expect(baseline).not.toBeNull();
    expect(baseline!.snapshot.sceneId).toBe("Scene 001");
    expect(baseline!.delta.events[0]!.kind).toBe("session_baseline");

    // Duplicate same state -> null (no duplicate spam)
    expect(
      svc.evaluate({
        userId: "user-1",
        presentRecognized: [{ personId: "p-rihan", name: "Rihan", isOwner: true }],
        presentUnknownTrackIds: [],
        backgroundSignature: makeBg(0.3, "bg-0001"),
      }),
    ).toBeNull();

    // Single-frame jitter arrival is debounced (debounceCount = 2)
    expect(
      svc.evaluate({
        userId: "user-1",
        presentRecognized: [
          { personId: "p-rihan", name: "Rihan", isOwner: true },
          { personId: "p-apu", name: "Apu", isOwner: false },
        ],
        presentUnknownTrackIds: ["FACE-02"],
        backgroundSignature: makeBg(0.3, "bg-0001"),
      }),
    ).toBeNull();

    // Second consecutive evaluation commits arrival
    const arrived = svc.evaluate({
      userId: "user-1",
      presentRecognized: [
        { personId: "p-rihan", name: "Rihan", isOwner: true },
        { personId: "p-apu", name: "Apu", isOwner: false },
      ],
      presentUnknownTrackIds: ["FACE-02"],
      backgroundSignature: makeBg(0.3, "bg-0001"),
      timestampIso: "2026-12-18T10:00:05.000Z",
    });
    expect(arrived).not.toBeNull();
    expect(arrived!.delta.arrivedNames).toEqual(["Apu"]);
    expect(arrived!.delta.unknownArrivedCount).toBe(1);

    // Unknown departure + background change (debounced)
    expect(
      svc.evaluate({
        userId: "user-1",
        presentRecognized: [{ personId: "p-rihan", name: "Rihan", isOwner: true }],
        presentUnknownTrackIds: [],
        backgroundSignature: makeBg(0.85, "bg-0002"),
      }),
    ).toBeNull();

    const departed = svc.evaluate({
      userId: "user-1",
      presentRecognized: [{ personId: "p-rihan", name: "Rihan", isOwner: true }],
      presentUnknownTrackIds: [],
      backgroundSignature: makeBg(0.85, "bg-0002"),
      timestampIso: "2026-12-18T10:00:10.000Z",
    });
    expect(departed).not.toBeNull();
    expect(departed!.delta.departedNames).toEqual(["Apu"]);
    expect(departed!.delta.unknownDepartedCount).toBe(1);
    expect(departed!.delta.backgroundChanged).toBe(true);
    expect(departed!.delta.events.some((e) => e.message === "Unknown person has left.")).toBe(true);

    // Purge resets all history
    svc.reset();
    expect(svc.getSnapshots()).toHaveLength(0);
    expect(svc.getEvents()).toHaveLength(0);
  });
});
