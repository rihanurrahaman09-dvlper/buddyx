import { verifyFirebaseIdToken } from "./firebase-auth.server";
import { createFirestoreCompatClient, type FirestoreCompatClient } from "./firestore-repo.server";
import { firestoreIdSchema } from "./firestore-types";
import { createFirestoreServerClient } from "./firestore.server";
import { getUniversalRules } from "./universal-knowledge.server";
import {
  parseTaggedMemory,
  defaultSettings,
  settingsSchema,
  type BotGender,
  type VoiceTuning,
} from "./workspace";

export type ActiveVoiceTurn = {
  role: "user" | "assistant";
  text: string;
  created_at?: string;
};

export type VoiceSessionAuth = {
  contextJson: string;
  db: FirestoreCompatClient;
  userId: string;
  userEmail: string;
  botGender: BotGender;
  voiceTuning: VoiceTuning;
  preferredLanguage: string;
  activeTopicId: string | null;
  activeTopicTitle: string | null;
  activeTopicHistory: ActiveVoiceTurn[];
  existingMemories: string[];
};

export async function authorizeVoiceSession(
  token: string,
  options: { topicId?: string | null } = {},
): Promise<VoiceSessionAuth> {
  if (!token || !token.trim()) {
    throw new Error("Please sign in again before starting voice.");
  }
  const verified = await verifyFirebaseIdToken(token);
  const userId = verified.uid;
  const userEmail = verified.email ?? "";
  const firestore = createFirestoreServerClient({
    uid: userId,
    idToken: token,
  });
  const db = createFirestoreCompatClient(firestore);

  const rawTopicId =
    typeof options.topicId === "string" && options.topicId.trim().length > 0
      ? options.topicId.trim()
      : null;
  const parsedTopicId = rawTopicId ? firestoreIdSchema.safeParse(rawTopicId) : null;
  const requestedTopicId = parsedTopicId?.success ? parsedTopicId.data : null;

  const [profile, memories, reminders, tasks, ws, recentMsgs, activeTopicRow, activeTopicMsgs] =
    await Promise.all([
      db.from("profiles").select("name,nickname").eq("id", userId).maybeSingle(),
      db
        .from("memories")
        .select("id,content")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(60),
      db
        .from("reminders")
        .select("id,title,due_at,recurrence")
        .eq("user_id", userId)
        .eq("done", false)
        .order("due_at")
        .limit(25),
      db
        .from("planner_tasks")
        .select("title,day,done")
        .eq("user_id", userId)
        .order("day", { ascending: false })
        .limit(30),
      db.from("workspace_settings").select("settings").eq("user_id", userId).maybeSingle(),
      db
        .from("messages")
        .select("role,content,topic_id,created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(18),
      requestedTopicId
        ? db
            .from("topics")
            .select("id,title")
            .eq("id", requestedTopicId)
            .eq("user_id", userId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      requestedTopicId
        ? db
            .from("messages")
            .select("role,content,created_at")
            .eq("topic_id", requestedTopicId)
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(30)
        : Promise.resolve({ data: [], error: null }),
    ]);
  for (const result of [profile, memories, reminders, tasks, ws, recentMsgs]) {
    if (result.error) throw new Error("Could not read your assistant context.");
  }

  const validTopicId =
    typeof activeTopicRow?.data?.["id"] === "string" ? activeTopicRow.data["id"] : null;
  const activeTopicTitle =
    typeof activeTopicRow?.data?.["title"] === "string" ? activeTopicRow.data["title"] : null;
  const activeTopicHistory: ActiveVoiceTurn[] = validTopicId
    ? [...((activeTopicMsgs?.data ?? []) as Array<Record<string, unknown>>)]
        .reverse()
        .filter((m): m is Record<string, unknown> & { role: "user" | "assistant" } => {
          return m["role"] === "user" || m["role"] === "assistant";
        })
        .map((m) => ({
          role: m["role"],
          text: String(m["content"] ?? "")
            .replace(/\n<!--actions:.*-->$/s, "")
            .trim()
            .slice(0, 500),
          created_at: typeof m["created_at"] === "string" ? m["created_at"] : undefined,
        }))
        .filter((m) => m.text.length > 0)
    : [];

  const settings = settingsSchema.parse(ws.data?.["settings"] ?? defaultSettings);
  const personalMemories = (memories.data ?? []).filter(
    (m: Record<string, unknown>) =>
      parseTaggedMemory(String(m["content"] ?? "")).tag !== "UNIVERSAL",
  );
  const sharedUniversalRules = getUniversalRules();
  const mergedUniversalRules = Array.from(
    new Set([...sharedUniversalRules, ...settings.aiCalibration.universalRules]),
  ).slice(0, 30);

  const crossChatRecent = ((recentMsgs.data ?? []) as Array<Record<string, unknown>>)
    .filter((m) => !validTopicId || m["topic_id"] !== validTopicId)
    .slice(0, 8)
    .reverse()
    .map((m) => ({
      role: m["role"],
      text: String(m["content"] ?? "")
        .replace(/\n<!--actions:.*-->$/s, "")
        .slice(0, 220),
    }));

  const contextJson = JSON.stringify({
    name:
      (profile.data?.["nickname"] as string | undefined) ||
      (profile.data?.["name"] as string | undefined) ||
      "friend",
    fullName: (profile.data?.["name"] as string | undefined) || "friend",
    userInfo: settings.userInfo,
    aiCalibration: {
      ...settings.aiCalibration,
      universalRules: mergedUniversalRules,
    },
    memories: personalMemories,
    reminders: reminders.data,
    tasks: tasks.data,
    activeTopic: validTopicId ? { id: validTopicId, title: activeTopicTitle } : null,
    recentOtherChats: crossChatRecent,
  });
  return {
    contextJson,
    db,
    userId,
    userEmail,
    botGender: settings.botGender,
    voiceTuning: settings.voiceTuning,
    preferredLanguage: settings.userInfo.preferredLanguage.trim() || "English",
    activeTopicId: validTopicId,
    activeTopicTitle,
    activeTopicHistory,
    existingMemories: personalMemories.map((m: Record<string, unknown>) =>
      String(m["content"] ?? ""),
    ),
  };
}

export async function authorizeVoice(token: string) {
  const session = await authorizeVoiceSession(token);
  return session.contextJson;
}
