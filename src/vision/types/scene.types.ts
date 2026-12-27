/**
 * Coarse, privacy-preserving scene background signature.
 * Contains quantized downsampled luminance grid values only — never raw photos or frames.
 */
export interface BackgroundSignature {
  cols: number;
  rows: number;
  /** Normalized coarse luminance cells [0..1], length = cols * rows. */
  cells: number[];
  /** Compact hex hash derived from quantized luminance cells. */
  hash: string;
}

export interface SceneSnapshot {
  sceneId: string;
  userId: string;
  timestamp: string;
  presentRecognizedPersonIds: string[];
  presentRecognizedNames: string[];
  presentUnknownTrackIds: string[];
  backgroundSignature: BackgroundSignature | null;
  metadata: {
    totalFaces: number;
    ownerPresent: boolean;
    summary: string;
  };
}

export type SceneEventKind = "arrival" | "departure" | "background_change" | "session_baseline";

export interface SceneEvent {
  id: string;
  kind: SceneEventKind;
  timestamp: string;
  message: string;
  personId?: string;
}

export interface SceneDelta {
  arrivedNames: string[];
  departedNames: string[];
  unknownArrivedCount: number;
  unknownDepartedCount: number;
  backgroundChanged: boolean;
  backgroundDiffScore: number;
  summary: string;
  events: SceneEvent[];
}
