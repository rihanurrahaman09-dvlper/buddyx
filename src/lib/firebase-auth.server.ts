import { createVerify } from "node:crypto";
import firebaseAppletConfig from "../../firebase-applet-config.json";

const GOOGLE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const CLOCK_SKEW_SECONDS = 60;
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000;
const MIN_REFRESH_INTERVAL_MS = 30 * 1000;

export interface VerifiedFirebaseToken {
  uid: string;
  sub: string;
  iss: string;
  aud: string;
  exp: number;
  iat: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  firebase?: {
    sign_in_provider?: string;
    identities?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
  fetchedAt: number;
}

let certCache: CertCache | null = null;

function resolveFirebaseProjectId(): string {
  const fromApplet = firebaseAppletConfig.projectId?.trim();
  const fromProcess =
    typeof process !== "undefined"
      ? process.env["FIREBASE_PROJECT_ID"] || process.env["VITE_FIREBASE_PROJECT_ID"]
      : undefined;
  const fromVite = import.meta.env?.["VITE_FIREBASE_PROJECT_ID"];
  const candidate = (fromApplet || fromProcess || fromVite || "").trim();
  if (!candidate) {
    throw new Error(
      "Firebase project ID is missing on the server. Set FIREBASE_PROJECT_ID or VITE_FIREBASE_PROJECT_ID.",
    );
  }
  return candidate;
}

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + padding, "base64");
}

function parseMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_CACHE_TTL_MS;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match?.[1]) return DEFAULT_CACHE_TTL_MS;
  const seconds = Number.parseInt(match[1], 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CACHE_TTL_MS;
  return seconds * 1000;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (
    !forceRefresh &&
    certCache &&
    now < certCache.expiresAt &&
    Object.keys(certCache.certs).length > 0
  ) {
    return certCache.certs;
  }
  if (forceRefresh && certCache && now - certCache.fetchedAt < MIN_REFRESH_INTERVAL_MS) {
    return certCache.certs;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(GOOGLE_CERTS_URL, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Unable to fetch Google signing certificates (HTTP ${response.status}).`);
    }
    const certs = (await response.json()) as Record<string, string>;
    if (!certs || typeof certs !== "object" || Object.keys(certs).length === 0) {
      throw new Error("Google signing certificates response was empty.");
    }
    certCache = {
      certs,
      fetchedAt: now,
      expiresAt: now + parseMaxAgeMs(response.headers.get("cache-control")),
    };
    return certs;
  } finally {
    clearTimeout(timer);
  }
}

export function extractBearerToken(authorizationHeader: string | null | undefined): string | null {
  if (!authorizationHeader || !authorizationHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authorizationHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * Cryptographically verifies a Firebase ID token (RS256) against Google's official
 * Secure Token public X.509 certificates without requiring IAM or Admin service account keys.
 */
export async function verifyFirebaseIdToken(
  token: string,
  options: { projectId?: string; nowSeconds?: number; certsOverride?: Record<string, string> } = {},
): Promise<VerifiedFirebaseToken> {
  if (!token || typeof token !== "string") {
    throw new Error("Unauthorized: Missing Firebase ID token.");
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Unauthorized: Invalid Firebase ID token format.");
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  if (!headerSeg || !payloadSeg || !sigSeg) {
    throw new Error("Unauthorized: Malformed Firebase ID token.");
  }

  let header: { alg?: unknown; kid?: unknown; typ?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(decodeBase64UrlToBuffer(headerSeg).toString("utf8")) as {
      alg?: unknown;
      kid?: unknown;
      typ?: unknown;
    };
    payload = JSON.parse(decodeBase64UrlToBuffer(payloadSeg).toString("utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    throw new Error("Unauthorized: Unable to decode Firebase ID token.");
  }

  if (header.alg !== "RS256") {
    throw new Error("Unauthorized: Unsupported token signing algorithm.");
  }
  if (typeof header.kid !== "string" || header.kid.length === 0) {
    throw new Error("Unauthorized: Missing token key ID.");
  }

  const certs = options.certsOverride ?? (await fetchGooglePublicCerts(false));
  let certPem = certs[header.kid];
  if (!certPem && !options.certsOverride) {
    const refreshedCerts = await fetchGooglePublicCerts(true);
    certPem = refreshedCerts[header.kid];
  }
  if (!certPem) {
    throw new Error("Unauthorized: Unknown token signing key.");
  }

  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, decodeBase64UrlToBuffer(sigSeg));
  if (!signatureValid) {
    throw new Error("Unauthorized: Invalid Firebase ID token signature.");
  }

  const projectId = options.projectId?.trim() || resolveFirebaseProjectId();
  const nowSec = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  const exp = payload["exp"];
  const iat = payload["iat"];
  const authTime = payload["auth_time"];
  const aud = payload["aud"];
  const iss = payload["iss"];
  const sub = payload["sub"];

  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= nowSec) {
    throw new Error("Unauthorized: Firebase ID token has expired.");
  }
  if (typeof iat !== "number" || !Number.isFinite(iat) || iat > nowSec + CLOCK_SKEW_SECONDS) {
    throw new Error("Unauthorized: Invalid token issued-at time.");
  }
  if (
    authTime !== undefined &&
    (typeof authTime !== "number" ||
      !Number.isFinite(authTime) ||
      authTime > nowSec + CLOCK_SKEW_SECONDS)
  ) {
    throw new Error("Unauthorized: Invalid token auth time.");
  }
  if (aud !== projectId) {
    throw new Error("Unauthorized: Firebase ID token audience mismatch.");
  }
  if (iss !== expectedIssuer) {
    throw new Error("Unauthorized: Firebase ID token issuer mismatch.");
  }
  if (typeof sub !== "string" || sub.trim().length === 0 || sub.length > 128) {
    throw new Error("Unauthorized: Invalid Firebase ID token subject.");
  }

  return {
    ...payload,
    uid: sub,
    sub,
    iss,
    aud,
    exp,
    iat,
    ...(typeof authTime === "number" ? { auth_time: authTime } : {}),
    ...(typeof payload["email"] === "string" ? { email: payload["email"] } : {}),
    ...(typeof payload["email_verified"] === "boolean"
      ? { email_verified: payload["email_verified"] }
      : {}),
    ...(typeof payload["name"] === "string" ? { name: payload["name"] } : {}),
    ...(typeof payload["picture"] === "string" ? { picture: payload["picture"] } : {}),
  } as VerifiedFirebaseToken;
}
