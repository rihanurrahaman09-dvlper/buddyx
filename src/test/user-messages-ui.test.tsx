import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { handleFirestoreError, OperationType } from "@/lib/firebase-profile";
import { getFriendlyFirebaseAuthError } from "@/lib/firebase-auth";
import { friendlyError } from "@/lib/buddy.server";
import { RecognitionStatus } from "@/vision/components/RecognitionStatus";

function ThrowValue({ err }: { err: unknown }) {
  throw err;
}

describe("UI safe-error rendering verification", () => {
  afterEach(() => {
    cleanup();
  });

  it("never renders raw Firestore JSON, auth metadata, or env hints in ErrorBoundary", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let thrown: unknown;
    try {
      handleFirestoreError(
        new Error("Missing or insufficient permissions."),
        OperationType.UPDATE,
        "users/u-secret-uid",
      );
    } catch (e) {
      thrown = e;
    }

    render(
      <ErrorBoundary>
        <ThrowValue err={thrown} />
      </ErrorBoundary>,
    );

    const alertText = screen.getByRole("alert").textContent ?? "";
    expect(alertText).toContain("Could not complete that account action right now.");
    expect(alertText).not.toContain("u-secret-uid");
    expect(alertText).not.toContain("operationType");
    expect(alertText).not.toContain("authInfo");
    expect(alertText).not.toContain("PERMISSION_DENIED");
    spy.mockRestore();
  });

  it("masks env var names and secret hints from friendlyError and Vision RecognitionStatus", () => {
    const missingKeyMsg = friendlyError(
      new Error("GEMINI_API_KEY is missing from the server environment."),
    );
    expect(missingKeyMsg).not.toContain("GEMINI_API_KEY");
    expect(missingKeyMsg).not.toContain("secrets");

    const invalidKeyMsg = friendlyError(
      Object.assign(new Error("API_KEY_INVALID"), { status: 403 }),
    );
    expect(invalidKeyMsg).not.toContain("GEMINI_API_KEY");
    expect(invalidKeyMsg).not.toContain("API_KEY_INVALID");

    expect(
      getFriendlyFirebaseAuthError({
        code: "auth/internal-error",
        message: "Firebase: Error (auth/internal-error).",
      }),
    ).toBe("Authentication failed. Please try again.");

    render(
      <RecognitionStatus
        modelHealth={{
          detector: "unavailable",
          landmarker: "unavailable",
          embedder: "unavailable",
          detectorMessage: "TypeError: Failed to fetch https://cdn.example/wasm",
          embedderMessage: '{"error":"RESOURCE_EXHAUSTED","GEMINI_API_KEY":"leak"}',
        }}
        tracks={[]}
        ownerVerification={{
          ownerEnrolled: false,
          ownerVerified: false,
          consistentFrames: 0,
          requiredFrames: 3,
          lockedReason: null,
        }}
        greetings={[]}
        debugScores={false}
        onToggleDebug={vi.fn()}
        onClearGreetings={vi.fn()}
      />,
    );

    const statusText = document.body.textContent ?? "";
    expect(statusText).toContain("Could not connect right now.");
    expect(statusText).toContain("BuddyX is busy right now.");
    expect(statusText).not.toContain("GEMINI_API_KEY");
    expect(statusText).not.toContain("RESOURCE_EXHAUSTED");
    expect(statusText).not.toContain("TypeError");
  });
});
