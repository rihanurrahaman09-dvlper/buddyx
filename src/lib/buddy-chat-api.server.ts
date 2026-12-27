import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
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

function resolveSupabaseConfig() {
  const rawUrl =
    process.env["SUPABASE_URL"] ||
    process.env["VITE_SUPABASE_URL"] ||
    import.meta.env?.["VITE_SUPABASE_URL"];
  const rawKey =
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    import.meta.env?.["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    process.env["SUPABASE_PUBLISHABLE_KEY"];
  const url =
    rawUrl && !rawUrl.includes("lovable.cloud")
      ? rawUrl
      : "https://vgewvsifmenzgjklilib.supabase.co";
  const key =
    rawUrl && !rawUrl.includes("lovable.cloud") && rawKey
      ? rawKey
      : "sb_publishable_xzErg1NIVsxZInwJxz6xoQ_9QgZ-j60";
  return { url, key };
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

  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return jsonResponse({ ok: false, error: "Please sign in again before chatting." }, 401);
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.split(".").length !== 3) {
    return jsonResponse({ ok: false, error: "Invalid session token. Please sign in again." }, 401);
  }

  const { url, key } = resolveSupabaseConfig();
  const db = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("apikey", key);
        if (headers.get("Authorization") === `Bearer ${key}` && key.startsWith("sb_")) {
          headers.delete("Authorization");
        }
        return fetch(input, { ...init, headers });
      },
    },
  });

  const { data: userRes, error: authErr } = await db.auth.getUser(token);
  if (authErr || !userRes.user) {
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
      db,
      userRes.user.id,
      body.text,
      body.tz,
      body.topicId ?? null,
      attachment,
      {
        viewerEmail: userRes.user.email ?? undefined,
      },
    );
    return jsonResponse({ ok: true, ...result }, 200);
  } catch (err) {
    return jsonResponse({ ok: false, error: friendlyError(err) }, 200);
  }
}
