import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

export const REQUIRED_FIREBASE_ENV_KEYS = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_STORAGE_BUCKET",
  "VITE_FIREBASE_MESSAGING_SENDER_ID",
  "VITE_FIREBASE_APP_ID",
] as const;

type FirebaseEnvKey = (typeof REQUIRED_FIREBASE_ENV_KEYS)[number];

interface BuddyxFirebaseGlobal {
  __buddyxFirebaseApp__?: FirebaseApp;
  __buddyxFirebaseAuth__?: Auth;
  __buddyxFirebaseDb__?: Firestore;
}

const firebaseGlobal = globalThis as typeof globalThis & BuddyxFirebaseGlobal;

function readEnvValue(key: FirebaseEnvKey): string | undefined {
  const fromVite = import.meta.env[key];
  if (typeof fromVite === "string" && fromVite.trim().length > 0) {
    return fromVite.trim();
  }
  if (typeof process !== "undefined" && process.env) {
    const fromProcess = process.env[key];
    if (typeof fromProcess === "string" && fromProcess.trim().length > 0) {
      return fromProcess.trim();
    }
  }
  return undefined;
}

export function getMissingFirebaseEnvVars(): FirebaseEnvKey[] {
  return REQUIRED_FIREBASE_ENV_KEYS.filter((key) => !readEnvValue(key));
}

export function readFirebaseConfig(): FirebaseOptions {
  const apiKey = readEnvValue("VITE_FIREBASE_API_KEY");
  const authDomain = readEnvValue("VITE_FIREBASE_AUTH_DOMAIN");
  const projectId = readEnvValue("VITE_FIREBASE_PROJECT_ID");
  const storageBucket = readEnvValue("VITE_FIREBASE_STORAGE_BUCKET");
  const messagingSenderId = readEnvValue("VITE_FIREBASE_MESSAGING_SENDER_ID");
  const appId = readEnvValue("VITE_FIREBASE_APP_ID");

  return {
    ...(apiKey ? { apiKey } : {}),
    ...(authDomain ? { authDomain } : {}),
    ...(projectId ? { projectId } : {}),
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    ...(appId ? { appId } : {}),
  };
}

export const firebaseConfig: FirebaseOptions = readFirebaseConfig();
export const missingFirebaseEnvVars: readonly FirebaseEnvKey[] = getMissingFirebaseEnvVars();
export const isFirebaseConfigured: boolean = missingFirebaseEnvVars.length === 0;

function assertConfigured(): void {
  const missing = getMissingFirebaseEnvVars();
  if (missing.length > 0) {
    throw new Error(
      `Firebase is not configured. Missing environment variable(s): ${missing.join(", ")}.`,
    );
  }
}

export function getFirebaseApp(): FirebaseApp {
  if (firebaseGlobal.__buddyxFirebaseApp__) {
    return firebaseGlobal.__buddyxFirebaseApp__;
  }
  if (getApps().length > 0) {
    const existing = getApp();
    firebaseGlobal.__buddyxFirebaseApp__ = existing;
    return existing;
  }
  assertConfigured();
  const app = initializeApp(readFirebaseConfig());
  firebaseGlobal.__buddyxFirebaseApp__ = app;
  return app;
}

export function getFirebaseAuth(): Auth {
  if (typeof window === "undefined") {
    throw new Error("Firebase Client Auth can only be initialized in the browser.");
  }
  if (firebaseGlobal.__buddyxFirebaseAuth__) {
    return firebaseGlobal.__buddyxFirebaseAuth__;
  }
  const authInstance = getAuth(getFirebaseApp());
  firebaseGlobal.__buddyxFirebaseAuth__ = authInstance;
  return authInstance;
}

export function getFirebaseDb(): Firestore {
  if (firebaseGlobal.__buddyxFirebaseDb__) {
    return firebaseGlobal.__buddyxFirebaseDb__;
  }
  const dbInstance = getFirestore(getFirebaseApp());
  firebaseGlobal.__buddyxFirebaseDb__ = dbInstance;
  return dbInstance;
}

// Reusable singleton instances when all required env vars are present.
// Auth is initialized strictly in browser contexts for SSR safety.
export const firebaseApp: FirebaseApp | null = isFirebaseConfigured ? getFirebaseApp() : null;
export const firebaseAuth: Auth | null =
  isFirebaseConfigured && typeof window !== "undefined" ? getFirebaseAuth() : null;
export const firebaseDb: Firestore | null = isFirebaseConfigured ? getFirebaseDb() : null;
