import { fetchGoogleNews } from "./global-news";

export type LiveWebSource = {
  title: string;
  url: string;
  snippet: string;
  source: string;
};

export type RealtimeWebResult = {
  found: boolean;
  summary: string;
  sources: LiveWebSource[];
};

const FETCH_TIMEOUT_MS = 4000;

async function fetchDuckDuckGoInstant(query: string): Promise<LiveWebSource[]> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(url, {
      headers: { "User-Agent": "BuddyX/1.0" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      AbstractSource?: string;
      Answer?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };
    const out: LiveWebSource[] = [];
    if (data.Answer?.trim()) {
      out.push({
        title: data.Heading?.trim() || query,
        url: data.AbstractURL?.trim() || `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
        snippet: data.Answer.trim(),
        source: "DuckDuckGo Answer",
      });
    }
    if (data.AbstractText?.trim()) {
      out.push({
        title: data.Heading?.trim() || query,
        url: data.AbstractURL?.trim() || `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
        snippet: data.AbstractText.trim().slice(0, 500),
        source: data.AbstractSource?.trim() || "DuckDuckGo",
      });
    }
    for (const topic of (data.RelatedTopics ?? []).slice(0, 3)) {
      if (topic?.Text?.trim() && topic.FirstURL?.trim()) {
        out.push({
          title: topic.Text.trim().slice(0, 80),
          url: topic.FirstURL.trim(),
          snippet: topic.Text.trim().slice(0, 260),
          source: "DuckDuckGo",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchWikipediaSnippets(query: string): Promise<LiveWebSource[]> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&utf8=1&format=json`;
    const res = await fetch(url, {
      headers: { "User-Agent": "BuddyX/1.0" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> };
    };
    return (data.query?.search ?? [])
      .filter((item) => item.title && item.snippet)
      .map((item) => ({
        title: item.title!,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title!.replace(/\s+/g, "_"))}`,
        snippet: item
          .snippet!.replace(/<[^>]+>/g, "")
          .replace(/&quot;/g, '"')
          .trim(),
        source: "Wikipedia",
      }));
  } catch {
    return [];
  }
}

async function fetchGoogleNewsSnippets(query: string): Promise<LiveWebSource[]> {
  try {
    const res = await fetchGoogleNews(query, 5);
    return res.articles.map((art) => ({
      title: art.title,
      url: art.link,
      snippet: `${art.title} (${art.source}${art.pubDate ? `, ${art.pubDate}` : ""})`,
      source: art.source || "Google News",
    }));
  } catch {
    return [];
  }
}

/**
 * Zero-key real-time web context resolver (Google News RSS + DuckDuckGo Instant Answer + Wikipedia).
 * Used automatically whenever Gemini Google Search grounding is quota-limited or unavailable.
 */
export async function fetchRealtimeWebContext(query: string): Promise<RealtimeWebResult> {
  const clean = query.trim();
  if (!clean) return { found: false, summary: "", sources: [] };

  const [news, ddg, wiki] = await Promise.all([
    fetchGoogleNewsSnippets(clean),
    fetchDuckDuckGoInstant(clean),
    fetchWikipediaSnippets(clean),
  ]);

  const seen = new Set<string>();
  const combined: LiveWebSource[] = [];
  for (const item of [...news, ...ddg, ...wiki]) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    combined.push(item);
    if (combined.length >= 8) break;
  }

  if (combined.length === 0) {
    return { found: false, summary: "", sources: [] };
  }

  const summary = combined
    .map((s) => `- [${s.source}] ${s.title}: ${s.snippet} (${s.url})`)
    .join("\n");

  return {
    found: true,
    summary,
    sources: combined,
  };
}
