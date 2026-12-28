import { verifyFirebaseIdToken } from "./firebase-auth.server";
import { createFirestoreCompatClient, type FirestoreCompatClient } from "./firestore-repo.server";
import { createFirestoreServerClient } from "./firestore.server";
import { getUniversalRules } from "./universal-knowledge.server";
import {
  parseTaggedMemory,
  defaultSettings,
  settingsSchema,
  type BotGender,
  type VoiceTuning,
} from "./workspace";

export type VoiceSessionAuth = {
  contextJson: string;
  db: FirestoreCompatClient;
  userId: string;
  userEmail: string;
  botGender: BotGender;
  voiceTuning: VoiceTuning;
  preferredLanguage: string;
};

export async function authorizeVoiceSession(token: string): Promise<VoiceSessionAuth> {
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

  const [profile, memories, reminders, tasks, ws, recentMsgs] = await Promise.all([
    db.from("profiles").select("name,nickname").eq("id", userId).maybeSingle(),
    db
      .from("memories")
      .select("id,content")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50),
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
      .select("role,content,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(18),
  ]);
  for (const result of [profile, memories, reminders, tasks, ws, recentMsgs]) {
    if (result.error) throw new Error("Could not read your assistant context.");
  }
  const settings = settingsSchema.parse(ws.data?.["settings"] ?? defaultSettings);
  const personalMemories = (memories.data ?? []).filter(
    (m: Record<string, unknown>) =>
      parseTaggedMemory(String(m["content"] ?? "")).tag !== "UNIVERSAL",
  );
  const sharedUniversalRules = getUniversalRules();
  const mergedUniversalRules = Array.from(
    new Set([...sharedUniversalRules, ...settings.aiCalibration.universalRules]),
  ).slice(0, 30);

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
    recentChats: (recentMsgs.data ?? []).map((m: Record<string, unknown>) => ({
      role: m["role"],
      text: String(m["content"] ?? "")
        .replace(/\n<!--actions:.*-->$/s, "")
        .slice(0, 220),
    })),
  });
  return {
    contextJson,
    db,
    userId,
    userEmail,
    botGender: settings.botGender,
    voiceTuning: settings.voiceTuning,
    preferredLanguage: settings.userInfo.preferredLanguage.trim() || "English",
  };
}

export async function authorizeVoice(token: string) {
  const session = await authorizeVoiceSession(token);
  return session.contextJson;
}
