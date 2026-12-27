import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCaptureFilename,
  detectDeviceCaptureCapabilities,
  detectExplicitCaptureIntent,
  folderForCaptureKind,
  normalizeCaptureTargetFromAction,
  pickRecordingStrategy,
  pickScreenshotStrategy,
  requiresUserGestureOrUnsupported,
} from "./pc-capture";

test("buildCaptureFilename selects matching file extensions across desktop and iOS Safari MIME types", () => {
  const fixedDate = new Date(2026, 11, 10, 14, 5, 9);
  assert.equal(
    buildCaptureFilename("screenshot", fixedDate),
    "buddyx-screenshot-20261210-140509.png",
  );
  assert.equal(
    buildCaptureFilename("camera_video", "video/mp4", fixedDate),
    "buddyx-camera-video-20261210-140509.mp4",
  );
  assert.equal(
    buildCaptureFilename("mic_audio", "audio/mp4", fixedDate),
    "buddyx-mic-recording-20261210-140509.m4a",
  );
  assert.equal(
    buildCaptureFilename("screen_video", "video/webm;codecs=vp9,opus", fixedDate),
    "buddyx-screen-recording-20261210-140509.webm",
  );
  assert.equal(
    buildCaptureFilename("mic_audio", "audio/ogg;codecs=opus", fixedDate),
    "buddyx-mic-recording-20261210-140509.ogg",
  );
});

test("detectDeviceCaptureCapabilities disables OS display-capture on iOS and Android phones", () => {
  const iphone = detectDeviceCaptureCapabilities({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    maxTouchPoints: 5,
    hasDisplayMedia: false,
    hasUserMedia: true,
    hasMediaRecorder: true,
    innerWidth: 390,
  });
  assert.equal(iphone.isMobile, true);
  assert.equal(iphone.isIOS, true);
  assert.equal(iphone.hasDisplayCapture, false);
  assert.equal(iphone.hasCameraCapture, true);

  const androidPhone = detectDeviceCaptureCapabilities({
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36",
    maxTouchPoints: 5,
    hasDisplayMedia: false,
    hasUserMedia: true,
    hasMediaRecorder: true,
    innerWidth: 412,
  });
  assert.equal(androidPhone.isMobile, true);
  assert.equal(androidPhone.isAndroid, true);
  assert.equal(androidPhone.hasDisplayCapture, false);

  const desktop = detectDeviceCaptureCapabilities({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0",
    maxTouchPoints: 0,
    hasDisplayMedia: true,
    hasUserMedia: true,
    hasMediaRecorder: true,
    hasUserActivation: false,
    innerWidth: 1440,
  });
  assert.equal(desktop.isMobile, false);
  assert.equal(desktop.hasDisplayCapture, true);
});

test("pickScreenshotStrategy & pickRecordingStrategy adapt across voice desktop vs mobile", () => {
  const mobileCaps = detectDeviceCaptureCapabilities({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148",
    maxTouchPoints: 5,
    hasDisplayMedia: false,
    hasUserMedia: true,
    hasMediaRecorder: true,
    hasUserActivation: false,
    innerWidth: 390,
  });

  assert.equal(pickScreenshotStrategy(mobileCaps, { fromVoice: true }), "app_view_only");
  assert.equal(
    pickRecordingStrategy("screen", mobileCaps, { fromVoice: true }),
    "app_view_fallback",
  );
  assert.equal(pickRecordingStrategy("camera", mobileCaps, { fromVoice: true }), "camera");
  assert.equal(pickRecordingStrategy("system_audio", mobileCaps, { fromVoice: true }), "mic");

  const desktopVoiceCaps = detectDeviceCaptureCapabilities({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0",
    hasDisplayMedia: true,
    hasUserMedia: true,
    hasMediaRecorder: true,
    hasUserActivation: false,
    innerWidth: 1440,
  });

  assert.equal(
    pickScreenshotStrategy(desktopVoiceCaps, { fromVoice: true }),
    "app_view_with_prompt",
  );
  assert.equal(
    pickScreenshotStrategy(desktopVoiceCaps, {
      fromVoice: true,
      hasPersistedScreenStream: true,
    }),
    "live_stream",
  );
  assert.equal(
    pickRecordingStrategy("screen", desktopVoiceCaps, { fromVoice: true }),
    "prompt_display_media",
  );
  assert.equal(
    pickRecordingStrategy(
      "screen",
      { ...desktopVoiceCaps, hasUserActivation: true },
      { fromVoice: false },
    ),
    "display_media",
  );
  assert.equal(pickRecordingStrategy("mic", desktopVoiceCaps, { fromVoice: true }), "mic");
});

test("folderForCaptureKind separates screenshots, videos, and audio into dedicated folders", () => {
  assert.equal(folderForCaptureKind("screenshot"), "Captures Pics");
  assert.equal(folderForCaptureKind("screen_video"), "Captures Videos");
  assert.equal(folderForCaptureKind("camera_video"), "Captures Videos");
  assert.equal(folderForCaptureKind("mic_audio"), "Captures Audio");
  assert.equal(folderForCaptureKind("system_audio"), "Captures Audio");
});

test("detectExplicitCaptureIntent catches English and Bangla capture commands accurately", () => {
  assert.deepEqual(detectExplicitCaptureIntent("Take a screenshot of my screen"), {
    target: "screenshot",
    action: "take",
  });
  assert.deepEqual(detectExplicitCaptureIntent("স্ক্রিনশট নাও"), {
    target: "screenshot",
    action: "take",
  });
  assert.deepEqual(detectExplicitCaptureIntent("Start video recording"), {
    target: "screen_recording",
    action: "start",
  });
  assert.deepEqual(detectExplicitCaptureIntent("Start video recording", { isMobileHint: true }), {
    target: "camera_recording",
    action: "start",
  });
  assert.deepEqual(detectExplicitCaptureIntent("Record a camera video"), {
    target: "camera_recording",
    action: "start",
  });
  assert.deepEqual(detectExplicitCaptureIntent("Record my microphone"), {
    target: "mic_recording",
    action: "start",
  });
  assert.deepEqual(detectExplicitCaptureIntent("Record the sound playing on my PC"), {
    target: "system_audio_recording",
    action: "start",
  });
  assert.deepEqual(detectExplicitCaptureIntent("Stop recording now"), {
    target: "screen_recording",
    action: "stop",
  });
  assert.equal(detectExplicitCaptureIntent("How do I take a screenshot in Windows?"), null);
  assert.equal(detectExplicitCaptureIntent("Do not take a screenshot"), null);
});

test("normalizeCaptureTargetFromAction & requiresUserGestureOrUnsupported handle variants", () => {
  assert.equal(normalizeCaptureTargetFromAction("camera_recording"), "camera");
  assert.equal(normalizeCaptureTargetFromAction("system_audio_recording"), "system_audio");
  assert.equal(
    requiresUserGestureOrUnsupported(
      Object.assign(new Error("Disallowed by permissions policy"), { name: "NotAllowedError" }),
    ),
    true,
  );
  assert.equal(
    requiresUserGestureOrUnsupported(
      Object.assign(new Error("User activation required"), { name: "InvalidStateError" }),
    ),
    true,
  );
});
