import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/integrations/firebase/auth-middleware";
import { runBuddy, runVoiceTurn, friendlyError, transcribeVoiceAudio } from "./buddy.server";
import { firestoreIdSchema } from "./firestore-types";
import { matchesWakePhrase } from "./wake-word";

const attachmentSchema = z
  .object({
    name: z.string().min(1).max(200),
    mimeType: z.string().min(1).max(120),
    dataBase64: z.string().max(6_000_000).optional(),
    textContent: z.string().max(60_000).optional(),
  })
  .optional();

export const sendToBuddy = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) =>
    z
      .object({
        text: z.string().trim().min(1).max(16000),
        tz: z.string().max(80).default("UTC"),
        topicId: z
          .string()
          .nullable()
          .optional()
          .transform((v) => (v && firestoreIdSchema.safeParse(v).success ? v : null)),
        attachment: attachmentSchema,
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const viewerEmail =
      typeof context.claims?.email === "string" ? context.claims.email : undefined;
    try {
      return {
        ok: true as const,
        ...(await runBuddy(
          context.db,
          context.userId,
          data.text,
          data.tz,
          data.topicId ?? null,
          data.attachment,
          {
            viewerEmail,
          },
        )),
      };
    } catch (e) {
      return { ok: false as const, error: friendlyError(e) };
    }
  });

export const sendVoiceTurn = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) =>
    z
      .object({
        audioBase64: z.string().min(44).max(2_200_000),
        tz: z.string().max(80),
        topicId: z
          .string()
          .nullable()
          .transform((v) => (v && firestoreIdSchema.safeParse(v).success ? v : null)),
        imageBase64: z.string().max(1_800_000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const viewerEmail =
      typeof context.claims?.email === "string" ? context.claims.email : undefined;
    try {
      return {
        ok: true as const,
        ...(await runVoiceTurn(
          context.db,
          context.userId,
          data.audioBase64,
          data.tz,
          data.topicId,
          data.imageBase64,
          viewerEmail,
        )),
      };
    } catch (e) {
      return { ok: false as const, error: friendlyError(e) };
    }
  });

export const transcribeSpeechAudio = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) =>
    z
      .object({
        audioBase64: z.string().min(44).max(2_200_000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      const transcript = await transcribeVoiceAudio(data.audioBase64);
      return { ok: true as const, transcript };
    } catch (e) {
      return { ok: false as const, error: friendlyError(e), transcript: "" };
    }
  });

export const detectWakeWordAudio = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) =>
    z
      .object({
        audioBase64: z.string().min(44).max(1_400_000),
        wakePhrase: z.string().max(60).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      const transcript = await transcribeVoiceAudio(
        data.audioBase64,
        "Transcribe ONLY the exact words clearly spoken in this audio clip, verbatim, in plain text. Do NOT guess, complete, or assume any wake phrase or greeting. Return an empty string if the audio is silence, background noise, music, mumbling, or unclear.",
      );
      return {
        ok: true as const,
        transcript,
        matched: matchesWakePhrase(transcript, data.wakePhrase),
      };
    } catch {
      return { ok: false as const, transcript: "", matched: false };
    }
  });
