import type { Part } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { getGeminiClient, withGeminiRetry } from "./gemini.server";
import { rankSemanticMatches, type SemanticCandidate } from "./search-math";

const EMBEDDING_MODEL = "gemini-embedding-2";

export type WorkspaceMatchResult = {
  id: string;
  source: "memory" | "library" | "reminder" | "task" | "topic";
  title: string;
  snippet: string;
  score: number;
};

type DB = SupabaseClient<Database>;

async function embedParts(parts: Part[]): Promise<number[]> {
  const ai = getGeminiClient();
  const response = await withGeminiRetry(
    () =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: [{ role: "user", parts }],
      }),
    { maxRetries: 1, baseDelayMs: 600 },
  );
  return response.embeddings?.[0]?.values ?? [];
}

async function embedText(text: string): Promise<number[]> {
  const ai = getGeminiClient();
  const response = await withGeminiRetry(
    () =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: text,
      }),
    { maxRetries: 1, baseDelayMs: 600 },
  );
  return response.embeddings?.[0]?.values ?? [];
}

export async function semanticSearchWorkspace(
  db: DB,
  userId: string,
  options: {
    query: string;
    attachment?: { name: string; mimeType: string; dataBase64?: string; textContent?: string };
    limit?: number;
  },
): Promise<{ matches: WorkspaceMatchResult[]; mode: "semantic" | "keyword" }> {
  const [memoriesR, libraryR, remindersR, tasksR, topicsR] = await Promise.all([
    db
      .from("memories")
      .select("id,content,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(12),
    db
      .from("library_items")
      .select("id,title,kind,content,url")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(12),
    db
      .from("reminders")
      .select("id,title,due_at")
      .eq("user_id", userId)
      .eq("done", false)
      .order("due_at")
      .limit(8),
    db
      .from("planner_tasks")
      .select("id,title,day")
      .eq("user_id", userId)
      .order("day", { ascending: false })
      .limit(8),
    db
      .from("topics")
      .select("id,title,updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(8),
  ]);

  const rawItems: Array<{
    id: string;
    source: WorkspaceMatchResult["source"];
    title: string;
    snippet: string;
    embedText: string;
  }> = [
    ...(memoriesR.data ?? []).map((m) => ({
      id: m.id,
      source: "memory" as const,
      title: "Saved Memory",
      snippet: m.content,
      embedText: `Memory: ${m.content}`,
    })),
    ...(libraryR.data ?? []).map((item) => ({
      id: item.id,
      source: "library" as const,
      title: item.title,
      snippet: item.content || item.url || item.kind,
      embedText: `${item.kind} "${item.title}": ${item.content.slice(0, 600)} ${item.url}`.trim(),
    })),
    ...(remindersR.data ?? []).map((r) => ({
      id: r.id,
      source: "reminder" as const,
      title: r.title,
      snippet: `Scheduled: ${new Date(r.due_at).toLocaleString()}`,
      embedText: `Alarm / Reminder: ${r.title} at ${r.due_at}`,
    })),
    ...(tasksR.data ?? []).map((t) => ({
      id: t.id,
      source: "task" as const,
      title: t.title,
      snippet: `Planner · ${t.day}`,
      embedText: `Task on ${t.day}: ${t.title}`,
    })),
    ...(topicsR.data ?? []).map((topic) => ({
      id: topic.id,
      source: "topic" as const,
      title: topic.title,
      snippet: `Chat topic · ${new Date(topic.updated_at).toLocaleDateString()}`,
      embedText: `Past conversation topic: ${topic.title}`,
    })),
  ];

  if (rawItems.length === 0) {
    return { matches: [], mode: "semantic" };
  }

  const limit = options.limit ?? 8;
  try {
    const queryParts: Part[] = [];
    const combinedText = [
      options.query.trim(),
      options.attachment?.textContent ? options.attachment.textContent.slice(0, 2000) : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (combinedText) {
      queryParts.push({ text: combinedText });
    }
    if (
      options.attachment?.dataBase64 &&
      options.attachment.mimeType &&
      /^(?:image|audio|video)\/|^application\/pdf$/i.test(options.attachment.mimeType)
    ) {
      queryParts.push({
        inlineData: {
          mimeType: options.attachment.mimeType,
          data: options.attachment.dataBase64,
        },
      });
    }
    if (queryParts.length === 0) {
      return { matches: [], mode: "semantic" };
    }

    const queryVector =
      queryParts.length === 1 && queryParts[0]?.text
        ? await embedText(queryParts[0].text)
        : await embedParts(queryParts);

    if (!queryVector.length) throw new Error("Empty query embedding");

    const ai = getGeminiClient();
    const batchRes = await withGeminiRetry(
      () =>
        ai.models.embedContent({
          model: EMBEDDING_MODEL,
          contents: rawItems.map((i) => i.embedText),
        }),
      { maxRetries: 1, baseDelayMs: 600 },
    );
    const vectors = batchRes.embeddings ?? [];

    const candidates: SemanticCandidate<(typeof rawItems)[number]>[] = rawItems.map(
      (item, idx) => ({
        item,
        label: item.title,
        vector: vectors[idx]?.values ?? [],
      }),
    );

    const ranked = rankSemanticMatches(queryVector, candidates, { minScore: 0.22, limit });
    return {
      mode: "semantic",
      matches: ranked.map((r) => ({
        id: r.item.id,
        source: r.item.source,
        title: r.item.title,
        snippet: r.item.snippet,
        score: Math.round(r.score * 100),
      })),
    };
  } catch {
    const terms = options.query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 1);
    const scored = rawItems
      .map((item) => {
        const hay = `${item.title} ${item.snippet}`.toLowerCase();
        const hits = terms.filter((t) => hay.includes(t)).length;
        return { item, score: terms.length ? Math.round((hits / terms.length) * 100) : 0 };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return {
      mode: "keyword",
      matches: scored.map((s) => ({
        id: s.item.id,
        source: s.item.source,
        title: s.item.title,
        snippet: s.item.snippet,
        score: s.score,
      })),
    };
  }
}
