export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    magA += va * va;
    magB += vb * vb;
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

export type SemanticCandidate<T> = {
  item: T;
  vector: readonly number[];
  label: string;
};

export type RankedSemanticMatch<T> = {
  item: T;
  label: string;
  score: number;
};

export function rankSemanticMatches<T>(
  queryVector: readonly number[],
  candidates: readonly SemanticCandidate<T>[],
  options: { minScore?: number; limit?: number } = {},
): RankedSemanticMatch<T>[] {
  const minScore = options.minScore ?? 0.2;
  const limit = options.limit ?? 8;
  return candidates
    .map((c) => ({
      item: c.item,
      label: c.label,
      score: cosineSimilarity(queryVector, c.vector),
    }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function extractCandidateMediaUrls(
  html: string,
  excludeUrls: readonly string[] = [],
  limit = 10,
): string[] {
  const excluded = new Set(excludeUrls.map((u) => u.trim()).filter(Boolean));
  const ids: string[] = [];
  const seenIds = new Set<string>();

  const pushId = (id: string | undefined) => {
    if (!id || !/^[\w-]{11}$/.test(id) || seenIds.has(id)) return;
    seenIds.add(id);
    const watchUrl = `https://www.youtube.com/watch?v=${id}`;
    if (!excluded.has(watchUrl)) {
      ids.push(watchUrl);
    }
  };

  for (const match of html.matchAll(/"videoRenderer":\{"videoId":"([\w-]{11})"/g)) {
    pushId(match[1]);
    if (ids.length >= limit) return ids;
  }

  for (const match of html.matchAll(/"videoId":"([\w-]{11})"/g)) {
    pushId(match[1]);
    if (ids.length >= limit) return ids;
  }

  return ids;
}
