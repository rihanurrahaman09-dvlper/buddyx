import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSimilarMediaQuery,
  cleanMediaTitle,
  formatLikedMediaMemory,
  resolveVolumeUpdate,
} from "./media-preferences";

describe("volume target routing & media taste learning", () => {
  it("adjusts only robotVolume when target is 'robot', even while a song is playing", () => {
    const next = resolveVolumeUpdate(
      { robotVolume: 85, mediaVolume: 80 },
      { delta: -25, target: "robot" },
      true,
    );
    assert.equal(next.robotVolume, 60);
    assert.equal(next.mediaVolume, 80);
    assert.equal(next.changedTarget, "robot");
  });

  it("adjusts only mediaVolume when target is 'media' or omitted during playback", () => {
    const explicit = resolveVolumeUpdate(
      { robotVolume: 75, mediaVolume: 80 },
      { level: 40, target: "media" },
      true,
    );
    assert.equal(explicit.robotVolume, 75);
    assert.equal(explicit.mediaVolume, 40);

    const implicitPlaying = resolveVolumeUpdate(
      { robotVolume: 75, mediaVolume: 80 },
      { delta: -20 },
      true,
    );
    assert.equal(implicitPlaying.robotVolume, 75);
    assert.equal(implicitPlaying.mediaVolume, 60);
  });

  it("adjusts robotVolume by default when no song/video is active", () => {
    const next = resolveVolumeUpdate({ robotVolume: 85, mediaVolume: 80 }, { delta: -30 }, false);
    assert.equal(next.robotVolume, 55);
    assert.equal(next.mediaVolume, 80);
  });

  it("cleans noisy YouTube suffixes and builds similar media queries & memory strings", () => {
    assert.equal(
      cleanMediaTitle("Arijit Singh - Kesariya (Official Video) [4K]"),
      "Arijit Singh - Kesariya",
    );
    const query = buildSimilarMediaQuery("Kesariya (Official Video)", "music", [
      "Tum Hi Ho (Lyrics)",
    ]);
    assert.match(query, /Kesariya/);
    assert.match(query, /Tum Hi Ho/);
    assert.match(query, /similar songs/);

    const mem = formatLikedMediaMemory("Night Changes (Official Audio)", "music");
    assert.match(mem, /Night Changes/);
    assert.match(mem, /similar/i);
  });
});
