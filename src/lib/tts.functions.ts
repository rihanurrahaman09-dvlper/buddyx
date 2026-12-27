import { createServerFn } from "@tanstack/react-start";
import type { Part } from "@google/genai";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getGeminiTtsClient, withGeminiRetry } from "./gemini.server";
import { buildTtsStyleInstruction, clampVoiceTuning, liveVoiceNameForGender } from "./voice-tts";
import { botGenderSchema, partialVoiceTuningSchema, type BotGender } from "./workspace";

const PRIMARY_TTS_MODEL = "gemini-3.8-flash-lite-tts";
const SECONDARY_TTS_MODEL = "gemini-3.8-flash-tts";

function ttsVoiceForGender(gender: BotGender): "Puck" | "Kore" | "Zephyr" {
  if (gender === "female") return "Kore";
  const mapped = liveVoiceNameForGender(gender);
  return mapped === "Aoede" ? "Kore" : mapped;
}

export const synthesizeBuddySpeech = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) =>
    z
      .object({
        text: z.string().min(1).max(1600),
        gender: botGenderSchema.default("neutral"),
        tuning: partialVoiceTuningSchema.optional(),
        language: z.string().max(60).optional(),
      })
      .parse(v),
  )
  .handler(async ({ data }) => {
    const cleanText = data.text
      .replace(/[*#_`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanText) return { audioBase64: "", mimeType: "audio/wav" };

    const ttsAi = getGeminiTtsClient();
    const cleanTuning = clampVoiceTuning(data.tuning);
    const voiceName = ttsVoiceForGender(data.gender);
    const style = buildTtsStyleInstruction(data.gender, cleanTuning, data.language);

    const callModel = (model: string, withSpeechMetadata: boolean) => {
      const part = withSpeechMetadata
        ? ({
            text: cleanText,
            speechMetadata: { style },
          } as Part)
        : ({
            text: `${style} Read naturally: ${cleanText}`,
          } as Part);

      return withGeminiRetry(
        () =>
          ttsAi.models.generateContent({
            model,
            contents: [{ role: "user", parts: [part] }],
            config: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName,
                  },
                },
              },
            },
          }),
        { maxRetries: 1, baseDelayMs: 350 },
      );
    };

    const attempts: Array<{ model: string; meta: boolean }> = [
      { model: PRIMARY_TTS_MODEL, meta: true },
      { model: PRIMARY_TTS_MODEL, meta: false },
      { model: SECONDARY_TTS_MODEL, meta: true },
      { model: SECONDARY_TTS_MODEL, meta: false },
    ];

    for (const attempt of attempts) {
      try {
        const response = await callModel(attempt.model, attempt.meta);
        const part = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
        const audioBase64 = part?.inlineData?.data ?? "";
        if (audioBase64) {
          const mimeType = part?.inlineData?.mimeType || "audio/wav";
          return { audioBase64, mimeType };
        }
      } catch {
        // Try next voice/model configuration cleanly
      }
    }

    return { audioBase64: "", mimeType: "audio/wav" };
  });
