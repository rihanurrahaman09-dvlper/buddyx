export interface NormalizedPoint {
  x: number;
  y: number;
  z?: number;
}

export interface FaceBoundingBox {
  /** Pixel coordinates relative to source video frame. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Normalized coordinates [0..1] relative to source video frame. */
  normX: number;
  normY: number;
  normWidth: number;
  normHeight: number;
}

export interface HeadPoseEstimate {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

export interface FaceQualityMetrics {
  widthPx: number;
  heightPx: number;
  relativeArea: number;
  detectionConfidence: number;
  sharpnessScore: number;
  brightnessScore: number;
  pose: HeadPoseEstimate | null;
  passed: boolean;
  reasons: string[];
}

export type RecognitionState =
  | "HIGH_CONFIDENCE_MATCH"
  | "UNCERTAIN_MATCH"
  | "UNKNOWN_PERSON"
  | "LOW_QUALITY_FACE"
  | "MODEL_UNAVAILABLE";

export type TrackDisplayStatus =
  | "Detecting..."
  | "Face detected"
  | "Low image quality"
  | "Recognition pending"
  | "Uncertain"
  | "Model unavailable"
  | "Recognized"
  | "Unknown";

export interface RawDetectedFace {
  bbox: FaceBoundingBox;
  confidence: number;
  /** Optional 6-point BlazeFace keypoints in normalized [0..1] coords. */
  keypoints: NormalizedPoint[];
  /** Optional 468/478 MediaPipe FaceLandmarker points in normalized [0..1] coords. */
  landmarks?: NormalizedPoint[];
}

export interface LivenessSignal {
  passed: boolean;
  confidence: number;
  blinkDetected: boolean;
  microMovementDetected: boolean;
  landmarkStable: boolean;
  framesEvaluated: number;
  reason: string;
}

export interface FaceMatchResult {
  state: RecognitionState;
  personId: string | null;
  personName: string | null;
  relationship: string | null;
  isOwner: boolean;
  similarity: number | null;
  secondBestSimilarity: number | null;
  reason: string;
}

export interface TrackedFace {
  /** Short-lived session tracking ID (e.g., FACE-01). Never a permanent identity. */
  trackId: string;
  bbox: FaceBoundingBox;
  keypoints: NormalizedPoint[];
  landmarks?: NormalizedPoint[];
  quality: FaceQualityMetrics;
  /** Sliding window of last N quality check outcomes (true = passed). */
  qualityHistory: boolean[];
  /** Sliding window of recent per-frame match results for temporal identity consensus. */
  matchHistory: FaceMatchResult[];
  /** True when at least 3 of the last 5 frames passed quality checks. */
  confirmed: boolean;
  displayStatus: TrackDisplayStatus;
  /** Display label shown over video bounding box. */
  label: string;
  match: FaceMatchResult;
  liveness: LivenessSignal;
  /** Last successful L2-normalized embedding timestamp (in-memory only, cleared on stop/purge). */
  lastEmbeddingAt: number | null;
  firstSeenAt: number;
  lastSeenAt: number;
  missedFrames: number;
}
