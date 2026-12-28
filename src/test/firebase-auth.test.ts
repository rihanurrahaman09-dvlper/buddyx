import { createSign, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth.server";
import {
  clearPendingWebGoogleRedirect,
  getFriendlyFirebaseAuthError,
  markPendingWebGoogleRedirect,
  readPendingWebGoogleRedirect,
  resolveWebRedirectTargetPath,
  signInWithGoogle,
  signInWithGoogleWithTokens,
} from "@/lib/firebase-auth";

const TEST_PROJECT_ID = "buddyx-e63c9";
const TEST_KID = "test-kid-1";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const TEST_CERTS = { [TEST_KID]: publicKey };

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function signToken(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "RS256", kid: TEST_KID, typ: "JWT" },
  signingKey: string = privateKey,
): string {
  const headerPart = base64Url(JSON.stringify(header));
  const payloadPart = base64Url(JSON.stringify(payload));
  const signer = createSign("RSA-SHA256");
  signer.update(`${headerPart}.${payloadPart}`);
  signer.end();
  const sig = base64Url(signer.sign(signingKey));
  return `${headerPart}.${payloadPart}.${sig}`;
}

function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = 1_700_000_000;
  return {
    iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
    aud: TEST_PROJECT_ID,
    sub: "firebase-user-uid-123",
    iat: now - 30,
    exp: now + 3600,
    auth_time: now - 60,
    email: "user@example.com",
    email_verified: true,
    name: "Test User",
    ...overrides,
  };
}

describe("verifyFirebaseIdToken", () => {
  const nowSeconds = 1_700_000_000;

  it("extracts Bearer tokens strictly", () => {
    expect(extractBearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
    expect(extractBearerToken("Basic abc")).toBeNull();
    expect(extractBearerToken("Bearer   ")).toBeNull();
    expect(extractBearerToken(null)).toBeNull();
  });

  it("accepts a cryptographically valid Firebase ID token", async () => {
    const token = signToken(validPayload());
    const verified = await verifyFirebaseIdToken(token, {
      projectId: TEST_PROJECT_ID,
      nowSeconds,
      certsOverride: TEST_CERTS,
    });
    expect(verified.uid).toBe("firebase-user-uid-123");
    expect(verified.email).toBe("user@example.com");
    expect(verified.email_verified).toBe(true);
  });

  it("rejects malformed or missing tokens", async () => {
    await expect(
      verifyFirebaseIdToken("not-a-jwt", {
        projectId: TEST_PROJECT_ID,
        nowSeconds,
        certsOverride: TEST_CERTS,
      }),
    ).rejects.toThrow(/Invalid Firebase ID token format/);
  });

  it("rejects tampered payloads with invalid signature", async () => {
    const token = signToken(validPayload());
    const [h, , s] = token.split(".");
    const forgedPayload = base64Url(JSON.stringify(validPayload({ sub: "victim-uid" })));
    await expect(
      verifyFirebaseIdToken(`${h}.${forgedPayload}.${s}`, {
        projectId: TEST_PROJECT_ID,
        nowSeconds,
        certsOverride: TEST_CERTS,
      }),
    ).rejects.toThrow(/Invalid Firebase ID token signature/);
  });

  it("rejects expired tokens", async () => {
    const token = signToken(validPayload({ exp: nowSeconds - 5 }));
    await expect(
      verifyFirebaseIdToken(token, {
        projectId: TEST_PROJECT_ID,
        nowSeconds,
        certsOverride: TEST_CERTS,
      }),
    ).rejects.toThrow(/expired/);
  });

  it("rejects audience mismatch", async () => {
    const token = signToken(validPayload({ aud: "other-project" }));
    await expect(
      verifyFirebaseIdToken(token, {
        projectId: TEST_PROJECT_ID,
        nowSeconds,
        certsOverride: TEST_CERTS,
      }),
    ).rejects.toThrow(/audience mismatch/);
  });

  it("rejects issuer mismatch", async () => {
    const token = signToken(validPayload({ iss: "https://securetoken.google.com/other-project" }));
    await expect(
      verifyFirebaseIdToken(token, {
        projectId: TEST_PROJECT_ID,
        nowSeconds,
        certsOverride: TEST_CERTS,
      }),
    ).rejects.toThrow(/issuer mismatch/);
  });

  it("rejects unsupported signing algorithms", async () => {
    const token = signToken(validPayload(), { alg: "HS256", kid: TEST_KID });
    await expect(
      verifyFirebaseIdToken(token, {
        projectId: TEST_PROJECT_ID,
        nowSeconds,
        certsOverride: TEST_CERTS,
      }),
    ).rejects.toThrow(/Unsupported token signing algorithm/);
  });

  it("rejects empty sub claim", async () => {
    const token = signToken(validPayload({ sub: "   " }));
    await expect(
      verifyFirebaseIdToken(token, {
        projectId: TEST_PROJECT_ID,
        nowSeconds,
        certsOverride: TEST_CERTS,
      }),
    ).rejects.toThrow(/subject/);
  });

  it("maps Firebase Auth error codes to friendly messages", () => {
    expect(getFriendlyFirebaseAuthError({ code: "auth/invalid-credential" })).toMatch(
      /Incorrect email or password/,
    );
    expect(getFriendlyFirebaseAuthError({ code: "auth/email-already-in-use" })).toMatch(
      /already exists/,
    );
    expect(getFriendlyFirebaseAuthError({ code: "auth/unauthorized-domain" })).toMatch(
      /Authorized domains/,
    );
  });

  it("tracks pending web Google redirect state and safely resolves internal return paths", () => {
    clearPendingWebGoogleRedirect();
    expect(readPendingWebGoogleRedirect()).toBeNull();

    markPendingWebGoogleRedirect("/planner?view=today");
    const pending = readPendingWebGoogleRedirect();
    expect(pending?.nextPath).toBe("/planner?view=today");

    expect(resolveWebRedirectTargetPath("", pending)).toBe("/planner?view=today");
    expect(resolveWebRedirectTargetPath("?next=%2Fsettings", pending)).toBe("/settings");
    expect(resolveWebRedirectTargetPath("?next=//evil.example.com", pending)).toBe("/chat");
    expect(resolveWebRedirectTargetPath("?redirect=javascript:alert(1)", pending)).toBe("/chat");

    // Expired marker clears automatically without causing a redirect loop
    expect(readPendingWebGoogleRedirect(Date.now() + 11 * 60 * 1000)).toBeNull();
    clearPendingWebGoogleRedirect();
    expect(readPendingWebGoogleRedirect()).toBeNull();
  });

  it("blocks popup Google sign-in inside Electron and never surfaces allow pop-ups message", async () => {
    const win = window as unknown as { desktopBridge?: unknown };
    const previousBridge = win.desktopBridge;
    win.desktopBridge = { isDesktopApp: true };
    try {
      await expect(signInWithGoogle()).rejects.toMatchObject({
        code: "auth/electron-popup-disallowed",
      });
      await expect(signInWithGoogleWithTokens()).rejects.toMatchObject({
        code: "auth/electron-popup-disallowed",
      });

      const blockedMsg = getFriendlyFirebaseAuthError({ code: "auth/popup-blocked" });
      expect(blockedMsg).not.toMatch(/allow pop-ups/i);
      expect(blockedMsg).toMatch(/default browser/i);

      const disallowedMsg = getFriendlyFirebaseAuthError({
        code: "auth/electron-popup-disallowed",
      });
      expect(disallowedMsg).not.toMatch(/allow pop-ups/i);
      expect(disallowedMsg).toMatch(/default browser/i);
    } finally {
      if (previousBridge === undefined) {
        delete win.desktopBridge;
      } else {
        win.desktopBridge = previousBridge;
      }
    }
  });
});
