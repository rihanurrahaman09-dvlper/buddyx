export type GlobalNewsRegion = "GLOBAL" | "BD" | "IN" | "US" | "EU" | "ME" | "APAC" | string;

export type NewsFeedSource = {
  source: string;
  region: string;
  url: string;
  language?: string;
};

export type GlobalNewsArticle = {
  title: string;
  pubDate: string;
  source: string;
  link: string;
  region: string;
};

export type GlobalNewsGroup = {
  source: string;
  region: string;
  items: GlobalNewsArticle[];
};

export type GlobalNewsResult = {
  found: boolean;
  region: string;
  regionLabel: string;
  query: string;
  normalizedQuery: string;
  articles: GlobalNewsArticle[];
  groups: GlobalNewsGroup[];
  feedUrlsTried: string[];
};

export type DetectedRegion = {
  code: string;
  label: string;
  countryQuery?: string;
  isPreset: boolean;
};

const PRESET_REGION_LABELS: Record<string, string> = {
  GLOBAL: "Global & Wire",
  BD: "Bangladesh",
  IN: "India",
  US: "USA & North America",
  EU: "UK & Europe",
  ME: "Middle East",
  APAC: "East Asia & Pacific",
};

const COUNTRY_DIRECTORY: Array<{
  code: string;
  label: string;
  keywords: RegExp;
}> = [
  {
    code: "BD",
    label: "Bangladesh",
    keywords:
      /\b(bd|bangladesh|dhaka|bogra|bogura|chittagong|chattogram|sylhet|rajshahi|khulna|cumilla|comilla|barisal|barishal|jessore|jashore|daily star)\b|বাংলাদেশ|ঢাকা|বগুড়া/i,
  },
  {
    code: "IN",
    label: "India",
    keywords:
      /\b(in|india|new delhi|delhi|mumbai|bombay|kolkata|chennai|bengaluru|bangalore|hyderabad|times of india|the hindu|hindustan)\b|ভারত/i,
  },
  {
    code: "US",
    label: "USA & North America",
    keywords:
      /\b(us|usa|u\.s\.|united states|america|american|washington|new york|california|texas|canada|toronto|ottawa|vancouver|nytimes|npr|cbc)\b/i,
  },
  {
    code: "EU",
    label: "UK & Europe",
    keywords:
      /\b(uk|britain|british|england|london|europe|european|eu|germany|berlin|france|paris|guardian|deutsche welle|france ?24)\b/i,
  },
  {
    code: "ME",
    label: "Middle East",
    keywords:
      /\b(middle east|uae|dubai|abu dhabi|saudi|riyadh|qatar|doha|kuwait|oman|bahrain|jordan|amman|lebanon|beirut|israel|palestine|gaza|iran|tehran|iraq|baghdad|egypt|cairo|al jazeera|arab news)\b/i,
  },
  {
    code: "APAC",
    label: "East Asia & Pacific",
    keywords:
      /\b(apac|east asia|china|beijing|shanghai|hong kong|japan|tokyo|korea|seoul|taiwan|taipei|australia|sydney|melbourne|scmp|nhk)\b/i,
  },
  { code: "PK", label: "Pakistan", keywords: /\b(pakistan|islamabad|karachi|lahore|peshawar)\b/i },
  {
    code: "BR",
    label: "Brazil",
    keywords: /\b(brazil|brasil|sao paulo|rio de janeiro|brasilia)\b/i,
  },
  { code: "RU", label: "Russia", keywords: /\b(russia|russian|moscow|kremlin|st petersburg)\b/i },
  { code: "TR", label: "Turkey", keywords: /\b(turkey|turkiye|türkiye|istanbul|ankara)\b/i },
  { code: "NG", label: "Nigeria", keywords: /\b(nigeria|nigerian|lagos|abuja)\b/i },
  { code: "ID", label: "Indonesia", keywords: /\b(indonesia|jakarta|bali)\b/i },
  { code: "MY", label: "Malaysia", keywords: /\b(malaysia|kuala lumpur)\b/i },
  { code: "SG", label: "Singapore", keywords: /\b(singapore)\b/i },
  { code: "TH", label: "Thailand", keywords: /\b(thailand|bangkok)\b/i },
  { code: "VN", label: "Vietnam", keywords: /\b(vietnam|hanoi|ho chi minh)\b/i },
  { code: "PH", label: "Philippines", keywords: /\b(philippines|manila)\b/i },
  { code: "KR", label: "South Korea", keywords: /\b(south korea)\b/i },
  { code: "ZA", label: "South Africa", keywords: /\b(south africa|johannesburg|cape town)\b/i },
  { code: "KE", label: "Kenya", keywords: /\b(kenya|nairobi)\b/i },
  { code: "MX", label: "Mexico", keywords: /\b(mexico|mexico city)\b/i },
  { code: "AR", label: "Argentina", keywords: /\b(argentina|buenos aires)\b/i },
  { code: "CO", label: "Colombia", keywords: /\b(colombia|bogota)\b/i },
  { code: "ES", label: "Spain", keywords: /\b(spain|madrid|barcelona)\b/i },
  { code: "IT", label: "Italy", keywords: /\b(italy|rome|milan)\b/i },
  { code: "NL", label: "Netherlands", keywords: /\b(netherlands|amsterdam|dutch)\b/i },
  { code: "PL", label: "Poland", keywords: /\b(poland|warsaw)\b/i },
  { code: "UA", label: "Ukraine", keywords: /\b(ukraine|kyiv|kiev)\b/i },
  { code: "SE", label: "Sweden", keywords: /\b(sweden|stockholm)\b/i },
  { code: "NO", label: "Norway", keywords: /\b(norway|oslo)\b/i },
  { code: "CH", label: "Switzerland", keywords: /\b(switzerland|zurich|geneva)\b/i },
  { code: "NZ", label: "New Zealand", keywords: /\b(new zealand|auckland|wellington)\b/i },
  { code: "LK", label: "Sri Lanka", keywords: /\b(sri lanka|colombo)\b/i },
  { code: "NP", label: "Nepal", keywords: /\b(nepal|kathmandu)\b/i },
  { code: "AF", label: "Afghanistan", keywords: /\b(afghanistan|kabul)\b/i },
  { code: "GH", label: "Ghana", keywords: /\b(ghana|accra)\b/i },
  { code: "ET", label: "Ethiopia", keywords: /\b(ethiopia|addis ababa)\b/i },
  { code: "MA", label: "Morocco", keywords: /\b(morocco|rabat|casablanca)\b/i },
  { code: "DZ", label: "Algeria", keywords: /\b(algeria|algiers)\b/i },
];

const SPELLING_VARIANTS: Array<[RegExp, string]> = [
  [/\b(bogra|bogura)\b/gi, "(Bogura OR Bogra)"],
  [/\b(chittagong|chattogram)\b/gi, "(Chattogram OR Chittagong)"],
  [/\b(barisal|barishal)\b/gi, "(Barishal OR Barisal)"],
  [/\b(jessore|jashore)\b/gi, "(Jashore OR Jessore)"],
  [/\b(comilla|cumilla)\b/gi, "(Cumilla OR Comilla)"],
  [/\b(turkey|turkiye|türkiye)\b/gi, "(Türkiye OR Turkey)"],
  [/\b(kyiv|kiev)\b/gi, "(Kyiv OR Kiev)"],
  [/\b(mumbai|bombay)\b/gi, "(Mumbai OR Bombay)"],
  [/\b(bengaluru|bangalore)\b/gi, "(Bengaluru OR Bangalore)"],
  [/\b(kolkata|calcutta)\b/gi, "(Kolkata OR Calcutta)"],
];

export function detectNewsRegion(regionHint?: string, queryText = ""): DetectedRegion {
  const cleanHint = (regionHint ?? "").trim();
  const upperHint = cleanHint.toUpperCase();

  if (PRESET_REGION_LABELS[upperHint]) {
    return {
      code: upperHint,
      label: PRESET_REGION_LABELS[upperHint],
      isPreset: true,
    };
  }

  if (upperHint === "UK" || upperHint === "GB" || upperHint === "EUROPE") {
    return { code: "EU", label: PRESET_REGION_LABELS["EU"]!, isPreset: true };
  }
  if (upperHint === "USA" || upperHint === "CA" || upperHint === "NORTH AMERICA") {
    return { code: "US", label: PRESET_REGION_LABELS["US"]!, isPreset: true };
  }
  if (upperHint === "MIDDLE EAST" || upperHint === "UAE" || upperHint === "AE") {
    return { code: "ME", label: PRESET_REGION_LABELS["ME"]!, isPreset: true };
  }
  if (
    upperHint === "ASIA" ||
    upperHint === "AUSTRALIA" ||
    upperHint === "AU" ||
    upperHint === "JP"
  ) {
    return { code: "APAC", label: PRESET_REGION_LABELS["APAC"]!, isPreset: true };
  }

  // Exact 2-letter ISO code passed explicitly (e.g. PK, BR, TR, NG, RU)
  if (/^[A-Z]{2}$/.test(upperHint)) {
    const known = COUNTRY_DIRECTORY.find((c) => c.code === upperHint);
    return {
      code: upperHint,
      label: known?.label ?? upperHint,
      countryQuery: known?.label ?? upperHint,
      isPreset: Boolean(PRESET_REGION_LABELS[upperHint]),
    };
  }

  const combined = `${cleanHint} ${queryText}`.trim();
  for (const entry of COUNTRY_DIRECTORY) {
    if (entry.keywords.test(combined)) {
      return {
        code: entry.code,
        label: entry.label,
        countryQuery: entry.label,
        isPreset: Boolean(PRESET_REGION_LABELS[entry.code]),
      };
    }
  }

  if (cleanHint && !/^(auto|world|global|wire|general|top|news)$/i.test(cleanHint)) {
    return {
      code: "CUSTOM_COUNTRY",
      label: cleanHint,
      countryQuery: cleanHint,
      isPreset: false,
    };
  }

  return {
    code: "GLOBAL",
    label: PRESET_REGION_LABELS["GLOBAL"]!,
    isPreset: true,
  };
}

export function normalizeNewsSearchQuery(rawQuery: string): {
  searchQuery: string;
  hasTopicFilter: boolean;
} {
  let q = rawQuery.replace(/\s+/g, " ").trim();
  const isGeneric =
    !q ||
    /^(top|latest|today|yesterday|world|global|breaking|general|news|headlines|top stories)$/i.test(
      q,
    );

  if (isGeneric) {
    const wantsYesterday = /\b(yesterday|গতকাল)\b/i.test(q);
    const wantsToday = /\b(today|latest|breaking|আজকের)\b/i.test(q);
    return {
      searchQuery: wantsYesterday ? "when:2d" : wantsToday ? "when:1d" : "",
      hasTopicFilter: false,
    };
  }

  for (const [pattern, replacement] of SPELLING_VARIANTS) {
    if (pattern.test(q) && !q.includes(replacement)) {
      q = q.replace(pattern, replacement);
    }
  }

  const hasWhen = /\bwhen:\d+[dh]\b/i.test(q);
  if (!hasWhen) {
    if (/\b(yesterday|গতকাল)\b/i.test(q)) {
      q = `${q.replace(/\b(yesterday|গতকাল)\b/gi, "").trim()} when:2d`.trim();
    } else if (/\b(today|latest|breaking|right now|current|আজকের|এই মুহূর্তে)\b/i.test(q)) {
      q =
        `${q.replace(/\b(today|latest|breaking|right now|current|আজকের|এই মুহূর্তে)\b/gi, "").trim()} when:1d`.trim();
    }
  }

  return {
    searchQuery: q.trim(),
    hasTopicFilter: true,
  };
}

export function buildRegionalFeeds(region: DetectedRegion, rawQuery = ""): NewsFeedSource[] {
  const { searchQuery, hasTopicFilter } = normalizeNewsSearchQuery(rawQuery);
  const queryOrFallback = searchQuery || (region.countryQuery ?? "top news when:1d");

  switch (region.code) {
    case "BD": {
      const bdQuery = hasTopicFilter ? searchQuery : `Bangladesh ${searchQuery}`.trim();
      return [
        {
          source: "Google News BD (English)",
          region: "Bangladesh",
          url: `https://news.google.com/rss/search?q=${encodeURIComponent(bdQuery)}&hl=en-BD&gl=BD&ceid=BD:en`,
        },
        {
          source: "Google News BD (Bengali)",
          region: "Bangladesh",
          url: `https://news.google.com/rss/search?q=${encodeURIComponent(bdQuery)}&hl=bn&gl=BD&ceid=BD:bn`,
        },
        {
          source: "The Daily Star",
          region: "Bangladesh",
          url: "https://www.thedailystar.net/frontpage/rss.xml",
        },
      ];
    }
    case "IN":
      return [
        {
          source: "Times of India",
          region: "India",
          url: "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
        },
        {
          source: "The Hindu",
          region: "India",
          url: "https://www.thehindu.com/news/national/feeder/default.rss",
        },
        {
          source: "Google News India",
          region: "India",
          url: hasTopicFilter
            ? `https://news.google.com/rss/search?q=${encodeURIComponent(searchQuery)}&hl=en-IN&gl=IN&ceid=IN:en`
            : "https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en",
        },
      ];
    case "US":
      return [
        {
          source: "NYTimes World",
          region: "USA & North America",
          url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
        },
        {
          source: "NPR News",
          region: "USA & North America",
          url: "https://feeds.npr.org/1001/rss.xml",
        },
        {
          source: "CBC Canada",
          region: "USA & North America",
          url: "https://www.cbc.ca/webfeed/rss/rss-topstories",
        },
        ...(hasTopicFilter
          ? [
              {
                source: "Google News US",
                region: "USA & North America",
                url: `https://news.google.com/rss/search?q=${encodeURIComponent(searchQuery)}&hl=en-US&gl=US&ceid=US:en`,
              },
            ]
          : []),
      ];
    case "EU":
      return [
        {
          source: "The Guardian World",
          region: "UK & Europe",
          url: "https://www.theguardian.com/world/rss",
        },
        {
          source: "Deutsche Welle Germany",
          region: "UK & Europe",
          url: "https://rss.dw.com/rdf/rss-en-all",
        },
        {
          source: "France 24",
          region: "UK & Europe",
          url: "https://www.france24.com/en/rss",
        },
        ...(hasTopicFilter
          ? [
              {
                source: "Google News UK/EU",
                region: "UK & Europe",
                url: `https://news.google.com/rss/search?q=${encodeURIComponent(searchQuery)}&hl=en-GB&gl=GB&ceid=GB:en`,
              },
            ]
          : []),
      ];
    case "ME":
      return [
        {
          source: "Al Jazeera",
          region: "Middle East",
          url: "https://www.aljazeera.com/xml/rss/all.xml",
        },
        {
          source: "Arab News",
          region: "Middle East",
          url: "https://www.arabnews.com/rss.xml",
        },
        {
          source: "Google News UAE",
          region: "Middle East",
          url: hasTopicFilter
            ? `https://news.google.com/rss/search?q=${encodeURIComponent(searchQuery)}&hl=en-AE&gl=AE&ceid=AE:en`
            : "https://news.google.com/rss?hl=en-AE&gl=AE&ceid=AE:en",
        },
      ];
    case "APAC":
      return [
        {
          source: "South China Morning Post",
          region: "East Asia & Pacific",
          url: "https://www.scmp.com/rss/91/feed/",
        },
        {
          source: "NHK World Japan",
          region: "East Asia & Pacific",
          url: "https://www3.nhk.or.jp/rss/news/cat0.xml",
        },
        {
          source: "ABC Australia",
          region: "East Asia & Pacific",
          url: "https://www.abc.net.au/news/feed/46182/rss.xml",
        },
        ...(hasTopicFilter
          ? [
              {
                source: "Google News APAC",
                region: "East Asia & Pacific",
                url: `https://news.google.com/rss/search?q=${encodeURIComponent(searchQuery)}&hl=en-AU&gl=AU&ceid=AU:en`,
              },
            ]
          : []),
      ];
    case "GLOBAL": {
      const reutersQuery = hasTopicFilter
        ? `when:24h site:reuters.com ${searchQuery}`
        : "when:24h site:reuters.com";
      return [
        {
          source: "BBC World",
          region: "Global & Wire",
          url: "https://feeds.bbci.co.uk/news/world/rss.xml",
        },
        {
          source: "Al Jazeera",
          region: "Global & Wire",
          url: "https://www.aljazeera.com/xml/rss/all.xml",
        },
        {
          source: "Reuters",
          region: "Global & Wire",
          url: `https://news.google.com/rss/search?q=${encodeURIComponent(reutersQuery)}&hl=en-US&gl=US&ceid=US:en`,
        },
        ...(hasTopicFilter
          ? [
              {
                source: "Google News Global",
                region: "Global & Wire",
                url: `https://news.google.com/rss/search?q=${encodeURIComponent(searchQuery)}&hl=en-US&gl=US&ceid=US:en`,
              },
            ]
          : []),
      ];
    }
    default: {
      const countryName = region.countryQuery || region.label || region.code;
      const gl = /^[A-Z]{2}$/.test(region.code) ? region.code : "US";
      const ceid = `${gl}:en`;
      const primaryUrl =
        /^[A-Z]{2}$/.test(region.code) && !hasTopicFilter
          ? `https://news.google.com/rss?hl=en&gl=${gl}&ceid=${ceid}`
          : `https://news.google.com/rss/search?q=${encodeURIComponent(queryOrFallback)}&hl=en&gl=${gl}&ceid=${ceid}`;
      const localizedSearchUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`${countryName} news when:1d`)}&hl=en&gl=${gl}&ceid=${ceid}`;

      return [
        {
          source: `Google News (${region.label})`,
          region: region.label,
          url: primaryUrl,
        },
        ...(primaryUrl !== localizedSearchUrl
          ? [
              {
                source: `${region.label} 24h Wire`,
                region: region.label,
                url: localizedSearchUrl,
              },
            ]
          : []),
        {
          source: "BBC World",
          region: "Global & Wire",
          url: "https://feeds.bbci.co.uk/news/world/rss.xml",
        },
      ];
    }
  }
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseRssFeedXml(
  xml: string,
  fallbackSource: string,
  regionLabel: string,
  limit = 6,
): GlobalNewsArticle[] {
  const articles: GlobalNewsArticle[] = [];

  // Use native DOMParser when running in a browser context
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(xml, "text/xml");
      const itemNodes = Array.from(doc.querySelectorAll("item"));
      for (const node of itemNodes) {
        const title = (node.querySelector("title")?.textContent ?? "").trim();
        const rawLink = (
          node.querySelector("link")?.textContent ||
          node.querySelector("guid")?.textContent ||
          ""
        ).trim();
        const pubDate = (
          node.querySelector("pubDate")?.textContent ||
          node.getElementsByTagName("dc:date")[0]?.textContent ||
          node.querySelector("updated")?.textContent ||
          ""
        ).trim();
        const source = (node.querySelector("source")?.textContent ?? "").trim() || fallbackSource;

        if (title && /^https?:\/\//i.test(rawLink)) {
          articles.push({
            title,
            pubDate: pubDate || "Live",
            source,
            link: rawLink,
            region: regionLabel,
          });
          if (articles.length >= limit) break;
        }
      }
      if (articles.length > 0) return articles;
    } catch {
      // Fall through to XML tag regex parser if malformed XML
    }
  }

  // Fallback parser for Node server runtime or non-strict XML
  const itemMatches = xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi);
  for (const match of itemMatches) {
    const block = match[1] ?? "";
    const titleRaw = block.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    const linkRaw =
      block.match(/<link(?:\s[^>]*)?>([\s\S]*?)<\/link>/i)?.[1] ??
      block.match(/<guid(?:\s[^>]*)?>([\s\S]*?)<\/guid>/i)?.[1] ??
      "";
    const pubRaw =
      block.match(/<pubDate(?:\s[^>]*)?>([\s\S]*?)<\/pubDate>/i)?.[1] ??
      block.match(/<dc:date(?:\s[^>]*)?>([\s\S]*?)<\/dc:date>/i)?.[1] ??
      "";
    const sourceRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? "";

    const title = decodeXmlEntities(titleRaw);
    const link = decodeXmlEntities(linkRaw);
    const pubDate = decodeXmlEntities(pubRaw) || "Live";
    const source = decodeXmlEntities(sourceRaw) || fallbackSource;

    if (title && /^https?:\/\//i.test(link)) {
      articles.push({
        title,
        pubDate,
        source,
        link,
        region: regionLabel,
      });
      if (articles.length >= limit) break;
    }
  }
  return articles;
}

const CORS_PROXY_PREFIXES = ["https://api.allorigins.win/raw?url=", "https://corsproxy.io/?url="];

async function fetchXmlText(url: string, timeoutMs = 4500): Promise<string> {
  const isBrowser = typeof window !== "undefined";
  const needsProxyForMixedContent =
    isBrowser && window.location.protocol === "https:" && url.startsWith("http://");

  const attemptFetch = async (targetUrl: string): Promise<string> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(targetUrl, {
        signal: controller.signal,
        headers: isBrowser
          ? { Accept: "application/rss+xml, application/xml, text/xml, */*" }
          : {
              "User-Agent": "Mozilla/5.0 (compatible; BuddyX/1.0)",
              Accept: "application/rss+xml, application/xml, text/xml, */*",
            },
      });
      if (!res.ok) return "";
      return await res.text();
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  };

  if (!needsProxyForMixedContent) {
    const direct = await attemptFetch(url);
    if (direct && /<item[\s>]/i.test(direct)) return direct;
  }

  if (isBrowser) {
    for (const prefix of CORS_PROXY_PREFIXES) {
      const proxied = await attemptFetch(`${prefix}${encodeURIComponent(url)}`);
      if (proxied && /<item[\s>]/i.test(proxied)) return proxied;
    }
  }

  return "";
}

function extractFilterKeywords(query: string): string[] {
  const cleaned = query
    .replace(/\bwhen:\d+[dh]\b/gi, " ")
    .replace(/[()]/g, " ")
    .replace(/\bOR\b/g, " ")
    .trim();
  const stop = new Set([
    "news",
    "today",
    "yesterday",
    "latest",
    "breaking",
    "top",
    "update",
    "updates",
  ]);
  return cleaned
    .toLowerCase()
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !stop.has(tok));
}

export async function getGlobalNews(
  region = "GLOBAL",
  query = "",
  limitPerFeed = 5,
): Promise<GlobalNewsResult> {
  const detected = detectNewsRegion(region, query);
  const { searchQuery, hasTopicFilter } = normalizeNewsSearchQuery(query);
  const feeds = buildRegionalFeeds(detected, query);

  const fetched = await Promise.allSettled(
    feeds.map(async (feed) => {
      const xml = await fetchXmlText(feed.url);
      if (!xml) return { feed, items: [] as GlobalNewsArticle[] };
      const items = parseRssFeedXml(xml, feed.source, feed.region, limitPerFeed + 3);
      return { feed, items };
    }),
  );

  const keywords = hasTopicFilter ? extractFilterKeywords(searchQuery) : [];
  const seen = new Set<string>();
  const scoredArticles: Array<{ item: GlobalNewsArticle; score: number }> = [];

  for (const outcome of fetched) {
    if (outcome.status !== "fulfilled") continue;
    const { feed, items } = outcome.value;
    const isGoogleSearchFeed = feed.url.includes("news.google.com/rss/search");
    let countForFeed = 0;

    for (const item of items) {
      const normTitle = item.title
        .toLowerCase()
        .replace(/[^a-z0-9\u0980-\u09ff]+/g, " ")
        .trim();
      const key = `${normTitle}|${item.link}`;
      if (seen.has(key)) continue;

      const lowerTitle = item.title.toLowerCase();
      const matchCount = keywords.filter((kw) => lowerTitle.includes(kw)).length;
      if (keywords.length > 0 && !isGoogleSearchFeed && matchCount === 0) {
        continue;
      }

      seen.add(key);
      scoredArticles.push({
        item,
        score: matchCount + (isGoogleSearchFeed ? 0.5 : 1),
      });
      countForFeed++;
      if (countForFeed >= limitPerFeed) break;
    }
  }

  // Fallback: if strict keyword filtering excluded all non-search feed items and search returned < 3, include top regional headlines
  if (keywords.length > 0 && scoredArticles.length < 3) {
    for (const outcome of fetched) {
      if (outcome.status !== "fulfilled") continue;
      for (const item of outcome.value.items.slice(0, 2)) {
        const normTitle = item.title
          .toLowerCase()
          .replace(/[^a-z0-9\u0980-\u09ff]+/g, " ")
          .trim();
        const key = `${normTitle}|${item.link}`;
        if (seen.has(key)) continue;
        seen.add(key);
        scoredArticles.push({ item, score: 0 });
      }
    }
  }

  // Sort by relevance then newest pubDate
  scoredArticles.sort((a, b) => {
    if (Math.floor(b.score) !== Math.floor(a.score)) return b.score - a.score;
    const ta = Date.parse(a.item.pubDate);
    const tb = Date.parse(b.item.pubDate);
    if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
    return 0;
  });

  const allArticles = scoredArticles.map((entry) => entry.item);

  // Group cleanly by source + region
  const groupMap = new Map<string, GlobalNewsGroup>();
  for (const article of allArticles) {
    const groupKey = `${article.region}::${article.source}`;
    const existing = groupMap.get(groupKey);
    if (existing) {
      existing.items.push(article);
    } else {
      groupMap.set(groupKey, {
        source: article.source,
        region: article.region,
        items: [article],
      });
    }
  }

  return {
    found: allArticles.length > 0,
    region: detected.code,
    regionLabel: detected.label,
    query: query.trim() || "Top headlines",
    normalizedQuery: searchQuery || detected.label,
    articles: allArticles.slice(0, 18),
    groups: Array.from(groupMap.values()),
    feedUrlsTried: feeds.map((f) => f.url),
  };
}

export type GoogleNewsHeadline = {
  title: string;
  pubDate: string;
  source: string;
  link: string;
};

export type FetchGoogleNewsResult = {
  found: boolean;
  topic: string;
  feedUrl: string;
  articles: GoogleNewsHeadline[];
  items: GoogleNewsHeadline[];
};

export async function fetchGoogleNews(topic: string): Promise<FetchGoogleNewsResult> {
  const cleanTopic = topic.trim() || "world";
  const feedUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(cleanTopic)}+when:1d&hl=en-US&gl=US&ceid=US:en`;
  const xml = await fetchXmlText(feedUrl);
  const parsed = xml ? parseRssFeedXml(xml, "Google News", "US / Global", 8) : [];
  const items: GoogleNewsHeadline[] = parsed.slice(0, 8).map((item) => ({
    title: item.title,
    pubDate: item.pubDate,
    source: item.source,
    link: item.link,
  }));
  return {
    found: items.length > 0,
    topic: cleanTopic,
    feedUrl,
    articles: items,
    items,
  };
}
