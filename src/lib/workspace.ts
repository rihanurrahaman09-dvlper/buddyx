import { z } from "zod";
import { addDays, addWeeks } from "date-fns";

export const themeMoodSchema = z.enum([
  "night",
  "dark",
  "deep",
  "light",
  "ocean",
  "sunset",
  "forest",
  "rose",
]);
export type ThemeMood = z.infer<typeof themeMoodSchema>;

export const botGenderSchema = z.enum(["neutral", "male", "female"]);
export type BotGender = z.infer<typeof botGenderSchema>;

export const robotStyleSchema = z.enum(["classic", "visor", "humanoid", "cyber"]);
export type RobotStyle = z.infer<typeof robotStyleSchema>;

export const robotColorSchema = z.enum(["auto", "cyan", "emerald", "amber", "violet", "rose"]);
export type RobotColor = z.infer<typeof robotColorSchema>;

export const avatarAccessorySchema = z.enum(["none", "headphones", "glasses", "halo", "crown"]);
export type AvatarAccessory = z.infer<typeof avatarAccessorySchema>;

export const avatarKindSchema = z.enum(["robot", "anime"]);
export type AvatarKind = z.infer<typeof avatarKindSchema>;

export const animeCharacterIdSchema = z.enum(["aiko", "hana", "rei", "ren", "kaito", "sora"]);
export type AnimeCharacterId = z.infer<typeof animeCharacterIdSchema>;

export const voiceTuningSchema = z.object({
  speed: z.number().min(0.75).max(1.35).default(1),
  pitchOffset: z.number().min(-0.25).max(0.25).default(0),
  warmth: z.number().int().min(0).max(100).default(50),
});
export type VoiceTuning = z.infer<typeof voiceTuningSchema>;

export const focusStreakSchema = z.object({
  totalSessions: z.number().int().min(0).default(0),
  currentStreak: z.number().int().min(0).default(0),
  lastFocusDate: z.string().max(20).default(""),
});
export type FocusStreak = z.infer<typeof focusStreakSchema>;

export const cardSrEntrySchema = z.object({
  intervalDays: z.number().min(0).default(1),
  ease: z.number().min(1.3).max(3.5).default(2.5),
  dueAt: z.string().default(""),
  lapses: z.number().int().min(0).default(0),
  reps: z.number().int().min(0).default(0),
});
export type CardSrEntry = z.infer<typeof cardSrEntrySchema>;

export const userInfoSchema = z.object({
  className: z.string().max(100).default(""),
  school: z.string().max(150).default(""),
  goals: z.string().max(400).default(""),
  preferredLanguage: z.string().max(60).default(""),
  onboardingDone: z.boolean().default(false),
});
export type UserInfo = z.infer<typeof userInfoSchema>;

export const aiCalibrationSchema = z.object({
  alarmLeadMinutes: z.number().int().min(0).max(120).default(0),
  adviceNotes: z.array(z.string().max(300)).max(25).default([]),
  universalRules: z.array(z.string().max(300)).max(25).default([]),
});
export type AiCalibration = z.infer<typeof aiCalibrationSchema>;

export const settingsSchema = z.object({
  theme: themeMoodSchema.default("dark"),
  side: z.enum(["left", "right"]).default("left"),
  panel: z
    .enum(["topics", "reminders", "memories", "library", "planner", "study", "settings"])
    .default("topics"),
  compact: z.boolean().default(false),
  avatar: z.boolean().default(true),
  playerSize: z.enum(["normal", "large"]).default("normal"),
  botGender: botGenderSchema.default("neutral"),
  avatarKind: avatarKindSchema.default("robot"),
  animeCharacterId: animeCharacterIdSchema.default("aiko"),
  robotStyle: robotStyleSchema.default("classic"),
  robotColor: robotColorSchema.default("auto"),
  avatarAccessory: avatarAccessorySchema.default("none"),
  customWakeWord: z.string().max(40).default("Hey BuddyX"),
  voiceTuning: voiceTuningSchema.default({
    speed: 1,
    pitchOffset: 0,
    warmth: 50,
  }),
  focusStreak: focusStreakSchema.default({
    totalSessions: 0,
    currentStreak: 0,
    lastFocusDate: "",
  }),
  focusAutoMusic: z.boolean().default(true),
  robotVolume: z.number().int().min(0).max(100).default(85),
  mediaVolume: z.number().int().min(0).max(100).default(85),
  srProgress: z.record(z.string(), cardSrEntrySchema).default({}),
  taskSnoozeCounts: z.record(z.string(), z.number().int().min(0)).default({}),
  userInfo: userInfoSchema.default({
    className: "",
    school: "",
    goals: "",
    preferredLanguage: "",
    onboardingDone: false,
  }),
  aiCalibration: aiCalibrationSchema.default({
    alarmLeadMinutes: 0,
    adviceNotes: [],
    universalRules: [],
  }),
  shortcuts: z
    .array(z.object({ label: z.string().min(1).max(30), prompt: z.string().min(1).max(300) }))
    .max(8)
    .default([]),
});

export type WorkspaceSettings = z.infer<typeof settingsSchema>;
export const defaultSettings = settingsSchema.parse({});

export const partialUserInfoSchema = z.object({
  className: z.string().max(100).optional(),
  school: z.string().max(150).optional(),
  goals: z.string().max(400).optional(),
  preferredLanguage: z.string().max(60).optional(),
  onboardingDone: z.boolean().optional(),
});

export const partialAiCalibrationSchema = z.object({
  alarmLeadMinutes: z.number().int().min(0).max(120).optional(),
  adviceNotes: z.array(z.string().max(300)).max(25).optional(),
  universalRules: z.array(z.string().max(300)).max(25).optional(),
});

export const partialVoiceTuningSchema = z.object({
  speed: z.number().min(0.75).max(1.35).optional(),
  pitchOffset: z.number().min(-0.25).max(0.25).optional(),
  warmth: z.number().int().min(0).max(100).optional(),
});

export const partialFocusStreakSchema = z.object({
  totalSessions: z.number().int().min(0).optional(),
  currentStreak: z.number().int().min(0).optional(),
  lastFocusDate: z.string().max(20).optional(),
});

export const partialSettingsSchema = z.object({
  theme: themeMoodSchema.optional(),
  side: z.enum(["left", "right"]).optional(),
  panel: z
    .enum(["topics", "reminders", "memories", "library", "planner", "study", "settings"])
    .optional(),
  compact: z.boolean().optional(),
  avatar: z.boolean().optional(),
  playerSize: z.enum(["normal", "large"]).optional(),
  botGender: botGenderSchema.optional(),
  avatarKind: avatarKindSchema.optional(),
  animeCharacterId: animeCharacterIdSchema.optional(),
  robotStyle: robotStyleSchema.optional(),
  robotColor: robotColorSchema.optional(),
  avatarAccessory: avatarAccessorySchema.optional(),
  customWakeWord: z.string().max(40).optional(),
  voiceTuning: partialVoiceTuningSchema.optional(),
  focusStreak: partialFocusStreakSchema.optional(),
  focusAutoMusic: z.boolean().optional(),
  robotVolume: z.number().int().min(0).max(100).optional(),
  mediaVolume: z.number().int().min(0).max(100).optional(),
  srProgress: z.record(z.string(), cardSrEntrySchema).optional(),
  taskSnoozeCounts: z.record(z.string(), z.number().int().min(0)).optional(),
  userInfo: partialUserInfoSchema.optional(),
  aiCalibration: partialAiCalibrationSchema.optional(),
  shortcuts: z
    .array(z.object({ label: z.string().min(1).max(30), prompt: z.string().min(1).max(300) }))
    .max(8)
    .optional(),
});

export type PartialWorkspaceSettings = z.infer<typeof partialSettingsSchema>;

export function mergeWorkspaceSettings(
  current: WorkspaceSettings,
  rawPatch: PartialWorkspaceSettings | Record<string, unknown>,
): WorkspaceSettings {
  const patch = partialSettingsSchema.parse(rawPatch);
  const nextRaw: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value === undefined ||
      key === "userInfo" ||
      key === "aiCalibration" ||
      key === "voiceTuning" ||
      key === "focusStreak" ||
      key === "srProgress" ||
      key === "taskSnoozeCounts"
    ) {
      continue;
    }
    nextRaw[key] = value;
  }
  const cleanUserInfo: Record<string, unknown> = { ...current.userInfo };
  if (patch.userInfo) {
    for (const [key, value] of Object.entries(patch.userInfo)) {
      if (value !== undefined) cleanUserInfo[key] = value;
    }
  }
  const cleanCalibration: Record<string, unknown> = { ...current.aiCalibration };
  if (patch.aiCalibration) {
    for (const [key, value] of Object.entries(patch.aiCalibration)) {
      if (value !== undefined) cleanCalibration[key] = value;
    }
  }
  const cleanVoiceTuning: Record<string, unknown> = { ...current.voiceTuning };
  if (patch.voiceTuning) {
    for (const [key, value] of Object.entries(patch.voiceTuning)) {
      if (value !== undefined) cleanVoiceTuning[key] = value;
    }
  }
  const cleanFocusStreak: Record<string, unknown> = { ...current.focusStreak };
  if (patch.focusStreak) {
    for (const [key, value] of Object.entries(patch.focusStreak)) {
      if (value !== undefined) cleanFocusStreak[key] = value;
    }
  }
  nextRaw["userInfo"] = cleanUserInfo;
  nextRaw["aiCalibration"] = cleanCalibration;
  nextRaw["voiceTuning"] = cleanVoiceTuning;
  nextRaw["focusStreak"] = cleanFocusStreak;
  if (patch.srProgress) {
    nextRaw["srProgress"] = { ...current.srProgress, ...patch.srProgress };
  }
  if (patch.taskSnoozeCounts) {
    nextRaw["taskSnoozeCounts"] = { ...current.taskSnoozeCounts, ...patch.taskSnoozeCounts };
  }
  return settingsSchema.parse(nextRaw);
}

export const recurrenceSchema = z.enum(["once", "daily", "weekly"]);
export const reminderSchema = z.object({
  title: z.string().min(1).max(300),
  due_at: z.iso.datetime({ offset: true }),
  recurrence: recurrenceSchema.default("once"),
});

export function nextReminder(due: string, recurrence: string, now = new Date()) {
  if (recurrence === "once") return null;
  const date = new Date(due);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid reminder date");
  let next = date;
  do {
    next = recurrence === "weekly" ? addWeeks(next, 1) : addDays(next, 1);
  } while (next <= now);
  return next.toISOString();
}

export function safeMediaUrl(value: string) {
  try {
    if (value.startsWith("data:")) {
      return /^data:(?:image|audio|video|application\/pdf)\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i.test(
        value,
      ) || /^data:application\/pdf;base64,[a-z0-9+/=]+$/i.test(value)
        ? value
        : "";
    }
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

export function youtubeId(value: string) {
  const safe = safeMediaUrl(value);
  if (!safe || safe.startsWith("data:")) return null;
  const url = new URL(safe);
  const host = url.hostname.replace(/^www\./, "");
  const id =
    host === "youtu.be"
      ? url.pathname.slice(1)
      : ["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)
        ? (url.searchParams.get("v") ?? url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)/)?.[1])
        : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export function snapshotVersions(versions: unknown, current: WorkspaceSettings) {
  const previous = z.array(settingsSchema).safeParse(versions);
  return [...(previous.success ? previous.data : []), current].slice(-20);
}

export type MemoryTag = "PERMANENT" | "ADVICE" | "CHAT_LEARNED" | "UNIVERSAL" | "GENERAL";

export function parseTaggedMemory(content: string): { tag: MemoryTag; text: string } {
  const match = content.match(/^\[(PERMANENT|ADVICE|CHAT_LEARNED|UNIVERSAL)\]\s*(.*)$/s);
  if (match && match[1]) {
    return { tag: match[1] as MemoryTag, text: match[2]?.trim() ?? "" };
  }
  return { tag: "GENERAL", text: content };
}

export function formatTaggedMemory(tag: MemoryTag, text: string): string {
  const clean = text.replace(/^\[(PERMANENT|ADVICE|CHAT_LEARNED|UNIVERSAL)\]\s*/i, "").trim();
  if (tag === "GENERAL") return clean;
  return `[${tag}] ${clean}`;
}

export type MediaControlCommand =
  "pause" | "resume" | "close" | "next" | "switch_to_audio" | "switch_to_video";

export type BuddyAction =
  | { kind: "reminder"; title: string; due_at: string; recurrence?: string }
  | { kind: "memory"; content: string; tag?: MemoryTag }
  | { kind: "media"; query: string; media: "video" | "music"; url?: string }
  | { kind: "media_control"; command: MediaControlCommand }
  | { kind: "like_media"; title: string; media: "video" | "music"; play_similar?: boolean }
  | {
      kind: "volume";
      level?: number;
      delta?: number;
      muted?: boolean;
      target?: "robot" | "media" | "all";
    }
  | { kind: "wake_mode" }
  | { kind: "briefing"; period: "morning" | "evening"; summary: string }
  | { kind: "profile"; message: string }
  | { kind: "file"; filename: string; content: string }
  | { kind: "workspace"; message: string }
  | { kind: "library"; title: string; folder: string }
  | { kind: "planner"; title: string }
  | { kind: "study"; subject: string }
  | {
      kind: "news";
      region: string;
      query: string;
      articles: Array<{
        title: string;
        link: string;
        source: string;
        pubDate: string;
        region?: string;
      }>;
    }
  | { kind: "vision"; target: "camera" | "screen"; action: "start" | "stop" }
  | {
      kind: "capture";
      target:
        | "screenshot"
        | "screen_recording"
        | "camera_recording"
        | "mic_recording"
        | "system_audio_recording";
      action: "take" | "start" | "stop";
    }
  | {
      kind: "app_control";
      menu: "planner" | "calendar" | "focus" | "files" | "brain" | "settings" | "capture";
      operation: string;
      payload?: Record<string, unknown>;
    }
  | {
      kind: "navigate";
      path:
        | "/chat"
        | "/games"
        | "/capture"
        | "/calendar"
        | "/focus"
        | "/planner"
        | "/files"
        | "/brain"
        | "/settings";
      label: string;
    }
  | { kind: "focus"; command: "start" | "pause" | "reset"; minutes?: number; task?: string }
  | { kind: "voice_control"; command: "start" | "stop" | "mute" | "unmute" | "sleep" }
  | { kind: "new_conversation" }
  | { kind: "topic_sync"; topicId: string; title?: string }
  | { kind: "deleted"; target: string };
