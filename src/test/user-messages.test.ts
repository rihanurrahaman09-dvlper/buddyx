import { describe, expect, it } from "vitest";
import {
  isTechnicalErrorText,
  redactSecretsForLog,
  sanitizeUserErrorMessage,
} from "@/lib/user-messages";

describe("safe-error", () => {
  it("strips raw JSON payloads containing Firestore or auth internals", () => {
    const raw = JSON.stringify({
      error: "Missing or insufficient permissions.",
      operationType: "update",
      path: "users/abc123",
      authInfo: { userId: "abc123", email: "user@example.com" },
    });

    expect(isTechnicalErrorText(raw)).toBe(true);
    const cleaned = sanitizeUserErrorMessage(raw, "Could not save profile.");
    expect(cleaned).toBe("Could not save profile.");
    expect(cleaned).not.toContain("abc123");
    expect(cleaned).not.toContain("operationType");
  });

  it("hides environment variable names, rules paths, and secret hints", () => {
    expect(
      sanitizeUserErrorMessage(
        "Firebase is not configured. Missing environment variable(s): VITE_FIREBASE_API_KEY.",
        "Sign-in is temporarily unavailable.",
      ),
    ).toBe("Sign-in is temporarily unavailable.");

    expect(
      sanitizeUserErrorMessage(
        "Missing Firestore permissions to save your profile. Publish /firestore.rules in Firebase Console (buddyx-e63c9 → Firestore Database → Rules).",
        "Could not save profile.",
      ),
    ).toBe(
      "You do not have permission to complete this action right now. Please refresh or sign in again.",
    );

    expect(
      sanitizeUserErrorMessage(
        "Gemini API key is not set yet. Check Settings > Secrets.",
        "Voice is unavailable.",
      ),
    ).toBe("Voice is unavailable.");
  });

  it("maps SDK and network errors to understandable user messages", () => {
    expect(sanitizeUserErrorMessage(new Error("TypeError: Failed to fetch"))).toBe(
      "Could not connect right now. Check your internet connection and try again.",
    );
    expect(
      sanitizeUserErrorMessage("Firebase: Error (auth/internal-error).", "Sign-in failed."),
    ).toBe("Sign-in failed.");
    expect(
      sanitizeUserErrorMessage("Firestore request failed with HTTP 500", "Could not load."),
    ).toBe("Could not load.");
    expect(
      sanitizeUserErrorMessage(
        new Error("Could not save encrypted face data: QuotaExceededError: disk full"),
      ),
    ).toBe("Browser storage is full. Free up some space and try again.");
  });

  it("preserves short, clean user-facing messages", () => {
    expect(sanitizeUserErrorMessage("Boom during render")).toBe("Boom during render");
    expect(sanitizeUserErrorMessage("String failure")).toBe("String failure");
    expect(sanitizeUserErrorMessage("File exceeds the 10 MB local storage limit.")).toBe(
      "File exceeds the 10 MB local storage limit.",
    );
  });

  it("redacts API keys, bearer tokens, and JWTs from server log strings", () => {
    const fakeKey = "AIza" + "0123456789abcdefghij1234";
    const fakeBearer = "Bearer " + "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature123";
    const logged = redactSecretsForLog(
      new Error(`Request failed for ${fakeKey} with ${fakeBearer}`),
    );
    expect(logged).not.toContain(fakeKey);
    expect(logged).not.toContain("signature123");
    expect(logged).toContain("[REDACTED]");
  });
});
