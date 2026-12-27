import { extractCandidateMediaUrls } from "./search-math";
import { safeMediaUrl, youtubeId } from "./workspace";

const DIRECT_MEDIA_EXT_RE = /\.(?:mp3|wav|ogg|m4a|aac|flac|opus|mp4|webm|mov)(?:[?#].*)?$/i;

function isDirectMediaUrl(url: string): boolean {
  const safe = safeMediaUrl(url);
  if (!safe) return false;
  return Boolean(youtubeId(safe)) || DIRECT_MEDIA_EXT_RE.test(safe);
}

async function isYoutubeEmbeddable(watchUrl: string): Promise<boolean> {
  const id = youtubeId(watchUrl);
  if (!id) return true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`,
      { signal: controller.signal },
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function pickFirstPlayable(candidates: string[]): Promise<string> {
  if (!candidates.length) return "";
  const checks = await Promise.all(
    candidates.slice(0, 5).map(async (url) => ({
      url,
      ok: await isYoutubeEmbeddable(url),
    })),
  );
  return checks.find((c) => c.ok)?.url ?? candidates[0] ?? "";
}

export async function searchYouTubeCandidates(
  query: string,
  excludeUrls: readonly string[] = [],
  mediaKind: "video" | "music" = "video",
): Promise<string[]> {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const searchTerm =
    mediaKind === "music" && !/\b(audio|song|music|lyric|lyrics|track)\b/i.test(cleaned)
      ? `${cleaned} audio`
      : cleaned;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(searchTerm)}`,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (response.ok) {
      const html = await response.text();
      const candidates = extractCandidateMediaUrls(html, excludeUrls, 10);
      if (candidates.length > 0 || searchTerm === cleaned) return candidates;
    }
  } catch {
    // fallback to raw query below
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(cleaned)}`,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (!response.ok) return [];
    const html = await response.text();
    return extractCandidateMediaUrls(html, excludeUrls, 10);
  } catch {
    return [];
  }
}

export async function resolvePlayableMedia(
  query: string,
  suppliedUrl = "",
  excludeUrls: readonly string[] = [],
  mediaKind: "video" | "music" = "video",
): Promise<string> {
  const excluded = new Set(excludeUrls.map((u) => u.trim()).filter(Boolean));
  if (suppliedUrl && isDirectMediaUrl(suppliedUrl)) {
    const safe = safeMediaUrl(suppliedUrl);
    if (safe && !excluded.has(safe) && (await isYoutubeEmbeddable(safe))) {
      return safe;
    }
  }
  const candidates = await searchYouTubeCandidates(query, excludeUrls, mediaKind);
  const picked = await pickFirstPlayable(candidates);
  if (picked) return picked;
  if (suppliedUrl && isDirectMediaUrl(suppliedUrl)) {
    const safe = safeMediaUrl(suppliedUrl);
    if (safe && !excluded.has(safe)) return safe;
  }
  return "";
}
