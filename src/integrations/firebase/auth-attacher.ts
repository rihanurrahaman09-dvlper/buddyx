import { createMiddleware } from "@tanstack/react-start";
import { getCurrentFirebaseIdToken } from "@/lib/firebase-auth";

// Registered globally in `src/start.ts` so browser RPC calls automatically attach
// the verified Firebase ID token in the Authorization header.
export const attachFirebaseAuth = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    const token = await getCurrentFirebaseIdToken();
    return next({
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  },
);
