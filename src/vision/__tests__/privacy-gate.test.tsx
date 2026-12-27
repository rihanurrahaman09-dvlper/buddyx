import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { evaluatePrivacyPolicy } from "../privacy/privacyPolicy";
import { PrivacyGate } from "../privacy/PrivacyGate";
import { VisionContext, type VisionContextValue } from "../context/VisionContext";
import { VisionDashboard } from "../components/VisionDashboard";
import { HomeFaceRecognitionCard } from "../components/HomeFaceRecognitionCard";
import { PersonalDataVerificationBanner } from "../components/PersonalDataVerificationBanner";
import { WebFaceStorageAdapter } from "../adapters/WebFaceStorageAdapter";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    children,
    ...rest
  }: {
    to: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

function makeMockVisionContext(overrides: Partial<VisionContextValue> = {}): VisionContextValue {
  const privacy =
    overrides.privacy ??
    evaluatePrivacyPolicy({
      authenticatedSessionValid: true,
      cameraEnabled: false,
      cameraError: false,
      ownerPresent: false,
      ownerVerified: false,
      unknownPresent: false,
      nonOwnerPresent: false,
      uncertainPresent: false,
    });

  return {
    authenticatedSessionValid: true,
    userId: "user-1",
    cameraState: {
      status: "idle",
      consentGranted: false,
      error: null,
      deviceLabel: null,
      facingMode: "user",
      width: 0,
      height: 0,
    },
    cameraStream: null,
    modelHealth: { detector: "idle", landmarker: "idle", embedder: "idle" },
    storageStatus: new WebFaceStorageAdapter().getStorageStatus(),
    storageHydrated: true,
    storageError: null,
    lastLearnedEvent: null,
    sessionLearnedTotal: 0,
    tracks: [],
    people: [],
    incompatibleProfileCount: 0,
    ownerProfile: null,
    ownerVerification: {
      ownerEnrolled: false,
      ownerPresent: false,
      ownerVerified: false,
      consistentFrames: 0,
      requiredFrames: 3,
      lastVerifiedAt: null,
      lastSimilarity: null,
      livenessPassed: false,
      reason: "Not enrolled.",
    },
    ownerSessionUnlocked: false,
    ownerEditAuthorized: true,
    lockOwnerSettings: vi.fn(),
    personalDataUnlocked: false,
    personalDataPromptOpen: false,
    pendingSensitiveQuery: null,
    requestPersonalDataVerification: vi.fn(),
    cancelPersonalDataVerification: vi.fn(),
    confirmPersonalDataVerification: vi.fn(async () => true),
    clearPendingSensitiveQuery: vi.fn(() => null),
    privacy,
    greetings: [],
    sceneSnapshots: [],
    sceneEvents: [],
    sceneSummary: "",
    dismissedUnknownTrackIds: [],
    purging: false,
    debugScores: false,
    setDebugScores: vi.fn(),
    attachVideoElement: vi.fn(),
    startCameraWithConsent: vi.fn(async () => false),
    stopCameraOnly: vi.fn(),
    stopCameraAndPurge: vi.fn(async () => {}),
    retryVision: vi.fn(async () => false),
    capturePersonSample: vi.fn(async () => ({ ok: false })),
    savePersonEnrollment: vi.fn(async () => ({ ok: true })),
    enrollUnknownPerson: vi.fn(async () => ({ ok: true })),
    dismissUnknownTrack: vi.fn(),
    captureOwnerSample: vi.fn(async () => ({ ok: false })),
    saveOwnerEnrollment: vi.fn(async () => ({ ok: true })),
    updatePersonDetails: vi.fn(async () => true),
    deleteEnrolledPerson: vi.fn(async () => true),
    purgeSceneOnly: vi.fn(async () => {}),
    dismissGreeting: vi.fn(),
    ...overrides,
  };
}

describe("Privacy Gate policy (all 10 scenarios) & UI guarantees", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("evaluates all 10 required privacy combinations accurately", () => {
    // 1. Camera OFF + authenticated
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: false,
        cameraError: false,
        ownerPresent: false,
        ownerVerified: false,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: true, ruleApplied: "RULE_A_CAMERA_OFF" });

    // 2. Camera OFF + unauthenticated
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: false,
        cameraEnabled: false,
        cameraError: false,
        ownerPresent: false,
        ownerVerified: false,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: false, ruleApplied: "RULE_UNAUTHENTICATED" });

    // 3. Camera ON + no owner
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: false,
        ownerPresent: false,
        ownerVerified: false,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: false, ruleApplied: "RULE_G_OWNER_ABSENT" });

    // 4. Camera ON + Rihan only (verified)
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: false,
        ownerPresent: true,
        ownerVerified: true,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: true, ruleApplied: "RULE_C_VERIFIED_OWNER_ALONE" });

    // 5. Camera ON + Rihan + Unknown
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: false,
        ownerPresent: true,
        ownerVerified: true,
        unknownPresent: true,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: false, ruleApplied: "RULE_F_OWNER_AND_OTHER" });

    // 6. Camera ON + Rihan + Apu (non-owner)
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: false,
        ownerPresent: true,
        ownerVerified: true,
        unknownPresent: false,
        nonOwnerPresent: true,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: false, ruleApplied: "RULE_F_OWNER_AND_OTHER" });

    // 7. Camera ON + Unknown only
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: false,
        ownerPresent: false,
        ownerVerified: false,
        unknownPresent: true,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: false, ruleApplied: "RULE_D_UNKNOWN_PRESENT" });

    // 8. Camera ON + uncertain Rihan
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: false,
        ownerPresent: true,
        ownerVerified: false,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: true,
      }),
    ).toMatchObject({ sensitiveDataVisible: false, ruleApplied: "RULE_B_OWNER_UNVERIFIED" });

    // 9. Camera error during owner verification (fail-closed)
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: true,
        ownerPresent: true,
        ownerVerified: true,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: false, ruleApplied: "RULE_H_CAMERA_ERROR" });

    // 10. Owner leaves frame
    expect(
      evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: false,
        ownerPresent: false,
        ownerVerified: true,
        unknownPresent: false,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    ).toMatchObject({ sensitiveDataVisible: false, ruleApplied: "RULE_G_OWNER_ABSENT" });
  });

  it("completely unmounts sensitive children when PrivacyGate blocks access (no hidden DOM leak)", () => {
    const blockedCtx = makeMockVisionContext({
      privacy: evaluatePrivacyPolicy({
        authenticatedSessionValid: true,
        cameraEnabled: true,
        cameraError: false,
        ownerPresent: true,
        ownerVerified: true,
        unknownPresent: true,
        nonOwnerPresent: false,
        uncertainPresent: false,
      }),
    });

    render(
      <VisionContext.Provider value={blockedCtx}>
        <PrivacyGate title="Vault">
          <div data-testid="secret-node">TOP-SECRET-12345</div>
        </PrivacyGate>
      </VisionContext.Provider>,
    );

    expect(screen.queryByTestId("secret-node")).toBeNull();
    expect(screen.queryByText("TOP-SECRET-12345")).toBeNull();
    expect(screen.getByTestId("privacy-gate-mask")).toBeInTheDocument();
  });

  it("fails closed when PrivacyGate is rendered outside VisionProvider", () => {
    render(
      <PrivacyGate>
        <div data-testid="secret-node">SECRET-OUTSIDE</div>
      </PrivacyGate>,
    );
    expect(screen.queryByTestId("secret-node")).toBeNull();
    expect(screen.getByTestId("privacy-gate-mask")).toBeInTheDocument();
  });

  it("keeps camera OFF by default, shows unavailable fallback with Retry, and triggers Stop & Purge", async () => {
    const getUserMediaSpy = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: getUserMediaSpy },
      configurable: true,
    });

    const stopCameraAndPurge = vi.fn(async () => {});
    const retryVision = vi.fn(async () => false);

    const idleCtx = makeMockVisionContext({ stopCameraAndPurge, retryVision });
    const { rerender } = render(
      <VisionContext.Provider value={idleCtx}>
        <VisionDashboard />
      </VisionContext.Provider>,
    );

    expect(getUserMediaSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: /Camera is off/i })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("stop-purge-button"));
    expect(stopCameraAndPurge).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("confirm-purge-button"));
    await waitFor(() => expect(stopCameraAndPurge).toHaveBeenCalledTimes(1));

    const deniedCtx = makeMockVisionContext({
      cameraState: {
        status: "permission_denied",
        consentGranted: true,
        error: {
          code: "PERMISSION_DENIED",
          message: "Camera permission was denied by the browser.",
        },
        deviceLabel: null,
        facingMode: "unknown",
        width: 0,
        height: 0,
      },
      retryVision,
    });

    rerender(
      <VisionContext.Provider value={deniedCtx}>
        <VisionDashboard />
      </VisionContext.Provider>,
    );

    expect(screen.getByText(/Camera detection unavailable/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(retryVision).toHaveBeenCalledTimes(1));
  });

  it("locks VisionDashboard editing, adding, deleting, and purging behind owner verification with progress bar and Home Check link", () => {
    const lockedCtx = makeMockVisionContext({
      cameraState: {
        status: "active",
        consentGranted: true,
        error: null,
        deviceLabel: "Mock Cam",
        facingMode: "user",
        width: 640,
        height: 480,
      },
      ownerProfile: {
        personId: "p-rihan",
        name: "Rihan",
        relationship: "Owner",
        isOwner: true,
        genderHint: "unspecified",
        embeddingCount: 3,
        modelId: "opencv-sface-2021dec",
        modelVersion: "2.0.0-sface-5pt",
        enrolledAt: new Date().toISOString(),
        consentAt: new Date().toISOString(),
      },
      ownerVerification: {
        ownerEnrolled: true,
        ownerPresent: true,
        ownerVerified: false,
        consistentFrames: 2,
        requiredFrames: 3,
        lastVerifiedAt: null,
        lastSimilarity: 0.62,
        livenessPassed: true,
        reason: "Verifying...",
      },
      people: [
        {
          personId: "p-rihan",
          name: "Rihan",
          relationship: "Owner",
          isOwner: true,
          genderHint: "unspecified",
          embeddingCount: 3,
          modelId: "opencv-sface-2021dec",
          modelVersion: "2.0.0-sface-5pt",
          enrolledAt: new Date().toISOString(),
          consentAt: new Date().toISOString(),
        },
      ],
      ownerSessionUnlocked: false,
      ownerEditAuthorized: false,
    });

    render(
      <VisionContext.Provider value={lockedCtx}>
        <VisionDashboard />
      </VisionContext.Provider>,
    );

    expect(screen.getByTestId("owner-settings-lock")).toBeInTheDocument();
    expect(screen.getByText(/Owner Settings Locked/i)).toBeInTheDocument();
    expect(screen.getByText(/Verification progress/i)).toBeInTheDocument();
    expect(screen.getByText("2/3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Home Check/i })).toHaveAttribute("href", "/chat");
    expect(screen.queryByTestId("known-people-panel")).toBeNull();
    expect(screen.queryByTestId("owner-enrollment-panel")).toBeNull();
    expect(screen.queryByTestId("stop-purge-button")).toBeNull();
  });

  it("lets anyone check their face read-only on HomeFaceRecognitionCard and auto-opens preview on Start Camera", async () => {
    const startCameraWithConsent = vi.fn(async () => true);
    const homeCtx = makeMockVisionContext({
      ownerProfile: {
        personId: "p-rihan",
        name: "Rihan",
        relationship: "Owner",
        isOwner: true,
        genderHint: "unspecified",
        embeddingCount: 4,
        modelId: "opencv-sface-2021dec",
        modelVersion: "2.0.0-sface-5pt",
        enrolledAt: new Date().toISOString(),
        consentAt: new Date().toISOString(),
      },
      ownerSessionUnlocked: false,
      ownerEditAuthorized: false,
      startCameraWithConsent,
    });

    render(
      <VisionContext.Provider value={homeCtx}>
        <HomeFaceRecognitionCard />
      </VisionContext.Provider>,
    );

    expect(screen.getByTestId("home-face-recognition-card")).toBeInTheDocument();
    expect(screen.getByText(/Read-only check/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Owner Settings/i })).toHaveAttribute(
      "href",
      "/vision",
    );
    expect(screen.queryByRole("button", { name: /Delete|Purge|Add Person/i })).toBeNull();

    // Clicking Start Camera immediately reveals the preview AND starts the camera
    fireEvent.click(screen.getByRole("button", { name: /Start Camera/i }));
    await waitFor(() => expect(startCameraWithConsent).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("home-face-check-preview")).toBeInTheDocument();
  });

  it("disables Purge Data without authentication and locks VisionDashboard only when leaving /vision", () => {
    const lockOwnerSettings = vi.fn();
    const unauthCtx = makeMockVisionContext({
      authenticatedSessionValid: false,
      ownerEditAuthorized: false,
      lockOwnerSettings,
    });

    const { unmount } = render(
      <VisionContext.Provider value={unauthCtx}>
        <VisionDashboard />
      </VisionContext.Provider>,
    );

    expect(screen.getByTestId("stop-purge-button")).toBeDisabled();

    // Navigating away from /vision locks settings cleanly
    window.history.pushState({}, "", "/chat");
    unmount();
    expect(lockOwnerSettings).toHaveBeenCalledTimes(1);
    window.history.pushState({}, "", "/");
  });

  it("prompts for one-time face verification via PersonalDataVerificationBanner and opens camera on Okay, Verify", async () => {
    const confirmPersonalDataVerification = vi.fn(async () => true);
    const promptCtx = makeMockVisionContext({
      ownerProfile: {
        personId: "p-rihan",
        name: "Rihan",
        relationship: "Owner",
        isOwner: true,
        genderHint: "unspecified",
        embeddingCount: 4,
        modelId: "opencv-sface-2021dec",
        modelVersion: "2.0.0-sface-5pt",
        enrolledAt: new Date().toISOString(),
        consentAt: new Date().toISOString(),
      },
      personalDataUnlocked: false,
      personalDataPromptOpen: true,
      pendingSensitiveQuery: "what is my CA result?",
      confirmPersonalDataVerification,
    });

    const { rerender } = render(
      <VisionContext.Provider value={promptCtx}>
        <PersonalDataVerificationBanner />
      </VisionContext.Provider>,
    );

    expect(screen.getByTestId("personal-data-verify-banner")).toBeInTheDocument();
    expect(screen.getByText(/what is my CA result\?/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("okay-verify-button"));
    await waitFor(() => expect(confirmPersonalDataVerification).toHaveBeenCalledTimes(1));

    // Once unlocked for this login session, the banner stays completely hidden
    rerender(
      <VisionContext.Provider value={{ ...promptCtx, personalDataUnlocked: true }}>
        <PersonalDataVerificationBanner />
      </VisionContext.Provider>,
    );
    expect(screen.queryByTestId("personal-data-verify-banner")).toBeNull();
  });
});
