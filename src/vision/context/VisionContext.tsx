import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { onAuthStateChanged } from "firebase/auth";
import { getFirebaseAuth } from "@/lib/firebase";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import { waitForFirebaseAuth } from "@/lib/firebase-auth";
import type { FaceStorageAdapter, FaceStorageStatus } from "../adapters/FaceStorageAdapter";
import { ElectronFaceStorageAdapter } from "../adapters/ElectronFaceStorageAdapter";
import { selectDefaultStorageAdapter } from "../adapters/selectStorageAdapter";
import { VISION_CONFIG } from "../config/vision.config";
import { useFaceDetection } from "../hooks/useFaceDetection";
import { useFaceRecognition } from "../hooks/useFaceRecognition";
import { useFaceTracking } from "../hooks/useFaceTracking";
import { useOwnerVerification } from "../hooks/useOwnerVerification";
import { useSceneMemory } from "../hooks/useSceneMemory";
import { useVisionCamera } from "../hooks/useVisionCamera";
import { createBiometricConsent } from "../privacy/biometricConsent";
import { evaluatePrivacyPolicy, type PrivacyPolicyResult } from "../privacy/privacyPolicy";
import {
  checkEnrollmentCollision,
  checkEnrollmentSampleConsistency,
  countIncompatibleProfiles,
  shouldLearnAdaptiveSample,
} from "../services/faceMatchingService";
import { LivenessService } from "../services/livenessService";
import type { TrackedFace } from "../types/face.types";
import type {
  EnrollmentAngle,
  GenderHint,
  GreetingEvent,
  OwnerVerificationState,
  PersonProfile,
  PublicPersonSummary,
} from "../types/person.types";
import type { SceneEvent, SceneSnapshot } from "../types/scene.types";
import type { VisionCameraState, VisionModelHealth } from "../types/vision.types";

function toPublicSummary(person: PersonProfile): PublicPersonSummary {
  return {
    personId: person.personId,
    name: person.name,
    relationship: person.relationship,
    isOwner: person.isOwner,
    genderHint: person.genderHint,
    embeddingCount: person.embeddingCount,
    modelId: person.modelId,
    modelVersion: person.modelVersion,
    enrolledAt: person.enrolledAt,
    consentAt: person.consentAt,
  };
}

export interface AdaptiveLearnedEvent {
  personId: string;
  name: string;
  totalSamples: number;
  refreshed: boolean;
  timestamp: number;
}

export interface VisionContextValue {
  authenticatedSessionValid: boolean;
  userId: string | null;
  cameraState: VisionCameraState;
  cameraStream: MediaStream | null;
  modelHealth: VisionModelHealth;
  storageStatus: FaceStorageStatus;
  storageError: string | null;
  storageHydrated: boolean;
  lastLearnedEvent: AdaptiveLearnedEvent | null;
  sessionLearnedTotal: number;
  tracks: TrackedFace[];
  people: PublicPersonSummary[];
  incompatibleProfileCount: number;
  ownerProfile: PublicPersonSummary | null;
  ownerVerification: OwnerVerificationState;
  ownerSessionUnlocked: boolean;
  ownerEditAuthorized: boolean;
  lockOwnerSettings: () => void;
  /** One-time per-login unlock for sensitive personal data queries (e.g. CA results, private info). */
  personalDataUnlocked: boolean;
  personalDataPromptOpen: boolean;
  pendingSensitiveQuery: string | null;
  requestPersonalDataVerification: (query: string) => void;
  cancelPersonalDataVerification: () => void;
  confirmPersonalDataVerification: () => Promise<boolean>;
  clearPendingSensitiveQuery: () => string | null;
  privacy: PrivacyPolicyResult;
  greetings: GreetingEvent[];
  sceneSnapshots: SceneSnapshot[];
  sceneEvents: SceneEvent[];
  sceneSummary: string;
  dismissedUnknownTrackIds: string[];
  purging: boolean;
  debugScores: boolean;
  setDebugScores: (enabled: boolean) => void;
  externalCameraActive: boolean;
  attachVideoElement: (el: HTMLVideoElement | null) => void;
  attachExternalCamera: (el: HTMLVideoElement | null, stream: MediaStream | null) => Promise<void>;
  recheckTracks: () => void;
  startCameraWithConsent: () => Promise<boolean>;
  stopCameraOnly: () => void;
  stopCameraAndPurge: () => Promise<void>;
  retryVision: () => Promise<boolean>;
  capturePersonSample: (opts?: {
    trackId?: string;
    angle?: EnrollmentAngle;
  }) => Promise<{ ok: boolean; vector?: Float32Array; qualityScore?: number; error?: string }>;
  savePersonEnrollment: (input: {
    personId?: string;
    name: string;
    relationship: string;
    consentConfirmed: boolean;
    genderHint?: GenderHint;
    samples: Array<{
      vector: Float32Array;
      angle: EnrollmentAngle | "single";
      qualityScore: number;
    }>;
  }) => Promise<{ ok: boolean; error?: string }>;
  enrollUnknownPerson: (input: {
    trackId: string;
    name: string;
    relationship: string;
    consentConfirmed: boolean;
    genderHint?: GenderHint;
  }) => Promise<{ ok: boolean; error?: string }>;
  dismissUnknownTrack: (trackId: string) => void;
  captureOwnerSample: (
    angle: EnrollmentAngle,
  ) => Promise<{ ok: boolean; vector?: Float32Array; qualityScore?: number; error?: string }>;
  saveOwnerEnrollment: (input: {
    name?: string;
    genderHint?: GenderHint;
    consentConfirmed: boolean;
    samples: Array<{ vector: Float32Array; angle: EnrollmentAngle; qualityScore: number }>;
  }) => Promise<{ ok: boolean; error?: string }>;
  updatePersonDetails: (input: {
    personId: string;
    name?: string;
    relationship?: string;
    genderHint?: GenderHint;
  }) => Promise<boolean>;
  deleteEnrolledPerson: (personId: string) => Promise<boolean>;
  purgeSceneOnly: () => Promise<void>;
  dismissGreeting: (id: string) => void;
}

export const VisionContext = createContext<VisionContextValue | null>(null);

export interface VisionProviderProps {
  children: ReactNode;
  storageAdapter?: FaceStorageAdapter;
}

/**
 * Isolated Vision provider connected strictly READ-ONLY to the existing authenticated
 * Supabase session. Never modifies auth, login, OAuth, or Electron startup.
 */
const CAMERA_PREF_PREFIX = "buddyx:vision:camera-on:";

function readCameraAutoResumePref(userId: string): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem(`${CAMERA_PREF_PREFIX}${userId}`) === "1"
    );
  } catch {
    return false;
  }
}

function setCameraAutoResumePref(userId: string | null, enabled: boolean): void {
  if (!userId || typeof window === "undefined") return;
  try {
    if (enabled) {
      window.localStorage.setItem(`${CAMERA_PREF_PREFIX}${userId}`, "1");
    } else {
      window.localStorage.removeItem(`${CAMERA_PREF_PREFIX}${userId}`);
    }
  } catch {
    // ignore storage errors
  }
}

async function isCameraPermissionAlreadyGranted(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) return false;
  try {
    const status = await navigator.permissions.query({ name: "camera" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

export function VisionProvider({ children, storageAdapter }: VisionProviderProps) {
  const storage = useMemo(() => storageAdapter ?? selectDefaultStorageAdapter(), [storageAdapter]);
  const [storageStatus, setStorageStatus] = useState<FaceStorageStatus>(() =>
    storage.getStorageStatus(),
  );
  const [storageError, setStorageError] = useState<string | null>(null);
  const [lastLearnedEvent, setLastLearnedEvent] = useState<AdaptiveLearnedEvent | null>(null);
  const [sessionLearnedTotal, setSessionLearnedTotal] = useState(0);

  const [userId, setUserId] = useState<string | null>(null);
  const [authValid, setAuthValid] = useState(false);
  const [storageHydrated, setStorageHydrated] = useState(false);
  const [ownerSessionUnlocked, setOwnerSessionUnlocked] = useState(false);
  const [personalDataUnlocked, setPersonalDataUnlocked] = useState(false);
  const [personalDataPromptOpen, setPersonalDataPromptOpen] = useState(false);
  const [pendingSensitiveQuery, setPendingSensitiveQuery] = useState<string | null>(null);
  const [purging, setPurging] = useState(false);
  const [debugScores, setDebugScores] = useState(false);

  const [modelHealth, setModelHealth] = useState<VisionModelHealth>({
    detector: "idle",
    landmarker: "idle",
    embedder: "idle",
  });
  const [tracks, setTracks] = useState<TrackedFace[]>([]);
  const [peopleRecords, setPeopleRecords] = useState<PersonProfile[]>([]);
  const [greetings, setGreetings] = useState<GreetingEvent[]>([]);
  const [dismissedUnknownTrackIds, setDismissedUnknownTrackIds] = useState<string[]>([]);
  const [externalCameraActive, setExternalCameraActive] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const externalCameraActiveRef = useRef(false);
  const externalStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameProcessedRef = useRef(0);
  const epochRef = useRef(0);
  const peopleRef = useRef<PersonProfile[]>([]);
  const livenessRef = useRef<LivenessService | null>(null);
  if (!livenessRef.current) {
    livenessRef.current = new LivenessService();
  }
  const authValidRef = useRef(false);
  const userIdRef = useRef<string | null>(null);
  const purgingRef = useRef(false);
  const autoResumedRef = useRef(false);
  const ownerUnlockedRef = useRef(false);
  const personalDataUnlockedRef = useRef(false);
  const pendingSensitiveQueryRef = useRef<string | null>(null);
  const hydratedUserIdRef = useRef<string | null>(null);
  const adaptiveStatsRef = useRef(
    new Map<string, { learnedCount: number; lastLearnedAtMs: number | null }>(),
  );
  const startCameraRef = useRef<() => Promise<boolean>>(async () => false);

  const ownerVer = useOwnerVerification();

  const handleCameraDisconnected = useCallback(() => {
    epochRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setTracks([]);
    ownerVer.resetVerification(peopleRef.current.some((p) => p.isOwner));
    setPrivacy(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: authValidRef.current,
        cameraEnabled: true,
        cameraError: true,
        ownerPresent: false,
        ownerVerified: false,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: false,
        purging: false,
      }),
    );
  }, [ownerVer]);

  const camera = useVisionCamera({ onTrackEnded: handleCameraDisconnected });
  const detection = useFaceDetection();
  const tracking = useFaceTracking();
  const recognition = useFaceRecognition();
  const scene = useSceneMemory(storage);

  // Sync refs so frame loop reads latest state synchronously without stale closures.
  useEffect(() => {
    peopleRef.current = peopleRecords;
  }, [peopleRecords]);
  useEffect(() => {
    authValidRef.current = authValid;
  }, [authValid]);
  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);
  useEffect(() => {
    purgingRef.current = purging;
  }, [purging]);

  const computePrivacyFromTracks = useCallback(
    (
      activeTracks: readonly TrackedFace[],
      opts: {
        authenticatedSessionValid: boolean;
        cameraEnabled: boolean;
        cameraError: boolean;
        ownerVerified: boolean;
        purging: boolean;
      },
    ): PrivacyPolicyResult => {
      const confirmedTracks = activeTracks.filter((t) => t.confirmed);
      const ownerPresent = confirmedTracks.some(
        (t) => t.match.state === "HIGH_CONFIDENCE_MATCH" && t.match.isOwner,
      );
      const unknownPresent = confirmedTracks.some((t) => t.match.state === "UNKNOWN_PERSON");
      const nonOwnerPresent = confirmedTracks.some(
        (t) => t.match.state === "HIGH_CONFIDENCE_MATCH" && !t.match.isOwner,
      );
      const uncertainPresent = activeTracks.some(
        (t) =>
          t.match.state === "UNCERTAIN_MATCH" ||
          (t.confirmed && t.match.state === "MODEL_UNAVAILABLE"),
      );

      return evaluatePrivacyPolicy({
        authenticatedSessionValid: opts.authenticatedSessionValid,
        cameraEnabled: opts.cameraEnabled,
        cameraError: opts.cameraError,
        ownerPresent,
        ownerVerified: opts.ownerVerified,
        unknownPresent,
        nonOwnerPresent,
        uncertainPresent,
        purging: opts.purging,
      });
    },
    [],
  );

  const [privacy, setPrivacy] = useState<PrivacyPolicyResult>(() =>
    computePrivacyFromTracks([], {
      authenticatedSessionValid: false,
      cameraEnabled: false,
      cameraError: false,
      ownerVerified: false,
      purging: false,
    }),
  );

  // Refresh live Electron safeStorage status without blocking initial render.
  useEffect(() => {
    setStorageStatus(storage.getStorageStatus());
    if (storage instanceof ElectronFaceStorageAdapter) {
      let active = true;
      void storage.refreshStorageStatus().then((next) => {
        if (active) setStorageStatus(next);
      });
      return () => {
        active = false;
      };
    }
    return undefined;
  }, [storage]);

  // Read-only subscription to the existing authenticated Supabase session.
  useEffect(() => {
    let active = true;

    const hydrateForUser = async (uid: string) => {
      if (hydratedUserIdRef.current === uid) {
        setStorageHydrated(true);
        return;
      }
      try {
        // Hydrate via shared promise in WebFaceStorageAdapter (zero concurrent race).
        const [list] = await Promise.all([
          storage.getEnrolledPeople(uid),
          scene.loadPreviousSnapshot(uid),
        ]);
        if (!active || userIdRef.current !== uid) return;
        // Mark hydrated ONLY after successful resolution while this effect is still active
        // so React StrictMode remounts or transient auth/DB errors always retry cleanly.
        hydratedUserIdRef.current = uid;
        setPeopleRecords(list);
        const nextStatus = storage.getStorageStatus();
        setStorageStatus(nextStatus);
        setStorageError(nextStatus.storageMode === "unavailable" ? nextStatus.summary : null);
        ownerVer.resetVerification(list.some((p) => p.isOwner));
      } catch (err) {
        if (!active || userIdRef.current !== uid) return;
        hydratedUserIdRef.current = null;
        setStorageError(
          sanitizeUserErrorMessage(err, "Could not load saved face profiles from this browser."),
        );
      } finally {
        if (active) setStorageHydrated(true);
      }

      // Smoothly restore live detection after refresh ONLY if the user left the camera on
      // and browser camera permission is already granted (zero unexpected popups).
      if (!autoResumedRef.current && readCameraAutoResumePref(uid)) {
        autoResumedRef.current = true;
        void isCameraPermissionAlreadyGranted().then((granted) => {
          if (active && granted && userIdRef.current === uid && !purgingRef.current) {
            void startCameraRef.current();
          }
        });
      }
    };

    const clearSessionState = () => {
      setCameraAutoResumePref(userIdRef.current, false);
      autoResumedRef.current = false;
      hydratedUserIdRef.current = null;
      ownerUnlockedRef.current = false;
      setOwnerSessionUnlocked(false);
      personalDataUnlockedRef.current = false;
      setPersonalDataUnlocked(false);
      setPersonalDataPromptOpen(false);
      pendingSensitiveQueryRef.current = null;
      setPendingSensitiveQuery(null);
      setLastLearnedEvent(null);
      setSessionLearnedTotal(0);
      setStorageError(null);
      adaptiveStatsRef.current.clear();
      epochRef.current += 1;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      camera.stopCamera();
      tracking.resetTracks();
      recognition.resetRecognition();
      livenessRef.current?.reset();
      detection.disposeDetector();
      recognition.disposeEmbedder();
      setModelHealth({ detector: "idle", landmarker: "idle", embedder: "idle" });
      setPeopleRecords([]);
      setTracks([]);
      setGreetings([]);
      setDismissedUnknownTrackIds([]);
      ownerVer.resetVerification(false);
    };

    const syncSession = async () => {
      try {
        const user = await waitForFirebaseAuth();
        if (!active) return;
        const uid = user?.uid ?? null;
        userIdRef.current = uid;
        setUserId(uid);
        setAuthValid(Boolean(uid));
        if (uid) {
          await hydrateForUser(uid);
        } else {
          setStorageHydrated(true);
        }
      } catch {
        if (!active) return;
        setUserId(null);
        setAuthValid(false);
        setStorageHydrated(true);
      }
    };
    void syncSession();

    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = onAuthStateChanged(getFirebaseAuth(), (user) => {
        const uid = user?.uid ?? null;
        if (uid) {
          const changedUser = userIdRef.current && userIdRef.current !== uid;
          if (changedUser) {
            clearSessionState();
          }
          userIdRef.current = uid;
          setUserId(uid);
          setAuthValid(true);
          void hydrateForUser(uid);
          return;
        }

        // Only wipe volatile state/camera preference when a previously active session ends.
        if (userIdRef.current !== null) {
          userIdRef.current = null;
          setUserId(null);
          setAuthValid(false);
          clearSessionState();
        }
        setStorageHydrated(true);
      });
    } catch {
      setStorageHydrated(true);
    }

    return () => {
      active = false;
      unsubscribe?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storage]);

  // Keep privacy gate synchronously synced whenever auth, camera, or purge state changes.
  useEffect(() => {
    const cameraEnabled = camera.cameraState.status === "active";
    const cameraError =
      camera.cameraState.status === "error" ||
      camera.cameraState.status === "unavailable" ||
      camera.cameraState.status === "permission_denied";
    setPrivacy(
      computePrivacyFromTracks(tracks, {
        authenticatedSessionValid: authValid,
        cameraEnabled,
        cameraError,
        ownerVerified: ownerVer.verification.ownerVerified,
        purging,
      }),
    );
  }, [
    authValid,
    camera.cameraState.status,
    computePrivacyFromTracks,
    ownerVer.verification.ownerVerified,
    purging,
    tracks,
  ]);

  const cancelFrameLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const lockOwnerSettings = useCallback(() => {
    ownerUnlockedRef.current = false;
    setOwnerSessionUnlocked(false);
  }, []);

  const requestPersonalDataVerification = useCallback((query: string) => {
    if (!peopleRef.current.some((p) => p.isOwner)) return;
    if (personalDataUnlockedRef.current) return;
    pendingSensitiveQueryRef.current = query;
    setPendingSensitiveQuery(query);
    setPersonalDataPromptOpen(true);
  }, []);

  const cancelPersonalDataVerification = useCallback(() => {
    pendingSensitiveQueryRef.current = null;
    setPendingSensitiveQuery(null);
    setPersonalDataPromptOpen(false);
  }, []);

  const clearPendingSensitiveQuery = useCallback((): string | null => {
    const query = pendingSensitiveQueryRef.current;
    pendingSensitiveQueryRef.current = null;
    setPendingSensitiveQuery(null);
    return query;
  }, []);

  const stopCameraOnly = useCallback(() => {
    setCameraAutoResumePref(userIdRef.current, false);
    epochRef.current += 1;
    cancelFrameLoop();
    camera.stopCamera();
    tracking.resetTracks();
    recognition.resetRecognition();
    livenessRef.current?.reset();
    setTracks([]);
    setDismissedUnknownTrackIds([]);
    ownerVer.resetVerification(peopleRef.current.some((p) => p.isOwner));
  }, [camera, cancelFrameLoop, ownerVer, recognition, tracking]);

  const stopCameraAndPurge = useCallback(async () => {
    // Strictly require active authentication before deleting/purging any face recognition data.
    if (!authValidRef.current || !userIdRef.current) {
      return;
    }
    const hasOwner = peopleRef.current.some((p) => p.isOwner);
    if (hasOwner && !ownerUnlockedRef.current) {
      return;
    }
    const activeUser = userIdRef.current;
    setCameraAutoResumePref(activeUser, false);
    autoResumedRef.current = false;
    ownerUnlockedRef.current = false;
    setOwnerSessionUnlocked(false);
    personalDataUnlockedRef.current = false;
    setPersonalDataUnlocked(false);
    setPersonalDataPromptOpen(false);
    pendingSensitiveQueryRef.current = null;
    setPendingSensitiveQuery(null);
    adaptiveStatsRef.current.clear();
    // Increment epoch so any in-flight async inference or storage promise discards its output.
    epochRef.current += 1;
    setPurging(true);
    purgingRef.current = true;

    // Immediately mask sensitive panels during transition.
    setPrivacy(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: authValidRef.current,
        cameraEnabled: false,
        cameraError: false,
        ownerPresent: false,
        ownerVerified: false,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: false,
        purging: true,
      }),
    );

    cancelFrameLoop();
    camera.stopCamera();
    tracking.resetTracks();
    recognition.resetRecognition();
    livenessRef.current?.reset();
    setTracks([]);
    setGreetings([]);
    setDismissedUnknownTrackIds([]);
    setPeopleRecords([]);
    ownerVer.resetVerification(false);

    if (activeUser) {
      try {
        await storage.purgeFaceData(activeUser);
      } catch {
        // Already cleared in memory.
      }
    }
    await scene.purgeSceneMemory(activeUser);

    detection.disposeDetector();
    recognition.disposeEmbedder();
    setModelHealth({ detector: "idle", landmarker: "idle", embedder: "idle" });

    setPurging(false);
    purgingRef.current = false;
  }, [camera, cancelFrameLoop, detection, ownerVer, recognition, scene, storage, tracking]);

  // Clean up on unmount (stop camera tracks, cancel animation frames, dispose models).
  useEffect(() => {
    return () => {
      epochRef.current += 1;
      cancelFrameLoop();
      detection.disposeDetector();
      recognition.disposeEmbedder();
      livenessRef.current?.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runLoop = useCallback(
    (loopEpoch: number) => {
      const tick = () => {
        if (epochRef.current !== loopEpoch || purgingRef.current) return;
        const video = videoRef.current;
        const nowPerf = performance.now();
        const nowMs = Date.now();

        if (
          video &&
          video.readyState >= 2 &&
          nowPerf - lastFrameProcessedRef.current >= VISION_CONFIG.performance.detectionIntervalMs
        ) {
          lastFrameProcessedRef.current = nowPerf;
          const detections = detection.detectAndScoreFrame(video, { nowMs: nowPerf });
          const activeTracks = tracking.updateTracks(detections, nowMs);

          // Evaluate lightweight liveness independently per track.
          for (const track of activeTracks) {
            const liveInput: Parameters<LivenessService["evaluate"]>[0] = {
              trackId: track.trackId,
              bbox: track.bbox,
              qualityPassed: track.quality.passed,
              nowMs,
            };
            if (track.landmarks) {
              liveInput.landmarks = track.landmarks;
            }
            const liveness = livenessRef.current!.evaluate(liveInput);
            tracking.applyLivenessResult(track.trackId, liveness);
          }

          // Re-read updated tracks after liveness pass.
          const currentTracks = tracking.getTracks().filter((t) => t.missedFrames === 0);

          // Schedule independent embedding recognition per confirmed track when embedder is ready.
          const enrolled = peopleRef.current;
          if (recognition.isEmbedderReady()) {
            for (const track of currentTracks) {
              if (!track.confirmed || !track.quality.passed) continue;
              if (recognition.isTrackInFlight(track.trackId)) continue;
              const shouldRefresh =
                track.lastEmbeddingAt === null ||
                nowMs - track.lastEmbeddingAt >= VISION_CONFIG.performance.embeddingRefreshMs;
              if (!shouldRefresh) continue;

              const trackSnapshot = track;
              void recognition
                .recognizeTrackWithVector(video, trackSnapshot, enrolled)
                .then((res) => {
                  if (!res || epochRef.current !== loopEpoch || purgingRef.current) return;
                  const evalNow = Date.now();
                  tracking.applyMatchResult(trackSnapshot.trackId, res.match, evalNow);

                  // Safe continuous adaptive learning: enrich gallery only when consensus-locked,
                  // live, sharp, high-confidence, wide-margin, novel, and non-drifting.
                  const updatedTrack = tracking
                    .getTracks()
                    .find((t) => t.trackId === trackSnapshot.trackId);
                  const uid = userIdRef.current;
                  if (
                    uid &&
                    res.vector &&
                    res.modelId &&
                    res.modelVersion &&
                    updatedTrack?.confirmed &&
                    updatedTrack.match.state === "HIGH_CONFIDENCE_MATCH" &&
                    updatedTrack.match.personId
                  ) {
                    const person = peopleRef.current.find(
                      (p) => p.personId === updatedTrack.match.personId,
                    );
                    if (person) {
                      const stats = adaptiveStatsRef.current.get(person.personId) ?? {
                        learnedCount: 0,
                        lastLearnedAtMs: null,
                      };
                      const decision = shouldLearnAdaptiveSample({
                        candidate: res.vector,
                        match: res.match,
                        person,
                        livenessPassed: updatedTrack.liveness.passed,
                        sharpnessScore: updatedTrack.quality.sharpnessScore,
                        sessionLearnedCount: stats.learnedCount,
                        lastLearnedAtMs: stats.lastLearnedAtMs,
                        nowMs: evalNow,
                        expectedModel: { modelId: res.modelId, modelVersion: res.modelVersion },
                      });
                      if (decision.learn) {
                        adaptiveStatsRef.current.set(person.personId, {
                          learnedCount: stats.learnedCount + 1,
                          lastLearnedAtMs: evalNow,
                        });
                        const capturedVec = new Float32Array(res.vector);
                        const modelId = res.modelId;
                        const modelVersion = res.modelVersion;
                        const replaceEmbeddingId = decision.replaceEmbeddingId;
                        void storage
                          .saveEmbedding({
                            userId: uid,
                            personId: person.personId,
                            vector: capturedVec,
                            modelId,
                            modelVersion,
                            angle: "lighting",
                            qualityScore: updatedTrack.quality.sharpnessScore,
                            ...(replaceEmbeddingId ? { replaceEmbeddingId } : {}),
                          })
                          .then((saved) => {
                            if (epochRef.current !== loopEpoch || purgingRef.current) return;
                            let nextTotal = person.embeddingCount;
                            setPeopleRecords((prev) =>
                              prev.map((p) => {
                                if (p.personId !== person.personId) return p;
                                const nextEmbeddings = replaceEmbeddingId
                                  ? p.embeddings.map((e) =>
                                      e.id === replaceEmbeddingId ? saved : e,
                                    )
                                  : [...p.embeddings, saved];
                                nextTotal = nextEmbeddings.length;
                                return {
                                  ...p,
                                  embeddings: nextEmbeddings,
                                  embeddingCount: nextEmbeddings.length,
                                  updatedAt: saved.createdAt,
                                };
                              }),
                            );
                            setSessionLearnedTotal((prev) => prev + 1);
                            setLastLearnedEvent({
                              personId: person.personId,
                              name: person.name,
                              totalSamples: nextTotal,
                              refreshed: Boolean(replaceEmbeddingId),
                              timestamp: evalNow,
                            });
                            setStorageStatus(storage.getStorageStatus());
                            setStorageError(null);
                          })
                          .catch((err) => {
                            setStorageError(
                              sanitizeUserErrorMessage(err, "Could not save learned face sample."),
                            );
                            setStorageStatus(storage.getStorageStatus());
                          })
                          .finally(() => {
                            capturedVec.fill(0);
                          });
                      }
                    }
                  }
                });
            }
          }

          // Step strict owner verification state machine.
          const ownerEnrolled = enrolled.some((p) => p.isOwner);
          const nextOwnerVer = ownerVer.stepVerification({
            authenticatedSessionValid: authValidRef.current,
            cameraEnabled: true,
            cameraError: false,
            ownerEnrolled,
            tracks: currentTracks,
            nowMs,
          });

          // Manual-lock Vision settings: require the owner's verified face to unlock once.
          // Once unlocked, DO NOT auto-lock when 2 or 3 people (or unknown faces) appear in frame —
          // it only locks when the user clicks Lock, speaks "lock face recognition", leaves /vision,
          // or signs out. Also unlock personal sensitive data once for this login session.
          if (nextOwnerVer.ownerVerified) {
            if (!ownerUnlockedRef.current) {
              ownerUnlockedRef.current = true;
              setOwnerSessionUnlocked(true);
            }
            if (!personalDataUnlockedRef.current) {
              personalDataUnlockedRef.current = true;
              setPersonalDataUnlocked(true);
              setPersonalDataPromptOpen(false);
            }
          }

          // Synchronously evaluate privacy policy on every processed frame.
          setPrivacy(
            computePrivacyFromTracks(currentTracks, {
              authenticatedSessionValid: authValidRef.current,
              cameraEnabled: true,
              cameraError: false,
              ownerVerified: nextOwnerVer.ownerVerified,
              purging: false,
            }),
          );

          // Evaluate UI-only greetings with 60s per-person cooldown.
          const recognizedPeople = currentTracks
            .filter(
              (t) =>
                t.confirmed &&
                t.match.state === "HIGH_CONFIDENCE_MATCH" &&
                Boolean(t.match.personId),
            )
            .map((t) => ({
              personId: t.match.personId!,
              name: t.match.personName ?? "Known person",
              isOwner: t.match.isOwner,
            }));
          const newGreetings = recognition.evaluateGreetings(recognizedPeople, nowMs);
          if (newGreetings.length > 0) {
            setGreetings((prev) => [...newGreetings, ...prev].slice(0, 6));
          }

          // Evaluate throttled Scene Memory snapshots.
          if (userIdRef.current) {
            void scene.evaluateScene(userIdRef.current, video, currentTracks, nowMs);
          }

          setTracks(currentTracks);
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [computePrivacyFromTracks, detection, ownerVer, recognition, scene, storage, tracking],
  );

  const startCameraWithConsent = useCallback(async (): Promise<boolean> => {
    const startEpoch = epochRef.current + 1;
    epochRef.current = startEpoch;
    setPurging(false);
    purgingRef.current = false;

    const ok = await camera.startCamera(true);
    if (!ok || epochRef.current !== startEpoch) return false;

    setCameraAutoResumePref(userIdRef.current, true);
    setModelHealth({ detector: "loading", landmarker: "loading", embedder: "loading" });

    const detStatus = await detection.initializeDetector();
    if (epochRef.current !== startEpoch) return false;

    if (!detStatus.detectorReady) {
      const cleanDetectorErr = sanitizeUserErrorMessage(
        detStatus.error,
        "Face detector could not start in this browser.",
      );
      setModelHealth({
        detector: "unavailable",
        landmarker: "unavailable",
        embedder: "idle",
        detectorMessage: cleanDetectorErr,
      });
      camera.reportError({
        code: "WASM_INIT_FAILED",
        message: "Camera detection unavailable: face detector failed to initialize.",
      });
      return false;
    }

    setModelHealth((prev) => ({
      ...prev,
      detector: "ready",
      landmarker: detStatus.landmarkerReady ? "ready" : "unavailable",
    }));

    // Initialize separate SFace embedding model asynchronously; fail cleanly if unavailable.
    void recognition.initializeEmbedder().then((res) => {
      if (epochRef.current !== startEpoch) return;
      setModelHealth((prev) => {
        const next: VisionModelHealth = {
          ...prev,
          embedder: res.ok ? "ready" : "unavailable",
        };
        if (res.error) {
          next.embedderMessage = sanitizeUserErrorMessage(
            res.error,
            "Face recognition model could not be loaded right now.",
          );
        }
        return next;
      });
    });

    if (userIdRef.current) {
      void scene.loadPreviousSnapshot(userIdRef.current);
    }

    lastFrameProcessedRef.current = 0;
    runLoop(startEpoch);
    return true;
  }, [camera, detection, recognition, runLoop, scene]);

  useEffect(() => {
    startCameraRef.current = startCameraWithConsent;
  }, [startCameraWithConsent]);

  const confirmPersonalDataVerification = useCallback(async (): Promise<boolean> => {
    if (!peopleRef.current.some((p) => p.isOwner) || personalDataUnlockedRef.current) {
      setPersonalDataPromptOpen(false);
      return true;
    }
    setPersonalDataPromptOpen(true);
    if (camera.cameraState.status === "active") {
      return true;
    }
    return startCameraWithConsent();
  }, [camera.cameraState.status, startCameraWithConsent]);

  const retryVision = useCallback(async (): Promise<boolean> => {
    camera.stopCamera();
    cancelFrameLoop();
    detection.disposeDetector();
    recognition.disposeEmbedder();
    return startCameraWithConsent();
  }, [camera, cancelFrameLoop, detection, recognition, startCameraWithConsent]);

  const attachVideoElement = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
  }, []);

  const recheckTracks = useCallback(() => {
    tracking.invalidateAllMatches();
  }, [tracking]);

  const attachExternalCamera = useCallback(
    async (el: HTMLVideoElement | null, stream: MediaStream | null): Promise<void> => {
      // Do not hijack /vision's dedicated camera if it is currently active.
      if (camera.cameraState.status === "active") {
        return;
      }

      if (!el || !stream) {
        if (externalCameraActiveRef.current) {
          epochRef.current += 1;
          externalCameraActiveRef.current = false;
          externalStreamRef.current = null;
          setExternalCameraActive(false);
          cancelFrameLoop();
          tracking.resetTracks();
          recognition.resetRecognition();
          livenessRef.current?.reset();
          setTracks([]);
          setDismissedUnknownTrackIds([]);
          if (videoRef.current === el || !el) {
            videoRef.current = null;
          }
        }
        return;
      }

      videoRef.current = el;
      if (externalStreamRef.current === stream && externalCameraActiveRef.current) {
        return;
      }

      const startEpoch = epochRef.current + 1;
      epochRef.current = startEpoch;
      externalStreamRef.current = stream;
      externalCameraActiveRef.current = true;
      setExternalCameraActive(true);
      setPurging(false);
      purgingRef.current = false;
      setModelHealth((prev) => ({
        detector: prev.detector === "ready" ? "ready" : "loading",
        landmarker: prev.landmarker === "ready" ? "ready" : "loading",
        embedder: prev.embedder === "ready" ? "ready" : "loading",
      }));

      const detStatus = await detection.initializeDetector();
      if (epochRef.current !== startEpoch || !externalCameraActiveRef.current) return;

      if (!detStatus.detectorReady) {
        setModelHealth({
          detector: "unavailable",
          landmarker: "unavailable",
          embedder: "idle",
          detectorMessage: sanitizeUserErrorMessage(
            detStatus.error,
            "Face detector could not start in this browser.",
          ),
        });
        return;
      }

      setModelHealth((prev) => ({
        ...prev,
        detector: "ready",
        landmarker: detStatus.landmarkerReady ? "ready" : "unavailable",
      }));

      void recognition.initializeEmbedder().then((res) => {
        if (epochRef.current !== startEpoch || !externalCameraActiveRef.current) return;
        setModelHealth((prev) => {
          const next: VisionModelHealth = {
            ...prev,
            embedder: res.ok ? "ready" : "unavailable",
          };
          if (res.error) {
            next.embedderMessage = sanitizeUserErrorMessage(
              res.error,
              "Face recognition model could not be loaded right now.",
            );
          }
          return next;
        });
      });

      lastFrameProcessedRef.current = 0;
      runLoop(startEpoch);
    },
    [camera.cameraState.status, cancelFrameLoop, detection, recognition, runLoop, tracking],
  );

  const capturePersonSample = useCallback(
    async (opts?: {
      trackId?: string;
      angle?: EnrollmentAngle;
    }): Promise<{ ok: boolean; vector?: Float32Array; qualityScore?: number; error?: string }> => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        return { ok: false, error: "Start the camera before capturing face samples." };
      }

      // If targeting a specific live track (e.g. from UnknownPersonPrompt when multiple faces are present),
      // extract strictly from THAT track's bounding box, keypoints, and landmarks — never another face!
      if (opts?.trackId) {
        const track = tracking.getTracks().find((t) => t.trackId === opts.trackId);
        if (!track) {
          return { ok: false, error: "Selected face is no longer visible. Keep it in frame." };
        }
        if (!track.quality.passed) {
          return {
            ok: false,
            error: `Sample rejected: ${track.quality.reasons[0] ?? "center face clearly and hold still"}.`,
          };
        }
        const extracted = await recognition.extractEnrollmentEmbedding(video, track);
        if (!extracted.ok) {
          return { ok: false, error: extracted.reason };
        }
        return {
          ok: true,
          vector: extracted.vector,
          qualityScore: track.quality.sharpnessScore,
        };
      }

      const angle = opts?.angle ?? "straight";
      const detections = detection.detectAndScoreFrame(video, {
        nowMs: performance.now(),
        allowAngledPose: angle !== "straight",
      });
      if (detections.length === 0) {
        return { ok: false, error: "No face detected. Look into the camera and try again." };
      }
      if (detections.length > 1) {
        return {
          ok: false,
          error:
            "Multiple faces detected. Ensure only the person being enrolled is visible during capture.",
        };
      }
      const det = detections[0]!;
      if (!det.quality.passed) {
        return {
          ok: false,
          error: `Sample rejected: ${det.quality.reasons[0] ?? "improve lighting and hold still"}.`,
        };
      }

      const tempTrack: TrackedFace = {
        trackId: "ENROLL-SAMPLE",
        bbox: det.bbox,
        keypoints: det.keypoints,
        ...(det.landmarks ? { landmarks: det.landmarks } : {}),
        quality: det.quality,
        qualityHistory: [true],
        matchHistory: [],
        confirmed: true,
        displayStatus: "Face detected",
        label: "Enrolling",
        match: {
          state: "LOW_QUALITY_FACE",
          personId: null,
          personName: null,
          relationship: null,
          isOwner: false,
          similarity: null,
          secondBestSimilarity: null,
          reason: "Enrollment capture",
        },
        liveness: {
          passed: false,
          confidence: 0,
          blinkDetected: false,
          microMovementDetected: false,
          landmarkStable: false,
          framesEvaluated: 0,
          reason: "Enrollment capture",
        },
        lastEmbeddingAt: null,
        firstSeenAt: Date.now(),
        lastSeenAt: Date.now(),
        missedFrames: 0,
      };
      const extracted = await recognition.extractEnrollmentEmbedding(video, tempTrack);
      if (!extracted.ok) {
        return { ok: false, error: extracted.reason };
      }
      return {
        ok: true,
        vector: extracted.vector,
        qualityScore: det.quality.sharpnessScore,
      };
    },
    [detection, recognition, tracking],
  );

  const savePersonEnrollment = useCallback(
    async (input: {
      personId?: string;
      name: string;
      relationship: string;
      consentConfirmed: boolean;
      genderHint?: GenderHint;
      samples: Array<{
        vector: Float32Array;
        angle: EnrollmentAngle | "single";
        qualityScore: number;
      }>;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!authValidRef.current || !userIdRef.current) {
        return { ok: false, error: "Sign in required to enroll a person." };
      }
      if (peopleRef.current.some((p) => p.isOwner) && !ownerUnlockedRef.current) {
        return {
          ok: false,
          error: "Owner verification required before adding or editing face profiles.",
        };
      }
      if (!input.consentConfirmed) {
        return { ok: false, error: "Explicit biometric consent is required before saving." };
      }
      const trimmedName = input.name.trim();
      if (!trimmedName) {
        return { ok: false, error: "Please enter a name for this person." };
      }
      if (input.samples.length === 0) {
        return { ok: false, error: "Capture at least one valid face sample." };
      }

      const vectors = input.samples.map((s) => s.vector);
      const consistency = checkEnrollmentSampleConsistency(vectors);
      if (!consistency.ok) {
        return { ok: false, error: consistency.reason };
      }

      const collision = checkEnrollmentCollision(
        vectors,
        peopleRef.current,
        input.personId ?? null,
      );
      if (collision.collision) {
        return { ok: false, error: collision.reason };
      }

      try {
        const consent = createBiometricConsent("person_enrollment", trimmedName);
        const existingTarget = input.personId
          ? peopleRef.current.find((p) => p.personId === input.personId)
          : undefined;

        // If re-enrolling an existing non-owner profile, remove the old record only after
        // the new samples pass consistency and collision checks.
        if (existingTarget && !existingTarget.isOwner) {
          await storage.deletePerson(userIdRef.current, existingTarget.personId);
        }

        const profile = await storage.enrollPerson({
          userId: userIdRef.current,
          name: trimmedName,
          relationship: input.relationship.trim() || "Friend",
          isOwner: Boolean(existingTarget?.isOwner),
          genderHint: input.genderHint ?? existingTarget?.genderHint ?? "unspecified",
          consent,
          embeddings: input.samples.map((s) => ({
            vector: s.vector,
            modelId: VISION_CONFIG.embeddingModel.id,
            modelVersion: VISION_CONFIG.embeddingModel.version,
            angle: s.angle,
            qualityScore: s.qualityScore,
          })),
        });

        setPeopleRecords((prev) => [
          ...prev.filter(
            (p) => p.personId !== existingTarget?.personId && p.personId !== profile.personId,
          ),
          profile,
        ]);
        setStorageStatus(storage.getStorageStatus());
        setStorageError(null);
        // Never fabricate similarity: 1 — invalidate tracks so live recognition verifies genuinely.
        tracking.invalidateAllMatches();
        return { ok: true };
      } catch (err) {
        const msg = sanitizeUserErrorMessage(err, "Could not save enrolled person.");
        setStorageStatus(storage.getStorageStatus());
        setStorageError(msg);
        return {
          ok: false,
          error: msg,
        };
      }
    },
    [storage, tracking],
  );

  const enrollUnknownPerson = useCallback(
    async (input: {
      trackId: string;
      name: string;
      relationship: string;
      consentConfirmed: boolean;
      genderHint?: GenderHint;
    }): Promise<{ ok: boolean; error?: string }> => {
      const sample = await capturePersonSample({ trackId: input.trackId });
      if (!sample.ok || !sample.vector) {
        return { ok: false, error: sample.error ?? "Could not capture face sample." };
      }
      const res = await savePersonEnrollment({
        name: input.name,
        relationship: input.relationship,
        consentConfirmed: input.consentConfirmed,
        ...(input.genderHint ? { genderHint: input.genderHint } : {}),
        samples: [
          {
            vector: sample.vector,
            angle: "single",
            qualityScore: sample.qualityScore ?? 0,
          },
        ],
      });
      sample.vector.fill(0);
      if (res.ok) {
        setDismissedUnknownTrackIds((prev) => prev.filter((id) => id !== input.trackId));
      }
      return res;
    },
    [capturePersonSample, savePersonEnrollment],
  );

  const captureOwnerSample = useCallback(
    async (
      angle: EnrollmentAngle,
    ): Promise<{ ok: boolean; vector?: Float32Array; qualityScore?: number; error?: string }> => {
      return capturePersonSample({ angle });
    },
    [capturePersonSample],
  );

  const saveOwnerEnrollment = useCallback(
    async (input: {
      name?: string;
      genderHint?: GenderHint;
      consentConfirmed: boolean;
      samples: Array<{ vector: Float32Array; angle: EnrollmentAngle; qualityScore: number }>;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!authValidRef.current || !userIdRef.current) {
        return { ok: false, error: "Sign in required to enroll owner profile." };
      }
      if (peopleRef.current.some((p) => p.isOwner) && !ownerUnlockedRef.current) {
        return {
          ok: false,
          error: "Verify the current owner face before updating the owner profile.",
        };
      }
      if (!input.consentConfirmed) {
        return { ok: false, error: "Explicit biometric consent is required." };
      }
      if (input.samples.length === 0) {
        return { ok: false, error: "Capture at least one valid face sample." };
      }

      const vectors = input.samples.map((s) => s.vector);
      const consistency = checkEnrollmentSampleConsistency(vectors);
      if (!consistency.ok) {
        return { ok: false, error: consistency.reason };
      }

      const existingOwner = peopleRef.current.find((p) => p.isOwner);
      const collision = checkEnrollmentCollision(
        vectors,
        peopleRef.current,
        existingOwner?.personId ?? null,
      );
      if (collision.collision) {
        return { ok: false, error: collision.reason };
      }

      const ownerName = input.name?.trim() || VISION_CONFIG.defaultOwnerName;
      try {
        const consent = createBiometricConsent("owner_enrollment", ownerName);
        const profile = await storage.enrollPerson({
          userId: userIdRef.current,
          name: ownerName,
          relationship: "Owner",
          isOwner: true,
          genderHint: input.genderHint ?? "unspecified",
          consent,
          embeddings: input.samples.map((s) => ({
            vector: s.vector,
            modelId: VISION_CONFIG.embeddingModel.id,
            modelVersion: VISION_CONFIG.embeddingModel.version,
            angle: s.angle,
            qualityScore: s.qualityScore,
          })),
        });

        setPeopleRecords((prev) => [...prev.filter((p) => !p.isOwner), profile]);
        setStorageStatus(storage.getStorageStatus());
        setStorageError(null);
        tracking.invalidateAllMatches();
        // Never mark face-verified merely because enrollment completed; require live recognition + liveness.
        ownerVer.resetVerification(true);
        // Keep the initial enrolling owner session unlocked so they can add other people
        // right away; still immediately re-locks on refresh, Lock click, or another face appearing.
        if (!existingOwner) {
          ownerUnlockedRef.current = true;
          setOwnerSessionUnlocked(true);
        }
        return { ok: true };
      } catch (err) {
        const msg = sanitizeUserErrorMessage(err, "Could not save owner profile.");
        setStorageStatus(storage.getStorageStatus());
        setStorageError(msg);
        return {
          ok: false,
          error: msg,
        };
      }
    },
    [ownerVer, storage, tracking],
  );

  const updatePersonDetails = useCallback(
    async (input: {
      personId: string;
      name?: string;
      relationship?: string;
      genderHint?: GenderHint;
    }): Promise<boolean> => {
      if (!userIdRef.current) return false;
      if (peopleRef.current.some((p) => p.isOwner) && !ownerUnlockedRef.current) return false;
      try {
        const updated = await storage.updatePerson({
          userId: userIdRef.current,
          ...input,
        });
        if (!updated) return false;
        setPeopleRecords((prev) =>
          prev.map((p) => (p.personId === updated.personId ? updated : p)),
        );
        tracking.invalidateAllMatches();
        return true;
      } catch {
        return false;
      }
    },
    [storage, tracking],
  );

  const deleteEnrolledPerson = useCallback(
    async (personId: string): Promise<boolean> => {
      // Strictly require an authenticated session (and owner face unlock if owner is enrolled).
      if (!authValidRef.current || !userIdRef.current) return false;
      if (peopleRef.current.some((p) => p.isOwner) && !ownerUnlockedRef.current) return false;
      try {
        const target = peopleRecords.find((p) => p.personId === personId);
        const removed = await storage.deletePerson(userIdRef.current, personId);
        if (!removed) return false;
        const remaining = peopleRecords.filter((p) => p.personId !== personId);
        setPeopleRecords(remaining);
        tracking.invalidateAllMatches();
        if (target?.isOwner) {
          ownerUnlockedRef.current = false;
          setOwnerSessionUnlocked(false);
          personalDataUnlockedRef.current = false;
          setPersonalDataUnlocked(false);
          setPersonalDataPromptOpen(false);
          ownerVer.resetVerification(false);
        }
        return true;
      } catch {
        return false;
      }
    },
    [ownerVer, peopleRecords, storage, tracking],
  );

  const dismissUnknownTrack = useCallback((trackId: string) => {
    setDismissedUnknownTrackIds((prev) => (prev.includes(trackId) ? prev : [...prev, trackId]));
  }, []);

  const dismissGreeting = useCallback((id: string) => {
    setGreetings((prev) => prev.filter((g) => g.id !== id));
  }, []);

  const purgeSceneOnly = useCallback(async () => {
    if (peopleRef.current.some((p) => p.isOwner) && !ownerUnlockedRef.current) return;
    await scene.purgeSceneMemory(userIdRef.current);
  }, [scene]);

  const publicPeople = useMemo(() => peopleRecords.map(toPublicSummary), [peopleRecords]);
  const ownerProfile = useMemo(() => publicPeople.find((p) => p.isOwner) ?? null, [publicPeople]);
  const incompatibleProfileCount = useMemo(
    () => countIncompatibleProfiles(peopleRecords),
    [peopleRecords],
  );

  const ownerEditAuthorized = authValid && (!ownerProfile || ownerSessionUnlocked);

  const value = useMemo<VisionContextValue>(
    () => ({
      authenticatedSessionValid: authValid,
      userId,
      cameraState: camera.cameraState,
      cameraStream: camera.stream,
      modelHealth,
      storageStatus,
      storageError,
      storageHydrated,
      lastLearnedEvent,
      sessionLearnedTotal,
      tracks,
      people: publicPeople,
      incompatibleProfileCount,
      ownerProfile,
      ownerVerification: ownerVer.verification,
      ownerSessionUnlocked,
      ownerEditAuthorized,
      lockOwnerSettings,
      personalDataUnlocked,
      personalDataPromptOpen,
      pendingSensitiveQuery,
      requestPersonalDataVerification,
      cancelPersonalDataVerification,
      confirmPersonalDataVerification,
      clearPendingSensitiveQuery,
      privacy,
      greetings,
      sceneSnapshots: scene.snapshots,
      sceneEvents: scene.events,
      sceneSummary: scene.latestSummary,
      dismissedUnknownTrackIds,
      purging,
      debugScores,
      setDebugScores,
      externalCameraActive,
      attachVideoElement,
      attachExternalCamera,
      recheckTracks,
      startCameraWithConsent,
      stopCameraOnly,
      stopCameraAndPurge,
      retryVision,
      capturePersonSample,
      savePersonEnrollment,
      enrollUnknownPerson,
      dismissUnknownTrack,
      captureOwnerSample,
      saveOwnerEnrollment,
      updatePersonDetails,
      deleteEnrolledPerson,
      purgeSceneOnly,
      dismissGreeting,
    }),
    [
      authValid,
      externalCameraActive,
      attachExternalCamera,
      attachVideoElement,
      recheckTracks,
      camera.cameraState,
      camera.stream,
      cancelPersonalDataVerification,
      captureOwnerSample,
      capturePersonSample,
      clearPendingSensitiveQuery,
      confirmPersonalDataVerification,
      debugScores,
      deleteEnrolledPerson,
      dismissGreeting,
      dismissUnknownTrack,
      dismissedUnknownTrackIds,
      enrollUnknownPerson,
      greetings,
      incompatibleProfileCount,
      lastLearnedEvent,
      lockOwnerSettings,
      modelHealth,
      ownerEditAuthorized,
      ownerProfile,
      ownerSessionUnlocked,
      ownerVer.verification,
      pendingSensitiveQuery,
      personalDataPromptOpen,
      personalDataUnlocked,
      privacy,
      publicPeople,
      purgeSceneOnly,
      purging,
      requestPersonalDataVerification,
      retryVision,
      saveOwnerEnrollment,
      savePersonEnrollment,
      scene.events,
      scene.latestSummary,
      scene.snapshots,
      sessionLearnedTotal,
      startCameraWithConsent,
      stopCameraAndPurge,
      stopCameraOnly,
      storageError,
      storageHydrated,
      storageStatus,
      tracks,
      updatePersonDetails,
      userId,
    ],
  );

  return <VisionContext.Provider value={value}>{children}</VisionContext.Provider>;
}

export function useVisionContext(): VisionContextValue {
  const ctx = useContext(VisionContext);
  if (!ctx) {
    throw new Error("useVisionContext must be used inside a <VisionProvider>.");
  }
  return ctx;
}

export function useOptionalVisionContext(): VisionContextValue | null {
  return useContext(VisionContext);
}
