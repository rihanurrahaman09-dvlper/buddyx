import { VISION_CONFIG } from "../config/vision.config";
import type {
  BackgroundSignature,
  SceneDelta,
  SceneEvent,
  SceneSnapshot,
} from "../types/scene.types";
import { compareBackgroundSignatures } from "../utils/sceneSignature";

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface SceneEvaluationInput {
  userId: string;
  presentRecognized: Array<{ personId: string; name: string; isOwner: boolean }>;
  presentUnknownTrackIds: string[];
  backgroundSignature: BackgroundSignature | null;
  timestampIso?: string;
}

/**
 * Pure diff function comparing a current scene against a previous snapshot.
 */
export function computeSceneDelta(
  previous: SceneSnapshot | null,
  current: SceneSnapshot,
  backgroundThreshold = VISION_CONFIG.scene.backgroundChangeThreshold,
): SceneDelta {
  const events: SceneEvent[] = [];

  if (!previous) {
    const names = [...current.presentRecognizedNames];
    if (current.presentUnknownTrackIds.length > 0) {
      names.push(`${current.presentUnknownTrackIds.length} unknown`);
    }
    const summary =
      names.length > 0
        ? `Baseline scene: ${names.join(", ")}.`
        : "Baseline scene: no faces detected.";
    events.push({
      id: makeId("sev"),
      kind: "session_baseline",
      timestamp: current.timestamp,
      message: summary,
    });
    return {
      arrivedNames: current.presentRecognizedNames,
      departedNames: [],
      unknownArrivedCount: current.presentUnknownTrackIds.length,
      unknownDepartedCount: 0,
      backgroundChanged: false,
      backgroundDiffScore: 0,
      summary,
      events,
    };
  }

  const prevIds = new Map<string, string>();
  previous.presentRecognizedPersonIds.forEach((id, idx) => {
    prevIds.set(id, previous.presentRecognizedNames[idx] ?? "Known person");
  });

  const currIds = new Map<string, string>();
  current.presentRecognizedPersonIds.forEach((id, idx) => {
    currIds.set(id, current.presentRecognizedNames[idx] ?? "Known person");
  });

  const arrivedNames: string[] = [];
  for (const [id, name] of currIds.entries()) {
    if (!prevIds.has(id)) {
      arrivedNames.push(name);
      events.push({
        id: makeId("sev"),
        kind: "arrival",
        timestamp: current.timestamp,
        message: `${name} arrived.`,
        personId: id,
      });
    }
  }

  const departedNames: string[] = [];
  for (const [id, name] of prevIds.entries()) {
    if (!currIds.has(id)) {
      departedNames.push(name);
      events.push({
        id: makeId("sev"),
        kind: "departure",
        timestamp: current.timestamp,
        message: `${name} has left.`,
        personId: id,
      });
    }
  }

  const prevUnknownCount = previous.presentUnknownTrackIds.length;
  const currUnknownCount = current.presentUnknownTrackIds.length;
  const unknownArrivedCount = Math.max(0, currUnknownCount - prevUnknownCount);
  const unknownDepartedCount = Math.max(0, prevUnknownCount - currUnknownCount);

  if (unknownArrivedCount > 0) {
    events.push({
      id: makeId("sev"),
      kind: "arrival",
      timestamp: current.timestamp,
      message:
        unknownArrivedCount === 1
          ? "Unknown person entered view."
          : `${unknownArrivedCount} unknown people entered view.`,
    });
  }
  if (unknownDepartedCount > 0) {
    events.push({
      id: makeId("sev"),
      kind: "departure",
      timestamp: current.timestamp,
      message:
        unknownDepartedCount === 1
          ? "Unknown person has left."
          : `${unknownDepartedCount} unknown people have left.`,
    });
  }

  const backgroundDiffScore = compareBackgroundSignatures(
    previous.backgroundSignature,
    current.backgroundSignature,
  );
  const backgroundChanged = backgroundDiffScore >= backgroundThreshold;
  if (backgroundChanged) {
    events.push({
      id: makeId("sev"),
      kind: "background_change",
      timestamp: current.timestamp,
      message: "Background or lighting changed.",
    });
  }

  const summary = events.length > 0 ? events.map((e) => e.message).join(" ") : "Scene unchanged.";

  return {
    arrivedNames,
    departedNames,
    unknownArrivedCount,
    unknownDepartedCount,
    backgroundChanged,
    backgroundDiffScore,
    summary,
    events,
  };
}

/**
 * Rolling scene snapshot manager with debouncing to avoid duplicate
 * arrival/departure events caused by single-frame tracking jitter.
 */
export class SceneMemoryService {
  private lastCommitted: SceneSnapshot | null = null;
  private pendingKey: string | null = null;
  private pendingCount = 0;
  private snapshotCounter = 0;
  private snapshots: SceneSnapshot[] = [];
  private events: SceneEvent[] = [];

  seedPreviousSnapshot(snapshot: SceneSnapshot | null): void {
    this.lastCommitted = snapshot;
    if (snapshot) {
      this.snapshots = [snapshot];
    }
  }

  getSnapshots(): SceneSnapshot[] {
    return [...this.snapshots];
  }

  getEvents(): SceneEvent[] {
    return [...this.events];
  }

  private buildStateKey(input: SceneEvaluationInput): string {
    const ids = input.presentRecognized
      .map((p) => p.personId)
      .sort()
      .join(",");
    return `${ids}|unk:${input.presentUnknownTrackIds.length}|bg:${input.backgroundSignature?.hash ?? "none"}`;
  }

  /**
   * Evaluates the current scene. Commits a new snapshot and returns a delta only
   * when a real change persists for `debounceCount` consecutive evaluations
   * (or immediately for the first baseline snapshot after camera activation).
   */
  evaluate(input: SceneEvaluationInput): { snapshot: SceneSnapshot; delta: SceneDelta } | null {
    const key = this.buildStateKey(input);
    const prevKey = this.lastCommitted
      ? `${[...this.lastCommitted.presentRecognizedPersonIds].sort().join(",")}|unk:${this.lastCommitted.presentUnknownTrackIds.length}|bg:${this.lastCommitted.backgroundSignature?.hash ?? "none"}`
      : null;

    if (this.lastCommitted && key === prevKey) {
      this.pendingKey = null;
      this.pendingCount = 0;
      return null;
    }

    const isFirstSnapshot = this.lastCommitted === null;
    if (!isFirstSnapshot) {
      if (this.pendingKey === key) {
        this.pendingCount += 1;
      } else {
        this.pendingKey = key;
        this.pendingCount = 1;
      }
      if (this.pendingCount < VISION_CONFIG.scene.debounceCount) {
        return null;
      }
    }

    this.pendingKey = null;
    this.pendingCount = 0;
    this.snapshotCounter += 1;

    const timestamp = input.timestampIso ?? new Date().toISOString();
    const deduped = new Map<string, { personId: string; name: string; isOwner: boolean }>();
    for (const p of input.presentRecognized) {
      deduped.set(p.personId, p);
    }
    const recognizedList = [...deduped.values()];

    const snapshot: SceneSnapshot = {
      sceneId: `Scene ${String(this.snapshotCounter).padStart(3, "0")}`,
      userId: input.userId,
      timestamp,
      presentRecognizedPersonIds: recognizedList.map((p) => p.personId),
      presentRecognizedNames: recognizedList.map((p) => p.name),
      presentUnknownTrackIds: [...input.presentUnknownTrackIds],
      backgroundSignature: input.backgroundSignature,
      metadata: {
        totalFaces: recognizedList.length + input.presentUnknownTrackIds.length,
        ownerPresent: recognizedList.some((p) => p.isOwner),
        summary: "",
      },
    };

    const delta = computeSceneDelta(this.lastCommitted, snapshot);
    snapshot.metadata.summary = delta.summary;

    this.lastCommitted = snapshot;
    this.snapshots.push(snapshot);
    const maxSnap = VISION_CONFIG.scene.maxSnapshots;
    if (this.snapshots.length > maxSnap) {
      this.snapshots = this.snapshots.slice(this.snapshots.length - maxSnap);
    }

    if (delta.events.length > 0) {
      this.events = [...delta.events, ...this.events].slice(0, 40);
    }

    return { snapshot, delta };
  }

  reset(): void {
    this.lastCommitted = null;
    this.pendingKey = null;
    this.pendingCount = 0;
    this.snapshotCounter = 0;
    this.snapshots = [];
    this.events = [];
  }
}
