import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeWeatherCode, parseNewsRssXml } from "./realtime-parser";

describe("realtime parsers", () => {
  it("maps WMO weather codes cleanly", () => {
    assert.equal(describeWeatherCode(0), "Clear sky");
    assert.equal(describeWeatherCode(63), "Moderate rain");
    assert.equal(describeWeatherCode(95), "Thunderstorm");
    assert.equal(describeWeatherCode(undefined), "Current conditions");
  });

  it("extracts headlines cleanly from RSS XML", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss><channel>
        <item>
          <title><![CDATA[AI Science &amp; Tech Update]]></title>
          <link>https://news.google.com/rss/articles/abc</link>
          <pubDate>Sat, 06 Dec 2026 10:00:00 GMT</pubDate>
          <source>Reuters</source>
        </item>
        <item>
          <title>Invalid Local Link</title>
          <link>javascript:alert(1)</link>
        </item>
      </channel></rss>`;
    const parsed = parseNewsRssXml(xml, 5);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.title, "AI Science & Tech Update");
    assert.equal(parsed[0]?.source, "Reuters");
    assert.equal(parsed[0]?.url, "https://news.google.com/rss/articles/abc");
  });
});
