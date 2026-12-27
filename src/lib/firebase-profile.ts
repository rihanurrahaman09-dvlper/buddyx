import { doc, getDoc, serverTimestamp, setDoc, type Timestamp } from "firebase/firestore";
import type { User } from "firebase/auth";
import { getFirebaseAuth, getFirebaseDb, isFirebaseConfigured } from "./firebase";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const currentUser =
    typeof window !== "undefined" && isFirebaseConfigured ? getFirebaseAuth().currentUser : null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface UserProfileRecord {
  id: string;
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  nickname: string | null;
  photoURL: string | null;
  providers: string[];
  created_at: string;
  updated_at: string;
}

const MAX_NAME_LENGTH = 120;
const MAX_NICKNAME_LENGTH = 80;
const MAX_PHOTO_URL_LENGTH = 2048;
const MAX_PROVIDERS = 10;

function sanitizeText(value: string | null | undefined, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, maxLength);
  return trimmed.length > 0 ? trimmed : null;
}

function sanitizePhotoUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_PHOTO_URL_LENGTH) return null;
  return /^https:\/\/.+/i.test(trimmed) ? trimmed : null;
}

function extractProviders(user: User): string[] {
  return user.providerData
    .map((p) => p.providerId)
    .filter((id): id is string => typeof id === "string" && id.length > 0)
    .slice(0, MAX_PROVIDERS);
}

function timestampToIso(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.length > 0) return value;
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as Timestamp).toDate === "function"
  ) {
    try {
      return (value as Timestamp).toDate().toISOString();
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String((error as { code?: unknown }).code) : "";
  const message = error instanceof Error ? error.message : String(error);
  return code === "permission-denied" || /missing or insufficient permissions/i.test(message);
}

const warnedPermissionPaths = new Set<string>();

function warnMissingProfileRules(path: string, operationType: OperationType): void {
  const key = `${operationType}:${path}`;
  if (warnedPermissionPaths.has(key)) return;
  warnedPermissionPaths.add(key);
  console.warn(
    `[BuddyX Firestore] Permission denied for ${operationType} on "${path}". Falling back to Firebase Auth profile until /firestore.rules is published in Firebase Console (buddyx-e63c9 → Firestore Database → Rules).`,
  );
}

function profileFallbackFromUser(user: User): UserProfileRecord {
  const now = new Date().toISOString();
  const displayName = sanitizeText(user.displayName, MAX_NAME_LENGTH);
  const firstWord = displayName ? (displayName.split(/\s+/)[0] ?? displayName) : null;
  return {
    id: user.uid,
    uid: user.uid,
    email: user.email ?? null,
    emailVerified: user.emailVerified,
    name: displayName,
    nickname: sanitizeText(firstWord, MAX_NICKNAME_LENGTH),
    photoURL: user.photoURL ?? null,
    providers: user.providerData.map((p) => p.providerId).filter(Boolean),
    created_at: user.metadata.creationTime ?? now,
    updated_at: now,
  };
}

function assertOwnedProfile(uid: string): void {
  if (!uid || typeof uid !== "string") {
    throw new Error("A valid user ID is required to access a profile.");
  }
  const activeUid = getFirebaseAuth().currentUser?.uid;
  if (!activeUid || activeUid !== uid) {
    throw new Error("Unauthorized profile access: signed-in user does not match profile owner.");
  }
}

export async function ensureUserProfile(
  user: User,
  overrides: { name?: string | null; nickname?: string | null } = {},
): Promise<UserProfileRecord> {
  if (!isFirebaseConfigured || typeof window === "undefined") {
    return profileFallbackFromUser(user);
  }
  const db = getFirebaseDb();
  const path = `users/${user.uid}`;
  const ref = doc(db, "users", user.uid);
  const providers = extractProviders(user);
  const photoURL = sanitizePhotoUrl(user.photoURL);
  const nowIso = new Date().toISOString();

  let activeOp: OperationType = OperationType.GET;
  try {
    const snap = await getDoc(ref);
    const derivedName =
      sanitizeText(overrides.name, MAX_NAME_LENGTH) ??
      sanitizeText(user.displayName, MAX_NAME_LENGTH);
    const derivedNickname =
      sanitizeText(overrides.nickname, MAX_NICKNAME_LENGTH) ??
      (derivedName
        ? sanitizeText(derivedName.split(/\s+/)[0] ?? derivedName, MAX_NICKNAME_LENGTH)
        : null);

    if (!snap.exists()) {
      activeOp = OperationType.CREATE;
      // Never write trusted auth/authz properties (such as emailVerified) from the client.
      const payload = {
        uid: user.uid,
        email: user.email ?? null,
        name: derivedName,
        nickname: derivedNickname,
        photoURL,
        providers,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      };
      await setDoc(ref, payload);
      return {
        id: user.uid,
        uid: user.uid,
        email: payload.email,
        emailVerified: user.emailVerified,
        name: payload.name,
        nickname: payload.nickname,
        photoURL: payload.photoURL,
        providers,
        created_at: nowIso,
        updated_at: nowIso,
      };
    }

    const existing = snap.data() as Record<string, unknown>;
    const existingName = typeof existing["name"] === "string" ? existing["name"] : null;
    const existingNickname = typeof existing["nickname"] === "string" ? existing["nickname"] : null;
    const nextName = sanitizeText(overrides.name, MAX_NAME_LENGTH) ?? existingName ?? derivedName;
    const nextNickname =
      sanitizeText(overrides.nickname, MAX_NICKNAME_LENGTH) ?? existingNickname ?? derivedNickname;

    activeOp = OperationType.UPDATE;
    await setDoc(
      ref,
      {
        uid: user.uid,
        email: user.email ?? null,
        name: nextName,
        nickname: nextNickname,
        photoURL,
        providers,
        updatedAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      },
      { merge: true },
    );

    return {
      id: user.uid,
      uid: user.uid,
      email: user.email ?? null,
      emailVerified: user.emailVerified,
      name: nextName,
      nickname: nextNickname,
      photoURL,
      providers,
      created_at: timestampToIso(existing["createdAt"], user.metadata.creationTime ?? nowIso),
      updated_at: nowIso,
    };
  } catch (error) {
    // Do not lock the user out of sign-in when Firestore rules are not deployed yet.
    if (isPermissionDeniedError(error)) {
      warnMissingProfileRules(path, activeOp);
      return profileFallbackFromUser(user);
    }
    try {
      handleFirestoreError(error, activeOp, path);
    } catch {
      return profileFallbackFromUser(user);
    }
  }
}

export async function getUserProfile(uid: string): Promise<UserProfileRecord | null> {
  if (!isFirebaseConfigured || typeof window === "undefined") return null;
  assertOwnedProfile(uid);
  const currentUser = getFirebaseAuth().currentUser;
  if (!currentUser) return null;

  const db = getFirebaseDb();
  const path = `users/${uid}`;
  const ref = doc(db, "users", uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return profileFallbackFromUser(currentUser);
    }
    const data = snap.data() as Record<string, unknown>;
    const nowIso = new Date().toISOString();
    return {
      id: uid,
      uid,
      // Always trust identity claims from Firebase Auth rather than mutable Firestore fields.
      email: currentUser.email ?? null,
      emailVerified: currentUser.emailVerified,
      name: typeof data["name"] === "string" ? data["name"] : (currentUser.displayName ?? null),
      nickname: typeof data["nickname"] === "string" ? data["nickname"] : null,
      photoURL:
        sanitizePhotoUrl(typeof data["photoURL"] === "string" ? data["photoURL"] : null) ??
        sanitizePhotoUrl(currentUser.photoURL),
      providers: Array.isArray(data["providers"])
        ? data["providers"]
            .filter((p): p is string => typeof p === "string")
            .slice(0, MAX_PROVIDERS)
        : extractProviders(currentUser),
      created_at: timestampToIso(data["createdAt"], currentUser.metadata.creationTime ?? nowIso),
      updated_at: timestampToIso(data["updatedAt"], nowIso),
    };
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      warnMissingProfileRules(path, OperationType.GET);
      return profileFallbackFromUser(currentUser);
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateUserProfile(
  uid: string,
  patch: { name?: string | null; nickname?: string | null },
): Promise<void> {
  assertOwnedProfile(uid);
  const db = getFirebaseDb();
  const path = `users/${uid}`;
  const ref = doc(db, "users", uid);
  const nextName = patch.name !== undefined ? sanitizeText(patch.name, MAX_NAME_LENGTH) : undefined;
  const nextNickname =
    patch.nickname !== undefined ? sanitizeText(patch.nickname, MAX_NICKNAME_LENGTH) : undefined;

  try {
    await setDoc(
      ref,
      {
        uid,
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(nextNickname !== undefined ? { nickname: nextNickname } : {}),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      warnMissingProfileRules(path, OperationType.UPDATE);
      throw new Error(
        "Missing Firestore permissions to save your profile. Publish /firestore.rules in Firebase Console (buddyx-e63c9 → Firestore Database → Rules).",
      );
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
