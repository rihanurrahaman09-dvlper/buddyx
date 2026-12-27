import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cosineSimilarity, extractCandidateMediaUrls, rankSemanticMatches } from "./search-math";

describe("cosineSimilarity & semantic ranking", () => {
  it("computes cosine similarity accurately for aligned, orthogonal, and zero vectors", () => {
    assert.equal(Math.round(cosineSimilarity([1, 0, 0], [1, 0, 0]) * 1000), 1000);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
    assert.equal(cosineSimilarity([], [1, 2]), 0);
    assert.equal(cosineSimilarity([0, 0], [0, 0]), 0);
  });

  it("ranks candidates by descending similarity and filters below minScore", () => {
    const ranked = rankSemanticMatches(
      [1, 0, 0],
      [
        { item: "low", label: "low", vector: [0.1, 0.99, 0] },
        { item: "best", label: "best", vector: [0.95, 0.05, 0] },
        { item: "mid", label: "mid", vector: [0.6, 0.8, 0] },
      ],
      { minScore: 0.25, limit: 2 },
    );
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0]?.item, "best");
    assert.equal(ranked[1]?.item, "mid");
  });

  it("extracts unique YouTube watch URLs and skips excluded tracks", () => {
    const html = `
      "videoRenderer":{"videoId":"abc12345678"}
      "videoRenderer":{"videoId":"abc12345678"}
      "videoRenderer":{"videoId":"xyz98765432"}
      "videoId":"qrs55566677"
    `;
    const first = extractCandidateMediaUrls(html);
    assert.deepEqual(first, [
      "https://www.youtube.com/watch?v=abc12345678",
      "https://www.youtube.com/watch?v=xyz98765432",
      "https://www.youtube.com/watch?v=qrs55566677",
    ]);

    const nextOnly = extractCandidateMediaUrls(html, [
      "https://www.youtube.com/watch?v=abc12345678",
    ]);
    assert.deepEqual(nextOnly, [
      "https://www.youtube.com/watch?v=xyz98765432",
      "https://www.youtube.com/watch?v=qrs55566677",
    ]);
  });
});
