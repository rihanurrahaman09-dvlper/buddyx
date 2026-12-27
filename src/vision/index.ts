// Public barrel exports for the isolated src/vision module.

export {
  VISION_CONFIG,
  resolveVisionRuntimeUrls,
  type VisionConfig,
  type ResolvedVisionRuntimeUrls,
} from "./config/vision.config";

// Types
export type * from "./types/vision.types";
export type * from "./types/face.types";
export type * from "./types/person.types";
export type * from "./types/scene.types";

// Adapters
export type {
  EnrollPersonInput,
  FaceStorageAdapter,
  FaceStorageStatus,
  SaveEmbeddingInput,
  UpdatePersonInput,
} from "./adapters/FaceStorageAdapter";
export {
  WebFaceStorageAdapter,
  type WebFaceStorageOptions,
} from "./adapters/WebFaceStorageAdapter";
export {
  ElectronFaceStorageAdapter,
  getElectronVisionBridge,
  type ElectronFaceStorageAdapterOptions,
} from "./adapters/ElectronFaceStorageAdapter";
export { selectDefaultStorageAdapter } from "./adapters/selectStorageAdapter";

// Privacy
export {
  evaluatePrivacyPolicy,
  type PrivacyPolicyInput,
  type PrivacyPolicyResult,
} from "./privacy/privacyPolicy";
export { createBiometricConsent } from "./privacy/biometricConsent";
export { PrivacyGate, type PrivacyGateProps } from "./privacy/PrivacyGate";

// Context & Hooks
export {
  VisionContext,
  VisionProvider,
  useVisionContext,
  type AdaptiveLearnedEvent,
  type VisionContextValue,
  type VisionProviderProps,
} from "./context/VisionContext";
export { useVisionCamera } from "./hooks/useVisionCamera";
export { useFaceDetection } from "./hooks/useFaceDetection";
export { useFaceTracking } from "./hooks/useFaceTracking";
export { useFaceRecognition } from "./hooks/useFaceRecognition";
export { useOwnerVerification, evaluateOwnerVerification } from "./hooks/useOwnerVerification";
export { useSceneMemory } from "./hooks/useSceneMemory";
export { usePrivacyGate } from "./hooks/usePrivacyGate";

// Services
export {
  classifyCameraError,
  requestFrontCameraStream,
  stopCameraStream,
} from "./services/cameraService";
export { FaceDetectionService } from "./services/faceDetectionService";
export { FaceEmbeddingService } from "./services/faceEmbeddingService";
export {
  matchFaceEmbedding,
  deriveFaceLabel,
  scorePersonBalanced,
  isEmbeddingModelCompatible,
  countIncompatibleProfiles,
  checkEnrollmentSampleConsistency,
  checkEnrollmentCollision,
  evaluateValidationDataset,
  shouldLearnAdaptiveSample,
  type MatchThresholds,
  type ModelCompatibility,
  type PersonScoreBreakdown,
  type ValidationSampleInput,
  type ValidationMetricsReport,
  type AdaptiveLearningInput,
  type AdaptiveLearningDecision,
} from "./services/faceMatchingService";
export { FaceTrackingService } from "./services/faceTrackingService";
export { LivenessService } from "./services/livenessService";
export { SceneMemoryService, computeSceneDelta } from "./services/sceneMemoryService";
export { GreetingService } from "./services/greetingService";

// Utilities
export {
  l2Norm,
  l2Normalize,
  cosineSimilarity,
  computeCentroidEmbedding,
} from "./utils/cosineSimilarity";
export {
  measureGrayscaleSharpnessAndBrightness,
  evaluateFaceQuality,
  type EvaluateQualityInput,
} from "./utils/imageQuality";
export {
  clamp01,
  buildBoundingBox,
  computeIoU,
  computeCenterDistanceNorm,
  estimateHeadPoseFromKeypoints,
  computeEyeAspectRatio,
  SFACE_CANONICAL_5PT,
  extractCanonicalFivePoints,
  estimateSimilarityTransform,
  drawAlignedFaceCrop,
} from "./utils/faceGeometry";
export {
  computeBackgroundSignature,
  hashQuantizedCells,
  compareBackgroundSignatures,
} from "./utils/sceneSignature";

// Components
export { VisionDashboard } from "./components/VisionDashboard";
export { CameraView } from "./components/CameraView";
export { FaceOverlay } from "./components/FaceOverlay";
export { FaceBoundingBox } from "./components/FaceBoundingBox";
export { FaceLabel } from "./components/FaceLabel";
export { UnknownPersonPrompt } from "./components/UnknownPersonPrompt";
export { PersonEnrollment } from "./components/PersonEnrollment";
export { OwnerEnrollment } from "./components/OwnerEnrollment";
export { SceneMemoryPanel } from "./components/SceneMemoryPanel";
export { RecognitionStatus } from "./components/RecognitionStatus";
export { PrivacyStatus } from "./components/PrivacyStatus";
export { CameraUnavailable } from "./components/CameraUnavailable";
export { HomeFaceRecognitionCard } from "./components/HomeFaceRecognitionCard";
export { PersonalDataVerificationBanner } from "./components/PersonalDataVerificationBanner";
export {
  isLockVisionCommand,
  isSensitivePersonalDataQuery,
  isVerifyConsentReply,
} from "./services/sensitiveDataPolicy";
