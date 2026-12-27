import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyMediaCommand,
  createManagedMedia,
  deriveLinkTitle,
  isAudioMode,
  MEDIA_IDLE_TO_WAKE_MS,
  resolveLinkEmbed,
} from "./media-state";

describe("media-state machine", () => {
  it("separates music (audio mode) from video mode cleanly", () => {
    assert.equal(isAudioMode("music"), true);
    assert.equal(isAudioMode("video"), false);
    assert.equal(MEDIA_IDLE_TO_WAKE_MS, 30_000);
  });

  it("handles direct play -> pause -> resume -> close transitions cleanly", () => {
    const started = createManagedMedia(
      "lofi beats",
      "music",
      "https://www.youtube.com/watch?v=abc12345678",
    );
    assert.equal(started.playback, "playing");

    const paused = applyMediaCommand(started, "pause");
    assert.equal(paused.next?.playback, "paused");

    const resumed = applyMediaCommand(paused.next, "resume");
    assert.equal(resumed.next?.playback, "playing");

    const closed = applyMediaCommand(resumed.next, "close");
    assert.equal(closed.next, null);
  });

  it("tracks excluded URLs cleanly when searching next track", () => {
    const started = createManagedMedia(
      "relaxing rain",
      "video",
      "https://www.youtube.com/watch?v=vid11111111",
    );

    const nextResult = applyMediaCommand(started, "next");
    assert.equal(nextResult.needsNextSearch, true);
    assert.deepEqual(nextResult.excludeUrls, ["https://www.youtube.com/watch?v=vid11111111"]);
  });

  it("switches smoothly between audio and video mode mid-playback without changing sessionId", () => {
    const audio = createManagedMedia(
      "night sky song",
      "music",
      "https://www.youtube.com/watch?v=vid22222222",
    );
    const asVideo = applyMediaCommand(audio, "switch_to_video");
    assert.equal(asVideo.next?.media, "video");
    assert.equal(asVideo.next?.url, "https://www.youtube.com/watch?v=vid22222222");
    assert.equal(asVideo.next?.sessionId, audio.sessionId);
    assert.equal(asVideo.next?.playback, "playing");

    const backToAudio = applyMediaCommand(asVideo.next, "switch_to_audio");
    assert.equal(backToAudio.next?.media, "music");
    assert.equal(backToAudio.next?.sessionId, audio.sessionId);
    assert.equal(backToAudio.next?.playback, "playing");
  });

  it("resolves Vimeo, Google Drive, YouTube, direct audio, and invalid links cleanly", () => {
    assert.deepEqual(resolveLinkEmbed("https://vimeo.com/123456789"), {
      kind: "iframe",
      src: "https://player.vimeo.com/video/123456789?autoplay=1",
    });
    assert.deepEqual(resolveLinkEmbed("https://drive.google.com/file/d/abcDEF123/view"), {
      kind: "iframe",
      src: "https://drive.google.com/file/d/abcDEF123/preview",
    });
    assert.equal(resolveLinkEmbed("https://youtu.be/dQw4w9WgXcQ")?.kind, "youtube");
    assert.equal(resolveLinkEmbed("https://example.com/study_beats.mp3")?.kind, "audio");
    assert.equal(resolveLinkEmbed("javascript:alert(1)"), null);
    assert.equal(deriveLinkTitle("https://example.com/study-lofi_track.mp3"), "study lofi track");
  });
});
