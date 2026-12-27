import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import { getFirebaseAuth, isFirebaseConfigured } from "./firebase";
import { ensureUserProfile } from "./firebase-profile";

let initialAuthPromise: Promise<User | null> | null = null;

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
      return "Sign-in window was closed before completing.";
    case "auth/popup-blocked":
      return "Please allow pop-ups in your browser to sign in with Google.";
    case "auth/cancelled-popup-request":
      return "Another sign-in popup is already open.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized for Firebase sign-in yet. Add it in Firebase Console → Authentication → Settings → Authorized domains.";
    case "auth/network-request-failed":
      return "Network error while contacting Firebase. Check your connection and try again.";
    case "auth/operation-not-allowed":
      return "This sign-in method is not enabled in Firebase Authentication.";
    default:
      return error instanceof Error && error.message
        ? error.message
        : "Authentication failed. Please try again.";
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

export async function signInWithGoogle(): Promise<User> {
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const credential = await signInWithPopup(auth, provider);
  await ensureUserProfile(credential.user);
  return credential.user;
}

export async function sendPasswordReset(email: string): Promise<void> {
  const auth = getFirebaseAuth();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutFirebase(): Promise<void> {
  if (typeof window === "undefined" || !isFirebaseConfigured) return;
  const auth = getFirebaseAuth();
  await signOut(auth);
}
