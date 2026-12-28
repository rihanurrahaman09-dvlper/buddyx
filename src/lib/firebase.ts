import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { doc, getDocFromServer, getFirestore, type Firestore } from "firebase/firestore";
import firebaseAppletConfig from "../../firebase-applet-config.json";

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
  __buddyxConnectionTested__?: boolean;
}

const firebaseGlobal = globalThis as typeof globalThis & BuddyxFirebaseGlobal;

const APPLET_FALLBACKS: Record<FirebaseEnvKey, string> = {
  VITE_FIREBASE_API_KEY: firebaseAppletConfig.apiKey || "",
  VITE_FIREBASE_AUTH_DOMAIN: firebaseAppletConfig.authDomain || "",
  VITE_FIREBASE_PROJECT_ID: firebaseAppletConfig.projectId || "",
  VITE_FIREBASE_STORAGE_BUCKET: firebaseAppletConfig.storageBucket || "",
  VITE_FIREBASE_MESSAGING_SENDER_ID: firebaseAppletConfig.messagingSenderId || "",
  VITE_FIREBASE_APP_ID: firebaseAppletConfig.appId || "",
};

function readRawEnv(key: string): string | undefined {
  const fromVite = (import.meta.env as Record<string, unknown> | undefined)?.[key];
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

function readEnvValue(key: FirebaseEnvKey): string | undefined {
  // Prefer the native provisioned firebase-applet-config.json when present; fall back to env vars.
  const fromApplet = APPLET_FALLBACKS[key];
  if (fromApplet && fromApplet.trim().length > 0) {
    return fromApplet.trim();
  }
  return readRawEnv(key);
}

export function resolveFirebaseDatabaseId(): string {
  const fromApplet = firebaseAppletConfig.firestoreDatabaseId?.trim();
  if (fromApplet) return fromApplet;
  return (
    readRawEnv("VITE_FIREBASE_DATABASE_ID") || readRawEnv("FIREBASE_DATABASE_ID") || "(default)"
  );
}

export const FIREBASE_DATABASE_ID: string = resolveFirebaseDatabaseId();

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
  const measurementId =
    firebaseAppletConfig.measurementId?.trim() || readRawEnv("VITE_FIREBASE_MEASUREMENT_ID");

  return {
    ...(apiKey ? { apiKey } : {}),
    ...(authDomain ? { authDomain } : {}),
    ...(projectId ? { projectId } : {}),
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    ...(appId ? { appId } : {}),
    ...(measurementId ? { measurementId } : {}),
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

async function testConnection(db: Firestore): Promise<void> {
  if (typeof window === "undefined" || firebaseGlobal.__buddyxConnectionTested__) return;
  firebaseGlobal.__buddyxConnectionTested__ = true;
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

export function getFirebaseDb(): Firestore {
  if (firebaseGlobal.__buddyxFirebaseDb__) {
    return firebaseGlobal.__buddyxFirebaseDb__;
  }
  // CRITICAL: always pass the explicit provisioned Firestore database ID.
  const dbInstance = getFirestore(getFirebaseApp(), resolveFirebaseDatabaseId());
  firebaseGlobal.__buddyxFirebaseDb__ = dbInstance;
  void testConnection(dbInstance);
  return dbInstance;
}

// Reusable singleton instances when all required config values are present.
// Auth is initialized strictly in browser contexts for SSR safety.
export const firebaseApp: FirebaseApp | null = isFirebaseConfigured ? getFirebaseApp() : null;
export const firebaseAuth: Auth | null =
  isFirebaseConfigured && typeof window !== "undefined" ? getFirebaseAuth() : null;
export const firebaseDb: Firestore | null = isFirebaseConfigured ? getFirebaseDb() : null;
