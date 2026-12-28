import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth.server";
import {
  createFirestoreCompatClient,
  createFirestoreServerRepo,
} from "@/lib/firestore-repo.server";
import { createFirestoreServerClient } from "@/lib/firestore.server";

export const requireFirebaseAuth = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const request = getRequest();
    if (!request?.headers) {
      throw new Error("Unauthorized: No request headers available");
    }

    const token = extractBearerToken(request.headers.get("authorization"));
    if (!token) {
      throw new Error("Unauthorized: No authorization token provided");
    }

    const decoded = await verifyFirebaseIdToken(token);
    const firestore = createFirestoreServerClient({
      uid: decoded.uid,
      idToken: token,
    });
    const repo = createFirestoreServerRepo(firestore);
    const db = createFirestoreCompatClient(firestore);

    return next({
      context: {
        userId: decoded.uid,
        idToken: token,
        claims: decoded,
        firebaseUser: {
          uid: decoded.uid,
          email: decoded.email ?? null,
          emailVerified: Boolean(decoded.email_verified),
          name: decoded.name ?? null,
          picture: decoded.picture ?? null,
        },
        firestore,
        repo,
        db,
      },
    });
  },
);
