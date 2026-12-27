export const DEFAULT_VOICE_SAMPLE_RATE = 16000;

export function downsampleTo16kHz(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate = DEFAULT_VOICE_SAMPLE_RATE,
): Float32Array {
  if (
    samples.length === 0 ||
    !Number.isFinite(inputSampleRate) ||
    inputSampleRate <= 0 ||
    Math.abs(inputSampleRate - targetSampleRate) < 100
  ) {
    return samples;
  }
  if (inputSampleRate < targetSampleRate) {
    return samples;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(outputLength);

  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outputLength) {
    const nextOffsetBuffer = Math.min(samples.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += samples[i] ?? 0;
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : (samples[offsetBuffer] ?? 0);
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function encodePcm16WavBytes(
  samples: Float32Array,
  sampleRate = DEFAULT_VOICE_SAMPLE_RATE,
): Uint8Array {
  const numSamples = samples.length;
  const dataByteLength = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // Block align = channels * bytesPerSample
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function encodePcm16WavBase64(
  samples: Float32Array,
  sampleRate = DEFAULT_VOICE_SAMPLE_RATE,
): string {
  return bytesToBase64(encodePcm16WavBytes(samples, sampleRate));
}

export function mergeFloat32Chunks(chunks: readonly Float32Array[]): Float32Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

export type SpeechSegmentDetectorOptions = {
  speechThreshold?: number;
  silenceEndMs?: number;
  minSpeechMs?: number;
  maxUtteranceMs?: number;
  preRollFrames?: number;
};

export type SpeechSegmentResult =
  { status: "idle" } | { status: "speaking" } | { status: "commit"; audioSamples: Float32Array };

export function createSpeechSegmentDetector(options: SpeechSegmentDetectorOptions = {}) {
  const speechThreshold = options.speechThreshold ?? 0.045;
  const silenceEndMs = options.silenceEndMs ?? 950;
  const minSpeechMs = options.minSpeechMs ?? 280;
  const maxUtteranceMs = options.maxUtteranceMs ?? 18000;
  const preRollCount = options.preRollFrames ?? 3;

  let active = false;
  let startedAtMs = 0;
  let lastSpeechAtMs = 0;
  let activeSpeechDurationMs = 0;
  let lastFrameAtMs: number | null = null;
  const preRoll: Float32Array[] = [];
  const recorded: Float32Array[] = [];

  function reset() {
    active = false;
    startedAtMs = 0;
    lastSpeechAtMs = 0;
    activeSpeechDurationMs = 0;
    lastFrameAtMs = null;
    preRoll.length = 0;
    recorded.length = 0;
  }

  return {
    push(samples16k: Float32Array, level: number, nowMs: number): SpeechSegmentResult {
      const frameDeltaMs =
        lastFrameAtMs !== null
          ? Math.max(20, Math.min(400, nowMs - lastFrameAtMs))
          : Math.round((samples16k.length / DEFAULT_VOICE_SAMPLE_RATE) * 1000);
      lastFrameAtMs = nowMs;

      const isSpeech = level >= speechThreshold;

      if (!active) {
        if (isSpeech) {
          active = true;
          startedAtMs = nowMs;
          lastSpeechAtMs = nowMs;
          activeSpeechDurationMs = frameDeltaMs;
          for (const frame of preRoll) recorded.push(frame);
          preRoll.length = 0;
          recorded.push(new Float32Array(samples16k));
          return { status: "speaking" };
        }
        if (preRollCount > 0) {
          preRoll.push(new Float32Array(samples16k));
          if (preRoll.length > preRollCount) preRoll.shift();
        }
        return { status: "idle" };
      }

      recorded.push(new Float32Array(samples16k));
      if (isSpeech) {
        lastSpeechAtMs = nowMs;
        activeSpeechDurationMs += frameDeltaMs;
      }

      const silentForMs = nowMs - lastSpeechAtMs;
      const totalElapsedMs = nowMs - startedAtMs;

      if (silentForMs >= silenceEndMs || totalElapsedMs >= maxUtteranceMs) {
        if (activeSpeechDurationMs < minSpeechMs) {
          reset();
          return { status: "idle" };
        }
        const audioSamples = mergeFloat32Chunks(recorded);
        reset();
        return { status: "commit", audioSamples };
      }

      return { status: "speaking" };
    },
    reset,
    isSpeaking() {
      return active;
    },
  };
}

export function shouldFallbackFromLiveWsError(hasConnected: boolean, message?: string): boolean {
  if (hasConnected) return false;
  if (message) {
    if (
      /GEMINI_API_KEY|API.?key|sign in|unauthorized|permission|microphone|denied|not-allowed/i.test(
        message,
      )
    ) {
      return false;
    }
  }
  return true;
}

export function isBlankVoiceTranscript(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  const stripped = cleaned
    .replace(/\[(?:silence|noise|inaudible|music|blank_audio|static|cough|sigh|laughter)\]/gi, "")
    .replace(/\((?:silence|noise|inaudible|music|static|background noise)\)/gi, "")
    .replace(/[.\s,!?…-]+/g, "")
    .trim();
  return stripped.length === 0;
}
