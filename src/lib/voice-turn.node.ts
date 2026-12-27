import assert from "node:assert/strict";
import test from "node:test";
import { validateLiveUpgrade } from "./live-relay.server";
import {
  createSpeechSegmentDetector,
  downsampleTo16kHz,
  encodePcm16WavBytes,
  isBlankVoiceTranscript,
  shouldFallbackFromLiveWsError,
} from "./voice-turn";

test("downsampleTo16kHz reduces 48kHz audio cleanly by 3x", () => {
  const input = new Float32Array(4800).fill(0.25);
  const out = downsampleTo16kHz(input, 48000, 16000);
  assert.equal(out.length, 1600);
  assert.ok(Math.abs((out[0] ?? 0) - 0.25) < 1e-4);
});

test("encodePcm16WavBytes emits valid RIFF/WAVE header and Int16 payload", () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const wav = encodePcm16WavBytes(samples, 16000);
  assert.equal(wav.length, 44 + samples.length * 2);
  const ascii = (start: number, len: number) =>
    Buffer.from(wav.subarray(start, start + len)).toString("ascii");
  assert.equal(ascii(0, 4), "RIFF");
  assert.equal(ascii(8, 4), "WAVE");
  assert.equal(ascii(12, 4), "fmt ");
  assert.equal(ascii(36, 4), "data");
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getInt16(44, true), 0);
  assert.ok(view.getInt16(48, true) < -16000);
});

test("createSpeechSegmentDetector commits utterance after silence and ignores brief noise spikes", () => {
  const detector = createSpeechSegmentDetector({
    speechThreshold: 0.08,
    silenceEndMs: 1000,
    minSpeechMs: 300,
    preRollFrames: 1,
  });
  const frame = new Float32Array(1600).fill(0.1);

  // Brief 100ms click followed by 1s silence should NOT commit
  assert.equal(detector.push(frame, 0.02, 0).status, "idle");
  assert.equal(detector.push(frame, 0.2, 100).status, "speaking");
  assert.equal(detector.push(frame, 0.02, 200).status, "speaking");
  assert.equal(detector.push(frame, 0.02, 1200).status, "idle");

  // Full spoken phrase >= 300ms active speech followed by 1000ms silence commits with pre-roll
  assert.equal(detector.push(frame, 0.01, 2000).status, "idle");
  assert.equal(detector.push(frame, 0.25, 2200).status, "speaking");
  assert.equal(detector.push(frame, 0.3, 2400).status, "speaking");
  assert.equal(detector.push(frame, 0.25, 2600).status, "speaking");
  const ended = detector.push(frame, 0.01, 3700);
  assert.equal(ended.status, "commit");
  if (ended.status === "commit") {
    // 1 pre-roll + 3 speech + 1 end silence = 5 frames
    assert.equal(ended.audioSamples.length, 1600 * 5);
  }
});

test("shouldFallbackFromLiveWsError activates HTTP fallback on Vercel WebSocket upgrade failure", () => {
  assert.equal(shouldFallbackFromLiveWsError(false, "Voice connection failed"), true);
  assert.equal(shouldFallbackFromLiveWsError(false, "Voice control connection closed"), true);
  assert.equal(shouldFallbackFromLiveWsError(false, "Voice session did not start"), true);
  assert.equal(shouldFallbackFromLiveWsError(true, "Voice connection failed"), false);
  assert.equal(
    shouldFallbackFromLiveWsError(false, "GEMINI_API_KEY is missing from the server environment."),
    false,
  );
  assert.equal(shouldFallbackFromLiveWsError(false, "Please sign in again."), false);
});

test("isBlankVoiceTranscript filters empty and silence markers while keeping real speech", () => {
  assert.equal(isBlankVoiceTranscript(""), true);
  assert.equal(isBlankVoiceTranscript("   [silence]  "), true);
  assert.equal(isBlankVoiceTranscript("(background noise)..."), true);
  assert.equal(isBlankVoiceTranscript("What is the weather in Dhaka?"), false);
});

test("validateLiveUpgrade allows TLS-terminated proxy and x-forwarded-host origins and rejects foreign origins", () => {
  const proxiedReq = new Request("http://localhost:3000/api/live", {
    headers: {
      origin: "https://ais-pre-example.run.app",
      "x-forwarded-host": "ais-pre-example.run.app",
      upgrade: "websocket",
    },
  });
  assert.equal(validateLiveUpgrade(proxiedReq), null);

  const foreignReq = new Request("https://ais-pre-example.run.app/api/live", {
    headers: {
      origin: "https://evil.example.com",
      host: "ais-pre-example.run.app",
      upgrade: "websocket",
    },
  });
  assert.equal(validateLiveUpgrade(foreignReq)?.status, 403);
});
