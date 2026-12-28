import { z } from "zod";
import { extractBearerToken, verifyFirebaseIdToken } from "./firebase-auth.server";
import { createFirestoreCompatClient } from "./firestore-repo.server";
import { createFirestoreServerClient } from "./firestore.server";
import { firestoreIdSchema } from "./firestore-types";
import { friendlyError, runBuddy, type ChatAttachment } from "./buddy.server";

const chatBodySchema = z.object({
  text: z.string().trim().min(1).max(16000),
  tz: z.string().max(80).default("UTC"),
  topicId: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && firestoreIdSchema.safeParse(v).success ? v : null)),
  attachment: z
    .object({
      name: z.string().min(1).max(200),
      mimeType: z.string().min(1).max(120),
      dataBase64: z.string().max(6_000_000).optional(),
      textContent: z.string().max(60_000).optional(),
    })
    .optional(),
});

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function handleBuddyChatHttpRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
  }

  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) {
    return jsonResponse({ ok: false, error: "Please sign in again before chatting." }, 401);
  }

  let verified;
  try {
    verified = await verifyFirebaseIdToken(token);
  } catch {
    return jsonResponse({ ok: false, error: "Session expired — please sign in again." }, 401);
  }

  let body: z.infer<typeof chatBodySchema>;
  try {
    const raw = (await request.json()) as unknown;
    body = chatBodySchema.parse(raw);
  } catch {
    return jsonResponse({ ok: false, error: "Message format was invalid. Please try again." }, 400);
  }

  try {
    const attachment: ChatAttachment | undefined = body.attachment
      ? {
          name: body.attachment.name,
          mimeType: body.attachment.mimeType,
          ...(body.attachment.dataBase64 ? { dataBase64: body.attachment.dataBase64 } : {}),
          ...(body.attachment.textContent ? { textContent: body.attachment.textContent } : {}),
        }
      : undefined;

    const firestore = createFirestoreServerClient({
      uid: verified.uid,
      idToken: token,
    });
    const db = createFirestoreCompatClient(firestore);

    const result = await runBuddy(
      db,
      verified.uid,
      body.text,
      body.tz,
      body.topicId ?? null,
      attachment,
      {
        viewerEmail: verified.email ?? undefined,
      },
    );
    return jsonResponse({ ok: true, ...result }, 200);
  } catch (err) {
    return jsonResponse({ ok: false, error: friendlyError(err) }, 200);
  }
}
