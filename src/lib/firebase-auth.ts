import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
  type UserCredential,
} from "firebase/auth";
import { getFirebaseAuth, isFirebaseConfigured } from "./firebase";
import { ensureUserProfile } from "./firebase-profile";
import { isElectronDesktopEnvironment, sanitizeInternalNextPath } from "./desktop-auth";
import { sanitizeUserErrorMessage } from "./user-messages";

let initialAuthPromise: Promise<User | null> | null = null;

export const WEB_GOOGLE_REDIRECT_PENDING_KEY = "buddyxbrain_web_google_redirect_pending";
export const WEB_GOOGLE_REDIRECT_TTL_MS = 10 * 60 * 1000;

export interface PendingWebGoogleRedirect {
  startedAt: number;
  nextPath: string;
}

export function isEmbeddedFrame(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function markPendingWebGoogleRedirect(nextPath?: string | null): void {
  if (typeof window === "undefined") return;
  const payload: PendingWebGoogleRedirect = {
    startedAt: Date.now(),
    nextPath: sanitizeInternalNextPath(nextPath, "/chat"),
  };
  try {
    window.sessionStorage.setItem(WEB_GOOGLE_REDIRECT_PENDING_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export function readPendingWebGoogleRedirect(nowMs = Date.now()): PendingWebGoogleRedirect | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(WEB_GOOGLE_REDIRECT_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingWebGoogleRedirect>;
    const startedAt = typeof parsed.startedAt === "number" ? parsed.startedAt : 0;
    if (!startedAt || nowMs - startedAt > WEB_GOOGLE_REDIRECT_TTL_MS) {
      window.sessionStorage.removeItem(WEB_GOOGLE_REDIRECT_PENDING_KEY);
      return null;
    }
    return {
      startedAt,
      nextPath: sanitizeInternalNextPath(parsed.nextPath, "/chat"),
    };
  } catch {
    return null;
  }
}

export function clearPendingWebGoogleRedirect(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(WEB_GOOGLE_REDIRECT_PENDING_KEY);
  } catch {
    // ignore storage errors
  }
}

export function resolveWebRedirectTargetPath(
  search: string,
  pendingRedirect: PendingWebGoogleRedirect | null = readPendingWebGoogleRedirect(),
  fallback = "/chat",
): string {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  const explicit = params.get("next") || params.get("redirect");
  if (explicit) {
    return sanitizeInternalNextPath(explicit, fallback);
  }
  if (pendingRedirect?.nextPath) {
    return sanitizeInternalNextPath(pendingRedirect.nextPath, fallback);
  }
  return sanitizeInternalNextPath(fallback, "/chat");
}

export interface GoogleSignInWithTokensResult {
  user: User;
  idToken: string | null;
  oauthAccessToken: string | null;
}

export function createGoogleAuthProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

export function extractGoogleOAuthTokens(credentialResult: UserCredential): {
  idToken: string | null;
  oauthAccessToken: string | null;
} {
  const oauthCredential = GoogleAuthProvider.credentialFromResult(credentialResult);
  return {
    idToken: oauthCredential?.idToken ?? null,
    oauthAccessToken: oauthCredential?.accessToken ?? null,
  };
}

export function getFriendlyFirebaseAuthError(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect email or password.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/weak-password":
      return "Password must be at least 6 characters long.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/popup-closed-by-user":
    case "auth/redirect-cancelled-by-user":
    case "auth/user-cancelled":
      return "Google sign-in was cancelled before completing.";
    case "auth/electron-popup-disallowed":
      return "Google sign-in opens in your default browser rather than an in-app popup. Please click Continue with Google.";
    case "auth/popup-blocked":
      return isElectronDesktopEnvironment()
        ? "Google sign-in opens in your default browser rather than an in-app popup. Please click Continue with Google."
        : "Please allow pop-ups in your browser to sign in with Google.";
    case "auth/cancelled-popup-request":
      return "Another sign-in popup is already open.";
    case "auth/redirect-operation-pending":
      return "A Google sign-in attempt is already in progress.";
    case "auth/web-storage-unsupported":
      return "Browser storage is disabled or blocked, so Google redirect sign-in cannot save your session.";
    case "auth/invalid-id-token":
    case "auth/user-token-expired":
    case "auth/credential-already-in-use":
      return "Your Google sign-in session expired or is no longer valid. Please sign in again.";
    case "auth/user-disabled":
      return "This account has been disabled.";
    case "auth/account-exists-with-different-credential":
      return "An account already exists with the same email using a different sign-in method.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized for Firebase sign-in yet. Add it in Firebase Console → Authentication → Settings → Authorized domains.";
    case "auth/network-request-failed":
      return "Network error while contacting Firebase. Check your connection and try again.";
    case "auth/timeout":
      return "Google sign-in timed out. Please try again.";
    case "auth/operation-not-allowed":
      return "This sign-in method is not enabled in Firebase Authentication.";
    default:
      return sanitizeUserErrorMessage(error, "Authentication failed. Please try again.");
  }
}

export function waitForFirebaseAuth(): Promise<User | null> {
  if (typeof window === "undefined" || !isFirebaseConfigured) {
    return Promise.resolve(null);
  }
  const auth = getFirebaseAuth();
  if (auth.currentUser) {
    return Promise.resolve(auth.currentUser);
  }
  if (typeof auth.authStateReady === "function") {
    return auth.authStateReady().then(() => auth.currentUser);
  }
  if (!initialAuthPromise) {
    initialAuthPromise = new Promise<User | null>((resolve) => {
      const unsubscribe = onAuthStateChanged(
        auth,
        (user) => {
          unsubscribe();
          initialAuthPromise = null;
          resolve(user);
        },
        () => {
          unsubscribe();
          initialAuthPromise = null;
          resolve(null);
        },
      );
    });
  }
  return initialAuthPromise;
}

export function getCurrentFirebaseUser(): User | null {
  if (typeof window === "undefined" || !isFirebaseConfigured) return null;
  return getFirebaseAuth().currentUser;
}

export async function getCurrentFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  if (typeof window === "undefined" || !isFirebaseConfigured) return null;
  const user = await waitForFirebaseAuth();
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const auth = getFirebaseAuth();
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  await ensureUserProfile(credential.user);
  return credential.user;
}

export async function signUpWithEmail(
  email: string,
  password: string,
  fullName: string,
): Promise<{ user: User; verificationEmailSent: boolean }> {
  const auth = getFirebaseAuth();
  const trimmedName = fullName.trim();
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (trimmedName) {
    await updateProfile(credential.user, { displayName: trimmedName }).catch(() => {});
  }
  let verificationEmailSent = false;
  try {
    await sendEmailVerification(credential.user);
    verificationEmailSent = true;
  } catch {
    verificationEmailSent = false;
  }
  await ensureUserProfile(credential.user, {
    name: trimmedName || credential.user.displayName,
  });
  return { user: credential.user, verificationEmailSent };
}

async function ensureProfileBounded(user: User, timeoutMs = 4000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      ensureUserProfile(user),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch {
    // Profile fallback stays available from Firebase Auth claims
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function assertPopupAllowedOutsideElectron(): void {
  if (isElectronDesktopEnvironment()) {
    throw Object.assign(new Error("Popup sign-in is disabled in BuddyX Desktop."), {
      code: "auth/electron-popup-disallowed",
    });
  }
}

export async function signInWithGoogle(): Promise<User> {
  assertPopupAllowedOutsideElectron();
  const auth = getFirebaseAuth();
  const credential = await signInWithPopup(auth, createGoogleAuthProvider());
  await ensureProfileBounded(credential.user);
  return credential.user;
}

export async function signInWithGoogleWithTokens(): Promise<GoogleSignInWithTokensResult> {
  assertPopupAllowedOutsideElectron();
  const auth = getFirebaseAuth();
  const credential = await signInWithPopup(auth, createGoogleAuthProvider());
  const { idToken, oauthAccessToken } = extractGoogleOAuthTokens(credential);
  await ensureProfileBounded(credential.user);
  return { user: credential.user, idToken, oauthAccessToken };
}

let redirectResultPromise: Promise<GoogleSignInWithTokensResult | null> | null = null;

export function resetGoogleRedirectResultCache(): void {
  redirectResultPromise = null;
}

export async function signInWithGoogleRedirect(): Promise<never> {
  redirectResultPromise = null;
  const auth = getFirebaseAuth();
  return signInWithRedirect(auth, createGoogleAuthProvider());
}

export async function completeGoogleRedirectSignIn(): Promise<GoogleSignInWithTokensResult | null> {
  if (typeof window === "undefined" || !isFirebaseConfigured) return null;
  if (!redirectResultPromise) {
    redirectResultPromise = (async () => {
      try {
        const auth = getFirebaseAuth();
        if (typeof auth.authStateReady === "function") {
          await auth.authStateReady();
        }
        const credential = await getRedirectResult(auth);
        if (!credential) {
          return null;
        }
        const { idToken, oauthAccessToken } = extractGoogleOAuthTokens(credential);
        await ensureProfileBounded(credential.user);
        return { user: credential.user, idToken, oauthAccessToken };
      } catch (error) {
        redirectResultPromise = null;
        throw error;
      }
    })();
  }
  return redirectResultPromise;
}

export async function ensureCurrentFirebaseUserProfile(user: User): Promise<void> {
  await ensureProfileBounded(user);
}

export async function signInWithGoogleCredential(tokens: {
  idToken?: string | null;
  accessToken?: string | null;
}): Promise<User> {
  const idToken = tokens.idToken?.trim() || null;
  const accessToken = tokens.accessToken?.trim() || null;
  if (!idToken && !accessToken) {
    throw new Error("Missing Google OAuth credential.");
  }
  const auth = getFirebaseAuth();
  const credential = GoogleAuthProvider.credential(idToken, accessToken);
  const result = await signInWithCredential(auth, credential);
  await ensureUserProfile(result.user);
  return result.user;
}

export async function sendPasswordReset(email: string): Promise<void> {
  const auth = getFirebaseAuth();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutFirebase(): Promise<void> {
  redirectResultPromise = null;
  clearPendingWebGoogleRedirect();
  if (typeof window === "undefined" || !isFirebaseConfigured) return;
  const auth = getFirebaseAuth();
  await signOut(auth);
}
