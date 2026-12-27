import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { getFirebaseAuth, isFirebaseConfigured } from "@/lib/firebase";
import { ensureUserProfile } from "@/lib/firebase-profile";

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

export function FirebaseAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !isFirebaseConfigured) {
      setUser(null);
      setAuthReady(true);
      setError(
        isFirebaseConfigured
          ? null
          : "Firebase is not configured. Add VITE_FIREBASE_* variables to your environment.",
      );
      return;
    }

    const auth = getFirebaseAuth();
    const syncedUids = new Set<string>();
    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser);
        setAuthReady(true);
        setError(null);
        if (nextUser && !syncedUids.has(nextUser.uid)) {
          syncedUids.add(nextUser.uid);
          void ensureUserProfile(nextUser);
        }
      },
      (err) => {
        setUser(null);
        setAuthReady(true);
        setError(err instanceof Error ? err.message : "Authentication listener failed.");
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
