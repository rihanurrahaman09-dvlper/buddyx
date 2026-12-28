import { createServerFn } from "@tanstack/react-start";
import { ThinkingLevel, Type } from "@google/genai";
import { z } from "zod";
import { requireFirebaseAuth } from "@/integrations/firebase/auth-middleware";
import {
  cooldownDurationForError,
  getGeminiClient,
  isModelOnCooldown,
  markModelCooldown,
  withGeminiRetry,
  withTimeout,
} from "./gemini.server";
import { CHAT_FALLBACK_MODEL, CHAT_HIGH_MODEL, CHAT_LOW_MODEL } from "./model-routing";

const planResponseSchema = z.object({
  summary: z.string().optional().default("Schedule assembled for your day."),
  items: z
    .array(
      z.object({
        title: z.string().min(1).max(240),
        timeLabel: z.string().max(40).optional().default(""),
        dueAtIso: z.string().optional().default(""),
      }),
    )
    .min(1)
    .max(20),
});

export const assembleDaySchedule = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((value) =>
    z
      .object({
        works: z.string().min(1).max(3000),
        day: z.iso.date(),
        tz: z.string().max(80),
        createReminders: z.boolean().default(true),
      })
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    const { settings } = await context.repo.getWorkspaceSettingsDoc();
    const lead = settings.aiCalibration.alarmLeadMinutes;

    const ai = getGeminiClient();
    const prompt = `Organize the user's tasks/works below into a realistic, motivating ordered schedule for ${data.day} in timezone ${data.tz}.
Current time: ${new Date().toISOString()}.
User context: class=${settings.userInfo.className || "general"}, school=${settings.userInfo.school || ""}, goals=${settings.userInfo.goals || ""}.
Alarm calibration lead minutes: ${lead} (shift reminder ISO times ${lead} minutes earlier if > 0).
Return JSON matching the schema. Each item's title should be clear and include the suggested time window (e.g. "04:00 PM - 05:00 PM · Math revision"). Set dueAtIso as a valid ISO 8601 string with timezone offset for ${data.day} when a reminder makes sense (future time only if ${data.day} is today).
User's works:
${data.works}`;

    const schema = {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              timeLabel: { type: Type.STRING },
              dueAtIso: { type: Type.STRING },
            },
            required: ["title", "timeLabel", "dueAtIso"],
          },
        },
      },
      required: ["summary", "items"],
    };

    const runModel = async (model: string, useThinking: boolean) =>
      withGeminiRetry(
        () =>
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: schema,
              ...(useThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } } : {}),
            },
          }),
        { maxRetries: 1, baseDelayMs: 700 },
      );

    const plannerModels = [
      CHAT_HIGH_MODEL,
      CHAT_LOW_MODEL,
      CHAT_FALLBACK_MODEL,
      "gemini-4-hydrogen",
    ];
    const orderedModels = [
      ...plannerModels.filter((m) => !isModelOnCooldown(m)),
      ...plannerModels.filter((m) => isModelOnCooldown(m)),
    ];
    let response;
    let lastErr: unknown = null;
    for (const model of orderedModels) {
      try {
        response = await withTimeout(runModel(model, false), 16_000, `Planner ${model}`);
        break;
      } catch (err) {
        lastErr = err;
        markModelCooldown(model, cooldownDurationForError(err));
      }
    }
    if (!response) throw lastErr ?? new Error("Could not assemble schedule right now.");

    const parsed = planResponseSchema.parse(JSON.parse((response.text ?? "{}").trim()));
    const insertedTasks = await context.repo.createPlannerTasksBatch(
      parsed.items.map((item) => ({
        title: item.title,
        day: data.day,
      })),
    );

    let createdReminders = 0;
    if (data.createReminders) {
      const nowMs = Date.now();
      for (const item of parsed.items) {
        if (!item.dueAtIso) continue;
        const ts = new Date(item.dueAtIso).getTime();
        if (!Number.isFinite(ts) || ts <= nowMs) continue;
        try {
          await context.repo.createReminder({
            title: item.title,
            dueAtIso: new Date(ts).toISOString(),
            recurrence: "once",
          });
          createdReminders++;
        } catch {
          // continue creating remaining valid reminders
        }
      }
    }

    return {
      summary: parsed.summary,
      tasks: insertedTasks,
      remindersCreated: createdReminders,
    };
  });
