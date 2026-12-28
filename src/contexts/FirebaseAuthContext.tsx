import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { getFirebaseAuth, isFirebaseConfigured } from "@/lib/firebase";
import { ensureUserProfile } from "@/lib/firebase-profile";
import { sanitizeUserErrorMessage, redactSecretsForLog } from "@/lib/user-messages";

interface FirebaseAuthContextValue {
  user: User | null;
  authReady: boolean;
  error: string | null;
}

const FirebaseAuthContext = createContext<FirebaseAuthContextValue>({
  user: null,
  authReady: false,
  error: null,
});

export function FirebaseAuthProvider({
  children,
  onAuthUidChanged,
}: {
  children: ReactNode;
  onAuthUidChanged?: (uid: string | null) => void;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onAuthUidChangedRef = useRef(onAuthUidChanged);
  onAuthUidChangedRef.current = onAuthUidChanged;

  useEffect(() => {
    if (typeof window === "undefined" || !isFirebaseConfigured) {
      setUser(null);
      setAuthReady(true);
      setError(
        isFirebaseConfigured ? null : "Sign-in is temporarily unavailable. Please try again later.",
      );
      return;
    }

    const auth = getFirebaseAuth();
    const syncedUids = new Set<string>();
    let lastUid: string | null | undefined = undefined;
    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser);
        setAuthReady(true);
        setError(null);
        const nextUid = nextUser?.uid ?? null;
        if (lastUid === undefined) {
          lastUid = nextUid;
        } else if (nextUid !== lastUid) {
          lastUid = nextUid;
          onAuthUidChangedRef.current?.(nextUid);
        }
        if (nextUser && !syncedUids.has(nextUser.uid)) {
          syncedUids.add(nextUser.uid);
          void ensureUserProfile(nextUser);
        }
      },
      (err) => {
        setUser(null);
        setAuthReady(true);
        console.error("Firebase auth listener error:", redactSecretsForLog(err));
        setError(sanitizeUserErrorMessage(err, "Sign-in could not be verified right now."));
      },
    );

    return () => {
      unsubscribe();
    };
  }, []);

  return (
    <FirebaseAuthContext.Provider value={{ user, authReady, error }}>
      {children}
    </FirebaseAuthContext.Provider>
  );
}

export function useFirebaseAuth(): FirebaseAuthContextValue {
  return useContext(FirebaseAuthContext);
}
