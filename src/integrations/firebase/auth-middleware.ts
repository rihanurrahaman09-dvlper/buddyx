import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth.server";
import { createFirestoreServerClient } from "@/lib/firestore.server";

function createUnauthenticatedSupabaseClient() {
  const unmigratedError = new Error(
    "This data repository is pending Stage 3 migration from Supabase to Firebase Firestore.",
  );
  const emptyQuery = {
    select: () => emptyQuery,
    insert: () => emptyQuery,
    upsert: () => emptyQuery,
    update: () => emptyQuery,
    delete: () => emptyQuery,
    eq: () => emptyQuery,
    neq: () => emptyQuery,
    in: () => emptyQuery,
    ilike: () => emptyQuery,
    gte: () => emptyQuery,
    lte: () => emptyQuery,
    order: () => emptyQuery,
    limit: () => emptyQuery,
    maybeSingle: async () => ({ data: null, error: unmigratedError }),
    single: async () => ({ data: null, error: unmigratedError }),
    then: (resolve: (val: { data: null; error: Error }) => unknown) =>
      Promise.resolve({ data: null, error: unmigratedError }).then(resolve),
  };
  return {
    auth: {
      getUser: async () => ({ data: { user: null }, error: unmigratedError }),
      getClaims: async () => ({ data: null, error: unmigratedError }),
    },
    from: () => emptyQuery,
  } as unknown as ReturnType<typeof createClient<Database>>;
}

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
        // Fail-closed placeholder retained temporarily until Stage 3B-3E migrate callers.
        // Never forwards a Supabase JWT or bypasses per-user authorization.
        supabase: createUnauthenticatedSupabaseClient(),
      },
    });
  },
);
