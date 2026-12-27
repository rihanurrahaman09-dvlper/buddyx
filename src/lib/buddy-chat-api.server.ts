import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { extractBearerToken, verifyFirebaseIdToken } from "./firebase-auth.server";
import { friendlyError, runBuddy, type ChatAttachment } from "./buddy.server";

const chatBodySchema = z.object({
  text: z.string().trim().min(1).max(16000),
  tz: z.string().max(80).default("UTC"),
  topicId: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null)),
  attachment: z
    .object({
      name: z.string().min(1).max(200),
      mimeType: z.string().min(1).max(120),
      dataBase64: z.string().max(6_000_000).optional(),
      textContent: z.string().max(60_000).optional(),
    })
    .optional(),
});

function createUnmigratedDbClient(): ReturnType<typeof createClient<Database>> {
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
    from: () => emptyQuery,
  } as unknown as ReturnType<typeof createClient<Database>>;
}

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

    const result = await runBuddy(
      createUnmigratedDbClient(),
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
