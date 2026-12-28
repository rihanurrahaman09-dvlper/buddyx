/**
 * Central configuration for the modular multi-face vision system.
 *
 * NOTE ON MATCHING THRESHOLDS:
 * Default cosine similarity thresholds are calibrated conservatively for
 * OpenCV Zoo SFace (`face_recognition_sface_2021dec.onnx`, Apache 2.0), whose
 * official reference same-person cosine threshold is 0.363 (L2 norm <= 1.128).
 * We intentionally place a gray zone between `uncertainThreshold` (0.363) and
 * `matchThreshold` (0.48) so borderline matches remain UNCERTAIN_MATCH rather
 * than risking false positives, and require `ownerStrictThreshold` (0.55) for
 * owner verification. Re-calibrate on your own validation dataset before any
 * high-assurance deployment.
 */

export const VISION_CONFIG = {
  /** Default owner profile name. Never implies pre-enrollment or verification. */
  defaultOwnerName: "Rihan",

  /** MediaPipe Tasks-Vision WASM runtime & official model asset URLs (Apache 2.0). */
  mediapipe: {
    wasmBaseUrl: "https://unpkg.com/@mediapipe/tasks-vision@1.5.0/wasm",
    wasmFallbackUrls: [
      "https://unpkg.com/@mediapipe/tasks-vision@1.5.0/wasm",
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm",
    ] as const,
    /** Full-range detector handles both close-up selfies AND 2–6 people across a room. */
    faceDetectorModelUrl:
      "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_full_range/float16/1/blaze_face_full_range.tflite",
    faceDetectorFallbackUrl:
      "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
    faceLandmarkerModelUrl:
      "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    minDetectionConfidence: 0.45,
    minSuppressionThreshold: 0.3,
    maxFaces: 8,
  },

  /** Separate face embedding model configuration (ONNX Runtime Web, MIT). */
  embeddingModel: {
    id: "opencv-sface-2021dec",
    /** Bumped whenever alignment/preprocessing changes so incompatible vectors are never compared. */
    version: "2.0.0-sface-5pt",
    preprocessing: "arcface-5pt-similarity-112-bgr-raw",
    license: "Apache-2.0",
    inputSize: 112,
    dimension: 128,
    channelOrder: "BGR" as const,
    /** Raw [0..255] byte-range floats expected by OpenCV SFace ONNX. */
    scaleFactor: 1.0,
    mean: [0, 0, 0] as const,
    modelUrl:
      "https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx",
    onnxWasmBaseUrl: "https://unpkg.com/onnxruntime-web@1.31.1/dist/",
    onnxWasmFallbackUrls: [
      "https://unpkg.com/onnxruntime-web@1.31.1/dist/",
      "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/",
    ] as const,
  },

  /** Conservative cosine-similarity matching thresholds for 5-point aligned SFace. */
  thresholds: {
    /** Below this score -> UNKNOWN_PERSON. Matches OpenCV SFace reference 0.363. */
    uncertainThreshold: 0.363,
    /** [uncertainThreshold, matchThreshold) -> UNCERTAIN_MATCH (gray zone). */
    matchThreshold: 0.48,
    /** Strict threshold required for owner verification of Rihan. */
    ownerStrictThreshold: 0.55,
    /** Minimum margin over second-best different person to avoid ambiguous matches. */
    ambiguityMargin: 0.08,
    /** Warn/reject during new-person enrollment if a sample looks too close to an already-enrolled person. */
    enrollmentCollisionThreshold: 0.52,
    /** Minimum intra-sample cosine similarity during multi-sample enrollment (prevents mixing two faces). */
    enrollmentConsistencyMin: 0.38,
  },

  /** Face quality gates calibrated for real-world indoor webcams & multi-face scenes. */
  quality: {
    minBoxWidthPx: 44,
    minBoxHeightPx: 44,
    minRelativeArea: 0.006,
    minDetectionConfidence: 0.45,
    /** Variance of Laplacian below this value indicates excessive blur. */
    minSharpnessScore: 16,
    minBrightness: 24,
    maxBrightness: 240,
    /** Maximum head roll/yaw/pitch degrees for recognition (relaxed during angled enrollment). */
    maxRollDeg: 35,
    maxYawDeg: 42,
    maxPitchDeg: 36,
  },

  /** 3-out-of-5 quality confirmation + per-track temporal identity consensus window. */
  confirmation: {
    windowSize: 5,
    requiredPasses: 3,
    /** Frames of consistent strict owner identity + liveness required before ownerVerified=true. */
    ownerStableFrames: 3,
    /** Sliding window size for per-track identity consensus (prevents single-frame flips). */
    identityConsensusWindow: 3,
    /** Minimum matching frames inside identityConsensusWindow pointing to the exact same personId. */
    identityConsensusRequired: 2,
  },

  /** Tightened multi-face short-lived tracking parameters to prevent identity carryover. */
  tracking: {
    iouThreshold: 0.3,
    maxCenterDistanceNorm: 0.16,
    /** Sudden normalized displacement inside a single frame forces identity reset. */
    maxIdentityJumpNorm: 0.14,
    /** Max area ratio change before resetting cached identity on a track. */
    maxScaleRatioJump: 1.85,
    maxMissedFrames: 4,
    trackExpiryMs: 1500,
    idPrefix: "FACE",
  },

  /** Lightweight liveness check signals (confidence signal, NOT bank-grade anti-spoofing). */
  liveness: {
    /** Eye Aspect Ratio dip threshold for blink detection. */
    earClosedThreshold: 0.2,
    earOpenThreshold: 0.24,
    /** Normalized nose/face micro-motion threshold across recent frames. */
    minMicroMovement: 0.0025,
    /** Maximum displacement before treated as sudden cut/swap. */
    maxNaturalJump: 0.2,
    /** Minimum samples required before liveness can pass. */
    minFrames: 3,
    /** Duration after last confirmed liveness check before requiring refresh. */
    freshnessWindowMs: 12_000,
  },

  /** Frame scheduling & resource throttling. */
  performance: {
    /** Detection frequency target (~12 FPS) so bounding boxes & landmarks glide smoothly. */
    detectionIntervalMs: 85,
    /** Re-compute embedding for already-matched stable track rapidly for snappy tracking. */
    embeddingRefreshMs: 550,
    /** Minimum interval between scene snapshot evaluations. */
    sceneSnapshotIntervalMs: 2500,
  },

  /** Per-person greeting cooldown. */
  greeting: {
    cooldownMs: 60_000,
  },

  /** Scene Memory rolling history & coarse background diff settings. */
  scene: {
    maxSnapshots: 20,
    gridCols: 8,
    gridRows: 6,
    /** Normalized L1 difference in [0..1] above which background is considered changed. */
    backgroundChangeThreshold: 0.14,
    /** Consecutive evaluations required before emitting arrival/departure/background delta. */
    debounceCount: 2,
  },

  /** Safe continuous adaptive learning (expands angle/lighting coverage without drift). */
  adaptiveLearning: {
    enabled: true,
    /** Minimum high-confidence match score required before learning a new movement/angle. */
    minOwnerSimilarity: 0.56,
    minNonOwnerSimilarity: 0.52,
    /** Minimum margin over second-best person so close relatives never cross-contaminate. */
    minMargin: 0.12,
    /** Minimum cosine similarity to person centroid (prevents gradual identity drift). */
    minCentroidSimilarity: 0.48,
    /** Maximum cosine similarity to closest existing sample (ignores duplicate static frames). */
    maxDuplicateSimilarity: 0.9,
    /** Minimum face crop sharpness score for learned templates. */
    minSharpness: 38,
    /** Max total embeddings kept per person profile (matches Electron IPC cap). */
    maxGallerySize: 12,
    /** Cooldown between learned samples for the same person. */
    perPersonCooldownMs: 10_000,
    /** Max learned samples added/refreshed per person per camera session. */
    maxPerSession: 6,
  },

  /** Current consent policy version recorded with every consented activation/enrollment. */
  consentVersion: "2026-12-vision-v1",
} as const;

export type VisionConfig = typeof VISION_CONFIG;

export interface ResolvedVisionRuntimeUrls {
  mediapipeWasmBaseUrl: string;
  faceDetectorModelUrl: string;
  faceLandmarkerModelUrl: string;
  onnxWasmBaseUrl: string;
  embeddingModelUrl: string;
  offlineSource: boolean;
}

/**
 * Resolves MediaPipe and ONNX Runtime Web asset URLs.
 * When Electron provides a verified packaged `assetBaseUrl` (e.g., `vision-asset://local/`),
 * loads 100% offline from local packaged resources with zero external network calls.
 */
export function resolveVisionRuntimeUrls(assetBaseUrl?: string | null): ResolvedVisionRuntimeUrls {
  if (assetBaseUrl && assetBaseUrl.trim()) {
    const base = assetBaseUrl.endsWith("/") ? assetBaseUrl : `${assetBaseUrl}/`;
    return {
      mediapipeWasmBaseUrl: `${base}wasm`,
      faceDetectorModelUrl: `${base}models/blaze_face_short_range.tflite`,
      faceLandmarkerModelUrl: `${base}models/face_landmarker.task`,
      onnxWasmBaseUrl: `${base}onnx/`,
      embeddingModelUrl: `${base}models/face_recognition_sface_2021dec.onnx`,
      offlineSource: true,
    };
  }
  return {
    mediapipeWasmBaseUrl: VISION_CONFIG.mediapipe.wasmBaseUrl,
    faceDetectorModelUrl: VISION_CONFIG.mediapipe.faceDetectorModelUrl,
    faceLandmarkerModelUrl: VISION_CONFIG.mediapipe.faceLandmarkerModelUrl,
    onnxWasmBaseUrl: VISION_CONFIG.embeddingModel.onnxWasmBaseUrl,
    embeddingModelUrl: VISION_CONFIG.embeddingModel.modelUrl,
    offlineSource: false,
  };
}
