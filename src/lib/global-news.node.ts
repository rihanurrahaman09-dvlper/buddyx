import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRegionalFeeds,
  detectNewsRegion,
  fetchGoogleNews,
  normalizeNewsSearchQuery,
  parseRssFeedXml,
} from "./global-news";

describe("Global Multi-Source News RSS Engine", () => {
  it("auto-detects built-in regions and dynamic countries cleanly", () => {
    assert.equal(detectNewsRegion("", "What happened in Bogura today?").code, "BD");
    assert.equal(detectNewsRegion("IN", "Monsoon alert").code, "IN");
    assert.equal(detectNewsRegion("", "US election polls").code, "US");
    assert.equal(detectNewsRegion("Europe", "Berlin transit strike").code, "EU");
    assert.equal(detectNewsRegion("", "Dubai oil talks").code, "ME");
    assert.equal(detectNewsRegion("APAC", "Tokyo chip factory").code, "APAC");
    assert.equal(detectNewsRegion("", "Global headlines today").code, "GLOBAL");

    const pk = detectNewsRegion("PK", "cricket");
    assert.equal(pk.code, "PK");
    assert.equal(pk.isPreset, false);

    const br = detectNewsRegion("", "Brazil economy update");
    assert.equal(br.code, "BR");
    assert.equal(br.label, "Brazil");

    const tr = detectNewsRegion("TR", "");
    assert.equal(tr.code, "TR");
    assert.equal(tr.label, "Turkey");
  });

  it("expands spelling variants and appends when:1d or when:2d filters accurately", () => {
    const todayQuery = normalizeNewsSearchQuery("Bogura news today");
    assert.match(todayQuery.searchQuery, /\(Bogura OR Bogra\)/);
    assert.match(todayQuery.searchQuery, /when:1d$/);

    const yesterdayQuery = normalizeNewsSearchQuery("Yesterday Chattogram flood update");
    assert.match(yesterdayQuery.searchQuery, /\(Chattogram OR Chittagong\)/);
    assert.match(yesterdayQuery.searchQuery, /when:2d$/);

    const genericToday = normalizeNewsSearchQuery("today");
    assert.equal(genericToday.hasTopicFilter, false);
    assert.equal(genericToday.searchQuery, "when:1d");
  });

  it("builds exact outlet directories per region and localized editions for other countries", () => {
    const globalUrls = buildRegionalFeeds(detectNewsRegion("GLOBAL"), "today").map((f) => f.url);
    assert.ok(globalUrls.includes("https://feeds.bbci.co.uk/news/world/rss.xml"));
    assert.ok(globalUrls.includes("https://www.aljazeera.com/xml/rss/all.xml"));
    assert.ok(globalUrls.some((u) => u.includes("site%3Areuters.com")));

    const bdUrls = buildRegionalFeeds(detectNewsRegion("BD"), "Bogura").map((f) => f.url);
    assert.ok(bdUrls.some((u) => u.includes("hl=en-BD&gl=BD&ceid=BD:en")));
    assert.ok(bdUrls.some((u) => u.includes("hl=bn&gl=BD&ceid=BD:bn")));
    assert.ok(bdUrls.includes("https://www.thedailystar.net/frontpage/rss.xml"));

    const inUrls = buildRegionalFeeds(detectNewsRegion("IN"), "").map((f) => f.url);
    assert.ok(inUrls.includes("https://timesofindia.indiatimes.com/rssfeedstopstories.cms"));
    assert.ok(inUrls.includes("https://www.thehindu.com/news/national/feeder/default.rss"));
    assert.ok(inUrls.includes("https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en"));

    const usUrls = buildRegionalFeeds(detectNewsRegion("US"), "").map((f) => f.url);
    assert.ok(usUrls.includes("https://rss.nytimes.com/services/xml/rss/nyt/World.xml"));
    assert.ok(usUrls.includes("https://feeds.npr.org/1001/rss.xml"));
    assert.ok(usUrls.includes("https://www.cbc.ca/webfeed/rss/rss-topstories"));

    const euUrls = buildRegionalFeeds(detectNewsRegion("EU"), "").map((f) => f.url);
    assert.ok(euUrls.includes("https://www.theguardian.com/world/rss"));
    assert.ok(euUrls.includes("https://rss.dw.com/rdf/rss-en-all"));
    assert.ok(euUrls.includes("https://www.france24.com/en/rss"));

    const meUrls = buildRegionalFeeds(detectNewsRegion("ME"), "").map((f) => f.url);
    assert.ok(meUrls.includes("https://www.aljazeera.com/xml/rss/all.xml"));
    assert.ok(meUrls.includes("https://www.arabnews.com/rss.xml"));
    assert.ok(meUrls.includes("https://news.google.com/rss?hl=en-AE&gl=AE&ceid=AE:en"));

    const apacUrls = buildRegionalFeeds(detectNewsRegion("APAC"), "").map((f) => f.url);
    assert.ok(apacUrls.includes("https://www.scmp.com/rss/91/feed/"));
    assert.ok(apacUrls.includes("https://www3.nhk.or.jp/rss/news/cat0.xml"));
    assert.ok(apacUrls.includes("https://www.abc.net.au/news/feed/46182/rss.xml"));

    const ngUrls = buildRegionalFeeds(detectNewsRegion("NG"), "economy").map((f) => f.url);
    assert.ok(ngUrls.some((u) => u.includes("hl=en&gl=NG&ceid=NG:en")));
    assert.ok(ngUrls.some((u) => u.includes("Nigeria%20news%20when%3A1d")));
  });

  it("parses standard RSS and RDF <dc:date> feed items cleanly", () => {
    const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[Tech Summit Opens in Dhaka]]></title>
          <link>https://example.com/dhaka-summit</link>
          <pubDate>Mon, 07 Dec 2026 08:30:00 GMT</pubDate>
          <source url="https://thedailystar.net">The Daily Star</source>
        </item>
        <item rdf:about="https://dw.com/story">
          <title>European Grid Milestone</title>
          <link>https://dw.com/story</link>
          <dc:date>2026-12-07T09:15:00Z</dc:date>
        </item>
      </channel></rss>`;

    const items = parseRssFeedXml(sampleRss, "Fallback Outlet", "Global", 5);
    assert.equal(items.length, 2);
    assert.deepEqual(items[0], {
      title: "Tech Summit Opens in Dhaka",
      link: "https://example.com/dhaka-summit",
      pubDate: "Mon, 07 Dec 2026 08:30:00 GMT",
      source: "The Daily Star",
      region: "Global",
    });
    assert.equal(items[1]?.source, "Fallback Outlet");
    assert.equal(items[1]?.pubDate, "2026-12-07T09:15:00Z");
  });

  it("fetchGoogleNews fetches exact when:1d Google News URL and caps at top 8 items", async () => {
    const itemsXml = Array.from({ length: 10 }, (_, idx) => {
      const n = idx + 1;
      return `<item>
        <title>Headline ${n}</title>
        <link>https://news.google.com/articles/story-${n}</link>
        <pubDate>Mon, 07 Dec 2026 10:0${idx}:00 GMT</pubDate>
        <source>Outlet ${n}</source>
      </item>`;
    }).join("");
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>${itemsXml}</channel></rss>`;

    let requestedUrl = "";
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return new Response(xml, { status: 200 });
    }) as typeof fetch;

    try {
      const res = await fetchGoogleNews("quantum computing");
      assert.equal(
        requestedUrl,
        "https://news.google.com/rss/search?q=quantum%20computing+when:1d&hl=en-US&gl=US&ceid=US:en",
      );
      assert.equal(res.found, true);
      assert.equal(res.items.length, 8);
      assert.deepEqual(res.items[0], {
        title: "Headline 1",
        link: "https://news.google.com/articles/story-1",
        pubDate: "Mon, 07 Dec 2026 10:00:00 GMT",
        source: "Outlet 1",
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
