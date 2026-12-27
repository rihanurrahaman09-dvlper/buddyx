import { createServerFn } from "@tanstack/react-start";
import { Type, type Part } from "@google/genai";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getGeminiClient, isRateLimitError, withGeminiRetry } from "./gemini.server";
import { detectNewsRegion } from "./global-news";
import { resolvePlayableMedia } from "./media-search.server";
import { fetchLiveNews, fetchLiveWeather } from "./realtime.server";
import { buildRecapDigest } from "./routines";
import { buildLibraryRagInstruction } from "./study-sr";
import {
  buildStartupWelcomeMessage,
  getLocalDateInTimezone,
  getLocalHourInTimezone,
  inferRegionFromTimezone,
} from "./welcome";
import { defaultSettings, settingsSchema } from "./workspace";

const STANDARD_MODEL = "gemini-4-hydrogen";
const FALLBACK_MODEL = "gemini-3.1-flash-lite";

async function generateWithFallback(parts: Part[], systemInstruction: string) {
  const ai = getGeminiClient();
  const callModel = (model: string) =>
    withGeminiRetry(
      () =>
        ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: { systemInstruction },
        }),
      { maxRetries: 1, baseDelayMs: 650 },
    );

  try {
    return await callModel(STANDARD_MODEL);
  } catch (err) {
    if (isRateLimitError(err)) {
      return await callModel(FALLBACK_MODEL);
    }
    throw err;
  }
}

export const generateDailyRecap = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) =>
    z
      .object({
        tz: z.string().max(80).default("UTC"),
      })
      .parse(v ?? {}),
  )
  .handler(async ({ context }) => {
    const db = context.supabase;
    const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [wsRes, tasksRes, msgRes, cardRes, profRes] = await Promise.all([
      db.from("workspace_settings").select("settings").eq("user_id", context.userId).maybeSingle(),
      db
        .from("planner_tasks")
        .select("id,title,day,done,created_at")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(40),
      db
        .from("messages")
        .select("id,role,content,created_at")
        .eq("user_id", context.userId)
        .gte("created_at", sinceIso)
        .order("created_at", { ascending: false })
        .limit(35),
      db.from("flashcards").select("id,subject").eq("user_id", context.userId).limit(60),
      db.from("profiles").select("name,nickname").eq("id", context.userId).maybeSingle(),
    ]);

    const settings = settingsSchema.parse(wsRes.data?.settings ?? defaultSettings);
    const digest = buildRecapDigest({
      tasks: tasksRes.data ?? [],
      messages: msgRes.data ?? [],
      flashcardsCount: cardRes.data?.length ?? 0,
      srProgress: settings.srProgress,
      totalSessions: settings.focusStreak.totalSessions,
      currentStreak: settings.focusStreak.currentStreak,
    });

    const userName = profRes.data?.nickname || profRes.data?.name || "friend";
    let aiNarrative = "";
    let nextRecommendation =
      digest.weakFlashcards > 0
        ? `Review ${digest.weakFlashcards} weak flashcard(s) in Brain Voice Quiz.`
        : digest.pendingTitles[0]
          ? `Start a 25-minute Focus block on "${digest.pendingTitles[0]}".`
          : "Queue tomorrow's top priorities in Planner.";

    try {
      const ai = getGeminiClient();
      const prompt = `Summarize the last 24 hours for ${userName} warmly in 2-3 short sentences + 1 concrete next action.
Stats: completed ${digest.tasksCompleted} of ${digest.tasksTotal} tasks (${digest.completedTitles.join("; ") || "none"}), pending (${digest.pendingTitles.slice(0, 3).join("; ") || "none"}), focus sessions=${digest.focusSessions}, streak=${digest.focusStreak} days, weak flashcards=${digest.weakFlashcards}, recent conversation topics=(${digest.chatHighlights.join(" | ") || "none"}).
Student profile: class=${settings.userInfo.className || "general"}, goals=${settings.userInfo.goals || "learning"}.`;

      const res = await withGeminiRetry(
        () =>
          ai.models.generateContent({
            model: FALLBACK_MODEL,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  narrative: { type: Type.STRING },
                  nextRecommendation: { type: Type.STRING },
                },
                required: ["narrative", "nextRecommendation"],
              },
            },
          }),
        { maxRetries: 1, baseDelayMs: 500 },
      );
      const parsed = JSON.parse((res.text ?? "{}").trim()) as {
        narrative?: string;
        nextRecommendation?: string;
      };
      if (parsed.narrative?.trim()) aiNarrative = parsed.narrative.trim();
      if (parsed.nextRecommendation?.trim()) {
        nextRecommendation = parsed.nextRecommendation.trim();
      }
    } catch {
      aiNarrative = `In the last 24 hours you completed ${digest.tasksCompleted} of ${digest.tasksTotal} tasks and logged ${digest.focusSessions} focus sessions across ${digest.recentMessagesCount} chat exchanges.`;
    }

    if (!aiNarrative) {
      aiNarrative = `You completed ${digest.tasksCompleted} of ${digest.tasksTotal} tasks in the last 24 hours and have ${digest.flashcardsTotal} flashcards ready to review.`;
    }

    return {
      digest,
      narrative: aiNarrative,
      nextRecommendation,
      generatedAt: new Date().toISOString(),
    };
  });

export const studyLibraryAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) =>
    z
      .object({
        itemId: z.string().uuid(),
        mode: z.enum(["summarize", "quiz", "ask"]),
        question: z.string().max(1000).optional(),
        saveFlashcards: z.boolean().default(true),
      })
      .parse(v),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const [itemRes, wsRes] = await Promise.all([
      db
        .from("library_items")
        .select("*")
        .eq("id", data.itemId)
        .eq("user_id", context.userId)
        .maybeSingle(),
      db.from("workspace_settings").select("settings").eq("user_id", context.userId).maybeSingle(),
    ]);
    if (itemRes.error || !itemRes.data) {
      throw new Error("Library document not found.");
    }
    const item = itemRes.data;
    const settings = settingsSchema.parse(wsRes.data?.settings ?? defaultSettings);
    const instruction = buildLibraryRagInstruction({
      title: item.title,
      mode: data.mode,
      ...(data.question ? { question: data.question } : {}),
      className: settings.userInfo.className,
      school: settings.userInfo.school,
      goals: settings.userInfo.goals,
    });

    const parts: Part[] = [{ text: instruction }];
    if (item.content?.trim()) {
      parts.push({ text: `\n\nDocument text:\n${item.content.slice(0, 60_000)}` });
    }
    if (item.url?.startsWith("data:application/pdf;base64,")) {
      const b64 = item.url.slice("data:application/pdf;base64,".length);
      parts.push({
        inlineData: {
          mimeType: "application/pdf",
          data: b64,
        },
      });
    } else if (item.url && !item.url.startsWith("data:")) {
      parts.push({ text: `\nDocument source URL: ${item.url}` });
    }

    if (data.mode === "quiz") {
      const ai = getGeminiClient();
      const quizSchema = {
        type: Type.OBJECT,
        properties: {
          overview: { type: Type.STRING },
          subject: { type: Type.STRING },
          cards: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question: { type: Type.STRING },
                answer: { type: Type.STRING },
              },
              required: ["question", "answer"],
            },
          },
        },
        required: ["overview", "subject", "cards"],
      };

      let res;
      try {
        res = await withGeminiRetry(() =>
          ai.models.generateContent({
            model: STANDARD_MODEL,
            contents: [{ role: "user", parts }],
            config: {
              systemInstruction:
                "You are BuddyX's study tutor. Ground quiz questions strictly in the provided library item.",
              responseMimeType: "application/json",
              responseSchema: quizSchema,
            },
          }),
        );
      } catch (err) {
        if (isRateLimitError(err)) {
          res = await ai.models.generateContent({
            model: FALLBACK_MODEL,
            contents: [{ role: "user", parts }],
            config: {
              responseMimeType: "application/json",
              responseSchema: quizSchema,
            },
          });
        } else {
          throw err;
        }
      }

      const parsed = z
        .object({
          overview: z.string(),
          subject: z.string(),
          cards: z
            .array(z.object({ question: z.string(), answer: z.string() }))
            .min(1)
            .max(8),
        })
        .parse(JSON.parse((res.text ?? "{}").trim()));

      const subject = parsed.subject.trim() || item.title.replace(/\.pdf$/i, "").slice(0, 60);
      if (data.saveFlashcards && parsed.cards.length > 0) {
        await db.from("flashcards").insert(
          parsed.cards.map((c) => ({
            user_id: context.userId,
            subject,
            question: c.question.slice(0, 500),
            answer: c.answer.slice(0, 800),
          })),
        );
      }

      return {
        mode: "quiz" as const,
        answer: parsed.overview,
        subject,
        cards: parsed.cards,
        savedCount: data.saveFlashcards ? parsed.cards.length : 0,
      };
    }

    const res = await generateWithFallback(
      parts,
      "You are BuddyX's personal study tutor. Be crisp, clear, voice-friendly, and tailor examples to the student's grade/goals.",
    );
    return {
      mode: data.mode,
      answer: (res.text ?? "").trim() || `Processed "${item.title}".`,
      subject: item.title,
      cards: [] as Array<{ question: string; answer: string }>,
      savedCount: 0,
    };
  });

export const analyzeVisionFrame = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) =>
    z
      .object({
        imageBase64: z.string().min(16).max(6_000_000),
        mimeType: z.string().min(3).max(80).default("image/jpeg"),
        prompt: z.string().max(1000).default("Explain clearly what is shown here step-by-step."),
        sourceLabel: z.enum(["camera", "screen"]).default("camera"),
      })
      .parse(v),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const { data: wsRow } = await db
      .from("workspace_settings")
      .select("settings")
      .eq("user_id", context.userId)
      .maybeSingle();
    const settings = settingsSchema.parse(wsRow?.settings ?? defaultSettings);
    const contextLine = settings.userInfo.className
      ? `Student level: ${settings.userInfo.className}.`
      : "";

    const res = await generateWithFallback(
      [
        {
          text: `${contextLine} Look at this ${data.sourceLabel} capture and answer: ${data.prompt}. Give clear steps suitable both to read and listen aloud.`,
        },
        {
          inlineData: {
            mimeType: data.mimeType,
            data: data.imageBase64,
          },
        },
      ],
      "You are BuddyX Vision Tutor. Explain math problems, diagrams, code, or screen content clearly and concisely.",
    );

    return {
      explanation: (res.text ?? "").trim() || "I inspected the frame, ask me a specific detail!",
    };
  });

export const buildDailyBriefing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) =>
    z
      .object({
        period: z.enum(["morning", "evening", "auto"]).default("auto"),
        location: z.string().max(100).default("Dhaka"),
        tz: z.string().max(80).default("UTC"),
        day: z.string().max(20).optional(),
      })
      .parse(v ?? {}),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const todayStr = data.day || getLocalDateInTimezone(data.tz);
    const hour = getLocalHourInTimezone(data.tz);
    const period =
      data.period === "auto" ? (hour >= 17 || hour < 4 ? "evening" : "morning") : data.period;

    const detectedBriefingRegion = detectNewsRegion(data.location || "Dhaka");
    const [tasksRes, remRes, profRes, wsRes, weather, news, musicUrl] = await Promise.all([
      db
        .from("planner_tasks")
        .select("id,title,done")
        .eq("user_id", context.userId)
        .eq("day", todayStr)
        .limit(12),
      db
        .from("reminders")
        .select("id,title,due_at")
        .eq("user_id", context.userId)
        .eq("done", false)
        .order("due_at")
        .limit(6),
      db.from("profiles").select("name,nickname").eq("id", context.userId).maybeSingle(),
      db.from("workspace_settings").select("settings").eq("user_id", context.userId).maybeSingle(),
      fetchLiveWeather(data.location || "Dhaka").catch(() => null),
      fetchLiveNews("top", 3, detectedBriefingRegion.code).catch(() => ({
        found: false,
        query: "top",
        headlines: [],
      })),
      resolvePlayableMedia(
        period === "morning"
          ? "morning chill lofi instrumental focus music"
          : "evening calm acoustic lofi",
        "",
        [],
        "music",
      ).catch(() => ""),
    ]);

    const settings = settingsSchema.parse(wsRes.data?.settings ?? defaultSettings);
    const preferredLanguage = settings.userInfo.preferredLanguage.trim() || "English";
    const name = profRes.data?.nickname || profRes.data?.name || "friend";
    const pendingTasks = (tasksRes.data ?? []).filter((t) => !t.done).map((t) => t.title);
    const doneTasks = (tasksRes.data ?? []).filter((t) => t.done).map((t) => t.title);
    const upcomingAlarms = (remRes.data ?? []).map(
      (r) =>
        `${r.title} (${new Date(r.due_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})`,
    );

    const weatherLine =
      weather && "found" in weather && weather.found
        ? `${weather.location}: ${weather.temperatureC}°C, ${weather.condition}.`
        : "Weather feed unavailable right now.";
    const headlines = news.headlines.slice(0, 3).map((h) => h.title);

    let spokenScript = "";
    try {
      const langNote =
        preferredLanguage.toLowerCase() === "auto"
          ? "Write in natural English."
          : `Speak and write the entire briefing in ${preferredLanguage}.`;
      const res = await generateWithFallback(
        [
          {
            text: `Create a warm, natural 4-sentence ${period} spoken briefing for ${name}. ${langNote}
Weather: ${weatherLine}
Tasks remaining today (${pendingTasks.length}): ${pendingTasks.slice(0, 4).join(", ") || "No pending tasks"}
Completed today: ${doneTasks.length}
Upcoming alarms: ${upcomingAlarms.slice(0, 3).join(", ") || "None"}
Top headlines: ${headlines.join(" | ") || "None"}
Keep it energetic for morning or calming for evening, easy for TTS to read aloud cleanly without markdown symbols.`,
          },
        ],
        "You are BuddyX delivering a crisp daily briefing script.",
      );
      spokenScript = (res.text ?? "").trim();
    } catch {
      // structured fallback below
    }

    if (!spokenScript) {
      spokenScript = `Good ${period}, ${name}! ${weatherLine} You have ${pendingTasks.length} task${pendingTasks.length === 1 ? "" : "s"} on today's planner${pendingTasks[0] ? `, starting with ${pendingTasks[0]}` : ""}. ${headlines[0] ? `Top news today: ${headlines[0]}.` : ""}`;
    }

    return {
      period,
      spokenScript,
      weatherSummary: weatherLine,
      pendingTasks,
      doneCount: doneTasks.length,
      upcomingAlarms,
      headlines,
      musicUrl,
      musicTitle: period === "morning" ? "Morning Lo-Fi Breeze" : "Evening Calm Lo-Fi",
    };
  });

export const getStartupWelcome = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) =>
    z
      .object({
        tz: z.string().max(80).default("UTC"),
      })
      .parse(v ?? {}),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const todayStr = getLocalDateInTimezone(data.tz);
    const region = inferRegionFromTimezone(data.tz);
    const newsQuery = region.countryQuery !== "world" ? region.countryQuery : "top";
    const detectedNewsRegion = detectNewsRegion(region.countryQuery, newsQuery);

    const [profRes, tasksRes, remRes, wsRes, newsRes] = await Promise.all([
      db.from("profiles").select("name,nickname").eq("id", context.userId).maybeSingle(),
      db
        .from("planner_tasks")
        .select("title,done,day")
        .eq("user_id", context.userId)
        .eq("day", todayStr)
        .eq("done", false)
        .order("created_at")
        .limit(4),
      db
        .from("reminders")
        .select("title,due_at")
        .eq("user_id", context.userId)
        .eq("done", false)
        .order("due_at")
        .limit(5),
      db.from("workspace_settings").select("settings").eq("user_id", context.userId).maybeSingle(),
      fetchLiveNews(newsQuery, 4, detectedNewsRegion.code).catch(() => ({
        found: false,
        query: newsQuery,
        headlines: [],
      })),
    ]);

    const name = profRes.data?.nickname || profRes.data?.name || "friend";
    const settings = settingsSchema.parse(wsRes.data?.settings ?? defaultSettings);
    const nextTask = tasksRes.data?.[0]?.title ?? null;

    const nowMs = Date.now();
    const soonThresholdMs = nowMs + 6 * 60 * 60 * 1000;
    const reminders = remRes.data ?? [];
    const nextAlarm = reminders.find((r) => new Date(r.due_at).getTime() >= nowMs) ?? reminders[0];

    let nextAlarmTime: string | null = null;
    if (nextAlarm?.due_at) {
      try {
        nextAlarmTime = new Date(nextAlarm.due_at).toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          timeZone: data.tz,
        });
      } catch {
        nextAlarmTime = new Date(nextAlarm.due_at).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        });
      }
    }

    const urgentItems: string[] = [];
    for (const r of reminders) {
      const dueMs = new Date(r.due_at).getTime();
      if (!Number.isFinite(dueMs)) continue;
      if (dueMs <= nowMs) {
        urgentItems.push(`${r.title} is overdue now`);
      } else if (dueMs <= soonThresholdMs) {
        let timeLabel = "";
        try {
          timeLabel = new Date(dueMs).toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            timeZone: data.tz,
          });
        } catch {
          timeLabel = "";
        }
        urgentItems.push(`${r.title}${timeLabel ? ` at ${timeLabel}` : " soon"}`);
      }
    }

    const doItems: string[] = [];
    if (nextTask) {
      doItems.push(`focus first on ${nextTask}`);
    }
    const positiveAdvice = settings.aiCalibration.adviceNotes.find(
      (n) => !/\b(don'?t|never|avoid|stop|skip)\b/i.test(n),
    );
    if (positiveAdvice) {
      doItems.push(positiveAdvice);
    } else if (settings.userInfo.goals.trim()) {
      doItems.push(`keep moving toward ${settings.userInfo.goals.trim()}`);
    }

    const dontItems: string[] = [];
    const repeatedSnoozes = Object.entries(settings.taskSnoozeCounts)
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1]);
    if (repeatedSnoozes[0]) {
      dontItems.push(`don't keep postponing ${repeatedSnoozes[0][0]}`);
    }
    const negativeAdvice = settings.aiCalibration.adviceNotes.find((n) =>
      /\b(don'?t|never|avoid|stop|skip)\b/i.test(n),
    );
    if (negativeAdvice) {
      dontItems.push(negativeAdvice);
    } else if (urgentItems.length > 0 && dontItems.length === 0) {
      dontItems.push("don't miss your urgent reminders today");
    }

    const newsCandidates = newsRes.headlines.map((h) => ({
      title: h.title,
      source: h.source,
      link: h.link,
    }));

    const baseWelcome = buildStartupWelcomeMessage({
      name,
      tz: data.tz,
      nextTask,
      nextAlarmTitle: nextAlarm?.title ?? null,
      nextAlarmTime,
      headline: newsCandidates[0]?.title ?? null,
    });

    return {
      ...baseWelcome,
      name,
      todayDate: todayStr,
      preferredLanguage: settings.userInfo.preferredLanguage.trim() || "English",
      urgentItems: urgentItems.slice(0, 2),
      doItems: doItems.slice(0, 2),
      dontItems: dontItems.slice(0, 2),
      newsCandidates,
    };
  });
