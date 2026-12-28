import { useCallback, useEffect, useRef, useState } from "react";
import { createBargeInMonitor } from "@/lib/voice-loop";
import { sanitizeUserErrorMessage } from "@/lib/user-messages";
import { clampVoiceTuning, resolveLiveAudioFilterConfig } from "@/lib/voice-tts";
import {
  createSpeechSegmentDetector,
  downsampleTo16kHz,
  encodePcm16WavBase64,
  shouldFallbackFromLiveWsError,
} from "@/lib/voice-turn";
import type { VoiceTuning } from "@/lib/workspace";

export type LiveEvent = {
  type: string;
  reason?: string;
  error?: { message?: string };
  usage?: { seconds?: number };
  finalized?: boolean;
  data?: string;
  [key: string]: unknown;
};

export type VoiceTurnPayload = {
  audioBase64: string;
  tz: string;
  imageBase64?: string;
};

export type VoiceTurnResult =
  | {
      ok: true;
      transcript: string;
      reply: string;
      actions: unknown[];
    }
  | {
      ok: false;
      error: string;
    };

export type VoiceSpeakHandlers = {
  onStart?: () => void;
  onDone?: () => void;
  onBlocked?: () => void;
};

type LiveState = {
  status: "idle" | "connecting" | "connected" | "stopping" | "closed";
  error: string | null;
  hasConnected: boolean;
  finalized: boolean | null;
  muted: boolean;
  playbackBlocked: boolean;
  speaking: boolean;
  audioLevel: number;
};

const initialState: LiveState = {
  status: "idle",
  error: null,
  hasConnected: false,
  finalized: null,
  muted: false,
  playbackBlocked: false,
  speaking: false,
  audioLevel: 0,
};

function floatToPcm16Base64(input: Float32Array): string {
  const pcm = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const sample = Math.max(-1, Math.min(1, input[i] ?? 0));
    pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const float32 = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    float32[i] = (pcm[i] ?? 0) / 0x8000;
  }
  return float32;
}

export function useLiveVoice(
  options: {
    url?: string;
    startData?: () => Promise<{
      token: string;
      tz: string;
      topicId?: string | null;
      recentTurns?: Array<{ role: "user" | "assistant"; text: string }>;
    }>;
    sendAudioTurn?: (payload: VoiceTurnPayload) => Promise<VoiceTurnResult>;
    captureFreshVideoFrame?: () => Promise<string | undefined> | string | undefined;
    speakReply?: (text: string, handlers: VoiceSpeakHandlers) => void;
    stopSpeech?: () => void;
    onEvent?: (event: LiveEvent) => void | Promise<void>;
  } = {},
) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const controller = useRef<ReturnType<typeof createLiveVoice> | null>(null);
  const mounted = useRef(false);
  const latest = useRef(options);
  const [call, setCall] = useState(initialState);

  useEffect(() => {
    latest.current = options;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const voice = controller.current;
      controller.current = null;
      voice?.stop();
    };
  }, []);

  const start = useCallback(() => {
    if (!mounted.current || controller.current) return;
    let endpoint: URL;
    try {
      endpoint = new URL(latest.current.url ?? "/api/live", window.location.href);
      if (endpoint.protocol === "https:") endpoint.protocol = "wss:";
      if (endpoint.protocol === "http:") endpoint.protocol = "ws:";
    } catch {
      setCall((previous) => ({ ...previous, error: "Invalid voice connection URL." }));
      return;
    }

    const voice = createLiveVoice({
      url: endpoint.href,
      startData: () =>
        latest.current.startData?.() ?? Promise.reject(new Error("Sign in to start voice.")),
      ...(latest.current.sendAudioTurn
        ? {
            sendAudioTurn: (payload) => latest.current.sendAudioTurn!(payload),
          }
        : {}),
      ...(latest.current.captureFreshVideoFrame
        ? {
            captureFreshVideoFrame: () => latest.current.captureFreshVideoFrame?.(),
          }
        : {}),
      ...(latest.current.speakReply
        ? {
            speakReply: (text, handlers) => latest.current.speakReply!(text, handlers),
          }
        : {}),
      ...(latest.current.stopSpeech
        ? {
            stopSpeech: () => latest.current.stopSpeech!(),
          }
        : {}),
      onEvent(event) {
        if (!mounted.current || controller.current !== voice) return;
        if (event.type === "app.connected") {
          setCall((previous) => ({
            ...previous,
            status: "connected",
            hasConnected: true,
            error: null,
          }));
        } else if (event.type === "app.stopping") {
          setCall((previous) => ({
            ...previous,
            status: "stopping",
            playbackBlocked: false,
            speaking: false,
            audioLevel: 0,
          }));
        } else if (event.type === "app.closed") {
          controller.current = null;
          setCall((previous) => ({
            ...previous,
            status: "closed",
            muted: false,
            playbackBlocked: false,
            speaking: false,
            audioLevel: 0,
            finalized: event.finalized === true,
          }));
        } else if (event.type === "app.speaking") {
          setCall((previous) => ({
            ...previous,
            speaking: Boolean(event["active"]),
            audioLevel: typeof event["level"] === "number" ? event["level"] : previous.audioLevel,
          }));
        } else if (event.type === "app.level") {
          if (typeof event["level"] === "number") {
            const level = event["level"];
            setCall((previous) => ({ ...previous, audioLevel: level }));
          }
        } else if (event.type === "app.playback.blocked" || event.type === "app.playback.resumed") {
          setCall((previous) => ({
            ...previous,
            playbackBlocked: event.type === "app.playback.blocked",
          }));
        } else if (["app.error", "gateway.error", "error"].includes(event.type)) {
          setCall((previous) => ({
            ...previous,
            error: event.error?.message ?? "Voice request failed.",
          }));
        }
        try {
          void Promise.resolve(latest.current.onEvent?.(event)).catch(() => {
            console.error("Live UI event handler failed");
          });
        } catch {
          console.error("Live UI event handler failed");
        }
      },
    });
    controller.current = voice;
    setCall({ ...initialState, status: "connecting" });
    void voice.start();
  }, []);

  const stop = useCallback(() => {
    controller.current?.stop();
  }, []);
  const setMuted = useCallback((muted: boolean) => {
    if (controller.current?.setMuted(muted)) setCall((previous) => ({ ...previous, muted }));
  }, []);
  const resumePlayback = useCallback(() => {
    void controller.current?.resumePlayback();
  }, []);
  const setVolume = useCallback((level: number) => {
    controller.current?.setVolume(level);
  }, []);
  const setTuning = useCallback((tuning: VoiceTuning) => {
    controller.current?.setTuning(tuning);
  }, []);
  const sendVideoFrame = useCallback((base64Jpeg: string) => {
    return controller.current?.sendVideoFrame(base64Jpeg) ?? false;
  }, []);
  const sendJsonEvent = useCallback((event: object) => {
    return controller.current?.sendJsonEvent(event) ?? false;
  }, []);

  return {
    ...call,
    audioRef,
    start,
    stop,
    setMuted,
    resumePlayback,
    setVolume,
    setTuning,
    sendVideoFrame,
    sendJsonEvent,
  };
}

type LiveOptions = {
  url: string;
  startData: () => Promise<{ token: string; tz: string }>;
  sendAudioTurn?: (payload: VoiceTurnPayload) => Promise<VoiceTurnResult>;
  captureFreshVideoFrame?: () => Promise<string | undefined> | string | undefined;
  speakReply?: (text: string, handlers: VoiceSpeakHandlers) => void;
  stopSpeech?: () => void;
  onEvent: (event: LiveEvent) => void;
};

function createLiveVoice(options: LiveOptions) {
  let state: "idle" | "starting" | "active" | "stopping" | "closed" = "idle";
  let mode: "ws" | "http" = "ws";
  let hasConnected = false;
  let socket: WebSocket | undefined;
  let microphone: MediaStream | undefined;
  let inputCtx: AudioContext | undefined;
  let outputCtx: AudioContext | undefined;
  let outputGain: GainNode | undefined;
  let warmthShelf: BiquadFilterNode | undefined;
  let warmthLowpass: BiquadFilterNode | undefined;
  let gainLevel = 0.85;
  let tuningState: VoiceTuning = clampVoiceTuning();
  let processor: ScriptProcessorNode | undefined;
  let sourceNode: MediaStreamAudioSourceNode | undefined;
  let silentSinkNode: GainNode | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let usageTimer: ReturnType<typeof setInterval> | undefined;
  let speakingPulseTimer: ReturnType<typeof setInterval> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let nextStartTime = 0;
  const activeSources = new Set<AudioBufferSourceNode>();
  let finalized = false;
  let manualStopRequested = false;
  let muted = false;
  let speaking = false;
  let speakingIdleTimer: ReturnType<typeof setTimeout> | undefined;
  let lastLevelEmitAt = 0;
  let authTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let sessionStartedAtMs = 0;
  let latestVideoFrame: { data: string; capturedAt: number } | null = null;
  let lastLiveFramePushAt = 0;
  let processingTurn = false;
  let cooldownUntilMs = 0;
  let turnCounter = 0;
  const bargeInMonitor = createBargeInMonitor({ threshold: 0.18, holdMs: 180 });
  const bargeInPreRoll: string[] = [];
  const speechDetector = createSpeechSegmentDetector();

  async function captureNow(): Promise<string | undefined> {
    const fresh = await options.captureFreshVideoFrame?.();
    if (fresh) {
      const now = Date.now();
      latestVideoFrame = { data: fresh, capturedAt: now };
      lastLiveFramePushAt = now;
      return fresh;
    }
    return undefined;
  }

  function starting() {
    return state === "starting";
  }

  function send(event: object) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
  }

  function sampleRms(samples: Float32Array): number {
    if (samples.length === 0) return 0;
    let sum = 0;
    const step = Math.max(1, Math.floor(samples.length / 128));
    let count = 0;
    for (let i = 0; i < samples.length; i += step) {
      const value = samples[i] ?? 0;
      sum += value * value;
      count++;
    }
    const rms = Math.sqrt(sum / Math.max(1, count));
    return Math.min(1, Number((rms * 4.5).toFixed(2)));
  }

  function setSpeakingState(active: boolean, level?: number) {
    clearTimeout(speakingIdleTimer);
    if (!active) {
      clearInterval(speakingPulseTimer);
      speakingPulseTimer = undefined;
    }
    if (speaking !== active) {
      speaking = active;
      options.onEvent({ type: "app.speaking", active, level: active ? (level ?? 0.45) : 0 });
    } else if (active && typeof level === "number") {
      const now = Date.now();
      if (now - lastLevelEmitAt >= 90) {
        lastLevelEmitAt = now;
        options.onEvent({ type: "app.level", level });
      }
    }
  }

  function clearPlayback() {
    clearTimeout(speakingIdleTimer);
    clearInterval(speakingPulseTimer);
    speakingPulseTimer = undefined;
    bargeInMonitor.reset();
    bargeInPreRoll.length = 0;
    for (const node of activeSources) {
      try {
        node.stop();
      } catch {
        // already stopped
      }
    }
    activeSources.clear();
    nextStartTime = 0;
    setSpeakingState(false, 0);
  }

  function stopAudio() {
    clearPlayback();
    speechDetector.reset();
    processor?.disconnect();
    sourceNode?.disconnect();
    silentSinkNode?.disconnect();
    warmthShelf?.disconnect();
    warmthLowpass?.disconnect();
    outputGain?.disconnect();
    processor = undefined;
    sourceNode = undefined;
    silentSinkNode = undefined;
    warmthShelf = undefined;
    warmthLowpass = undefined;
    outputGain = undefined;
    microphone?.getTracks().forEach((track) => track.stop());
    microphone = undefined;
    void inputCtx?.close().catch(() => {});
    void outputCtx?.close().catch(() => {});
    inputCtx = undefined;
    outputCtx = undefined;
  }

  function detachSocket() {
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // ignore close errors
    }
    socket = undefined;
  }

  function release() {
    if (state === "closed") return;
    state = "closed";
    clearInterval(heartbeat);
    clearInterval(usageTimer);
    clearInterval(speakingPulseTimer);
    clearTimeout(deadline);
    clearTimeout(speakingIdleTimer);
    window.removeEventListener("pagehide", stop);
    if (mode === "http") {
      options.stopSpeech?.();
    }
    stopAudio();
    detachSocket();
    options.onEvent({
      type: "app.closed",
      finalized,
      reason: manualStopRequested ? "manual" : "drop",
    });
  }

  function stop() {
    if (state === "stopping" || state === "closed") return;
    manualStopRequested = true;
    state = "stopping";
    if (mode === "http") {
      options.stopSpeech?.();
      const elapsedSeconds = sessionStartedAtMs
        ? Math.max(0, Math.round((Date.now() - sessionStartedAtMs) / 1000))
        : 0;
      finalized = true;
      options.onEvent({ type: "session.closed", usage: { seconds: elapsedSeconds } });
      options.onEvent({ type: "app.stopping" });
      release();
      return;
    }
    try {
      send({ type: "session.close" });
    } catch {
      return release();
    }
    stopAudio();
    clearInterval(heartbeat);
    clearInterval(usageTimer);
    clearTimeout(deadline);
    deadline = setTimeout(release, 5_000);
    options.onEvent({ type: "app.stopping" });
    if (!socket || socket.readyState !== WebSocket.OPEN) release();
  }

  function setMuted(value: boolean) {
    if (state !== "starting" && state !== "active") return false;
    muted = value;
    if (muted) speechDetector.reset();
    microphone?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
    return true;
  }

  async function resumePlayback() {
    if (state !== "starting" && state !== "active") return;
    if (!outputCtx) {
      options.onEvent({ type: "app.playback.resumed" });
      return;
    }
    try {
      await outputCtx.resume();
      if (outputCtx.state === "running") {
        options.onEvent({ type: "app.playback.resumed" });
      } else {
        options.onEvent({ type: "app.playback.blocked" });
      }
    } catch {
      options.onEvent({ type: "app.playback.blocked" });
    }
  }

  function fail(message: string) {
    if (state === "stopping" || state === "closed") return;
    options.onEvent({ type: "app.error", error: { message } });
    stop();
  }

  function setVolume(level: number) {
    gainLevel = Math.max(0, Math.min(1, level / 100));
    if (outputGain && outputCtx) {
      outputGain.gain.setValueAtTime(gainLevel, outputCtx.currentTime);
    }
  }

  function setTuning(tuning: VoiceTuning) {
    tuningState = clampVoiceTuning(tuning);
    const cfg = resolveLiveAudioFilterConfig(tuningState);
    if (outputCtx) {
      if (warmthShelf) warmthShelf.gain.setValueAtTime(cfg.lowShelfDb, outputCtx.currentTime);
      if (warmthLowpass)
        warmthLowpass.frequency.setValueAtTime(cfg.lowpassHz, outputCtx.currentTime);
      for (const node of activeSources) {
        try {
          node.playbackRate.setValueAtTime(cfg.playbackRate, outputCtx.currentTime);
        } catch {
          // ignore stopped source
        }
      }
    }
  }

  function sendVideoFrame(base64Jpeg: string) {
    if (state !== "active" || !base64Jpeg) return false;
    if (mode === "http") {
      latestVideoFrame = { data: base64Jpeg, capturedAt: Date.now() };
      return true;
    }
    if (socket?.readyState !== WebSocket.OPEN) return false;
    send({ type: "video", data: base64Jpeg });
    return true;
  }

  function sendJsonEvent(event: object) {
    if (state !== "active" || mode !== "ws" || socket?.readyState !== WebSocket.OPEN) return false;
    send(event);
    return true;
  }

  function playChunk(base64: string) {
    if (!outputCtx || (state !== "active" && state !== "starting")) return;
    if (outputCtx.state === "suspended") {
      options.onEvent({ type: "app.playback.blocked" });
    }
    const samples = base64Pcm16ToFloat32(base64);
    if (samples.length === 0) return;
    const level = Math.max(0.22, sampleRms(samples));
    const buffer = outputCtx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);
    const filterCfg = resolveLiveAudioFilterConfig(tuningState);
    const source = outputCtx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = filterCfg.playbackRate;
    if (warmthShelf) {
      source.connect(warmthShelf);
    } else if (outputGain) {
      source.connect(outputGain);
    } else {
      source.connect(outputCtx.destination);
    }
    const now = outputCtx.currentTime;
    const startAt = Math.max(now, nextStartTime);
    nextStartTime = startAt + buffer.duration / filterCfg.playbackRate;
    activeSources.add(source);
    setSpeakingState(true, level);
    source.onended = () => {
      activeSources.delete(source);
      if (activeSources.size === 0) {
        clearTimeout(speakingIdleTimer);
        speakingIdleTimer = setTimeout(() => {
          if (activeSources.size === 0) setSpeakingState(false, 0);
        }, 200);
      }
    };
    source.start(startAt);
  }

  async function handleHttpTurn(wavBase64: string, preCapturedFrame?: string) {
    if (state !== "active" || !options.sendAudioTurn) return;
    processingTurn = true;
    speechDetector.reset();
    options.onEvent({ type: "app.delegation.pending" });

    // Capture the exact frame visible when the user finishes speaking ("talk and show at the same time")
    const freshCaptured = preCapturedFrame ?? (await captureNow());
    const freshImage =
      freshCaptured ??
      (latestVideoFrame && Date.now() - latestVideoFrame.capturedAt <= 1_500
        ? latestVideoFrame.data
        : undefined);

    try {
      const result = await options.sendAudioTurn({
        audioBase64: wavBase64,
        tz: authTz,
        ...(freshImage ? { imageBase64: freshImage } : {}),
      });
      if (state !== "active") return;
      processingTurn = false;

      if (!result.ok) {
        options.onEvent({ type: "app.turn.idle" });
        const fatalKeyOrAuth = /GEMINI_API_KEY|API key|sign in|unauthorized/i.test(result.error);
        if (fatalKeyOrAuth) {
          fail(result.error);
        } else {
          options.onEvent({ type: "app.error", error: { message: result.error } });
          cooldownUntilMs = Date.now() + 800;
        }
        return;
      }

      const transcript = result.transcript.trim();
      if (!transcript) {
        options.onEvent({ type: "app.turn.idle" });
        cooldownUntilMs = Date.now() + 200;
        return;
      }

      const baseMs = turnCounter++ * 3000;
      options.onEvent({
        type: "session.input_transcript.delta",
        delta: transcript,
        start_ms: baseMs,
        end_ms: baseMs + 700,
      });

      for (const action of result.actions) {
        options.onEvent({ type: "app.action", action });
      }

      const reply = result.reply.trim();
      if (!reply) {
        options.onEvent({ type: "app.turn.idle" });
        cooldownUntilMs = Date.now() + 250;
        return;
      }

      options.onEvent({
        type: "session.output_transcript.delta",
        delta: reply,
        start_ms: baseMs + 800,
        end_ms: baseMs + 1600,
      });

      if (options.speakReply) {
        let settledSpeech = false;
        const finishSpeechTurn = () => {
          if (settledSpeech) return;
          settledSpeech = true;
          clearInterval(speakingPulseTimer);
          speakingPulseTimer = undefined;
          if (state === "active") {
            setSpeakingState(false, 0);
            cooldownUntilMs = Date.now() + 250;
            speechDetector.reset();
          }
        };
        const safetyWatchdog = setTimeout(
          finishSpeechTurn,
          Math.min(24_000, Math.max(8_000, reply.length * 115)),
        );
        options.speakReply(reply, {
          onStart: () => {
            if (state !== "active" || settledSpeech) return;
            setSpeakingState(true, 0.5);
            clearInterval(speakingPulseTimer);
            speakingPulseTimer = setInterval(() => {
              if (state === "active" && speaking && !settledSpeech) {
                const wave = Number((0.36 + Math.random() * 0.34).toFixed(2));
                setSpeakingState(true, wave);
              }
            }, 130);
          },
          onDone: () => {
            clearTimeout(safetyWatchdog);
            finishSpeechTurn();
          },
          onBlocked: () => {
            clearTimeout(safetyWatchdog);
            finishSpeechTurn();
            if (state === "active") {
              options.onEvent({ type: "app.playback.blocked" });
            }
          },
        });
      } else {
        cooldownUntilMs = Date.now() + 250;
      }
    } catch {
      if (state !== "active") return;
      processingTurn = false;
      options.onEvent({ type: "app.turn.idle" });
      cooldownUntilMs = Date.now() + 800;
    }
  }

  function startHttpVoiceMode() {
    if (!starting() && state !== "active") return;
    if (!options.sendAudioTurn) {
      fail("Voice connection failed");
      return;
    }
    mode = "http";
    hasConnected = true;
    state = "active";
    sessionStartedAtMs = Date.now();
    clearTimeout(deadline);
    detachSocket();

    if (inputCtx && microphone) {
      void inputCtx.resume().catch(() => {});
      sourceNode = inputCtx.createMediaStreamSource(microphone);
      processor = inputCtx.createScriptProcessor(4096, 1, 1);
      silentSinkNode = inputCtx.createGain();
      silentSinkNode.gain.value = 0;

      const captureSampleRate = inputCtx.sampleRate || 16000;
      processor.onaudioprocess = (e) => {
        if (state !== "active" || muted) return;
        const rawChunk = e.inputBuffer.getChannelData(0);
        const downsampled = downsampleTo16kHz(rawChunk, captureSampleRate, 16000);
        const rms = sampleRms(downsampled);
        const nowMs = Date.now();

        if (speaking) {
          const perfNow = typeof performance !== "undefined" ? performance.now() : nowMs;
          const confirmedBargeIn = bargeInMonitor.evaluate(rms, perfNow, true);
          if (confirmedBargeIn) {
            options.stopSpeech?.();
            setSpeakingState(false, 0);
            cooldownUntilMs = 0;
            bargeInMonitor.reset();
            speechDetector.reset();
            speechDetector.push(downsampled, rms, nowMs);
            options.onEvent({ type: "app.barge_in", level: rms });
          }
          return;
        }

        if (processingTurn || nowMs < cooldownUntilMs) {
          speechDetector.reset();
          return;
        }

        if (nowMs - lastLevelEmitAt >= 90) {
          lastLevelEmitAt = nowMs;
          options.onEvent({ type: "app.level", level: rms });
        }

        const seg = speechDetector.push(downsampled, rms, nowMs);
        if (seg.status === "speaking" && nowMs - lastLiveFramePushAt >= 450) {
          void captureNow();
        } else if (seg.status === "commit") {
          const wavBase64 = encodePcm16WavBase64(seg.audioSamples, 16000);
          void captureNow().then((commitFrame) => handleHttpTurn(wavBase64, commitFrame));
        }
      };

      sourceNode.connect(processor);
      processor.connect(silentSinkNode);
      silentSinkNode.connect(inputCtx.destination);
    }

    usageTimer = setInterval(() => {
      if (state === "active") {
        options.onEvent({
          type: "session.usage.updated",
          usage: { seconds: Math.round((Date.now() - sessionStartedAtMs) / 1000) },
        });
      }
    }, 2_000);

    options.onEvent({
      type: "gateway.session.created",
      session: { id: "http-voice", mode: "http" },
    });
    options.onEvent({ type: "app.connected" });
  }

  function tryWsFallback(errorMessage?: string): boolean {
    if (
      mode === "ws" &&
      !hasConnected &&
      starting() &&
      options.sendAudioTurn &&
      shouldFallbackFromLiveWsError(hasConnected, errorMessage)
    ) {
      startHttpVoiceMode();
      return true;
    }
    return false;
  }

  async function start() {
    if (state !== "idle") return;
    manualStopRequested = false;
    state = "starting";
    window.addEventListener("pagehide", stop);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      microphone = stream;
      if (!starting()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      try {
        inputCtx = new AudioContext({ sampleRate: 16000 });
      } catch {
        inputCtx = new AudioContext();
      }
      try {
        outputCtx = new AudioContext({ sampleRate: 24000 });
      } catch {
        outputCtx = new AudioContext();
      }
      const initialFilter = resolveLiveAudioFilterConfig(tuningState);
      warmthShelf = outputCtx.createBiquadFilter();
      warmthShelf.type = "lowshelf";
      warmthShelf.frequency.value = 260;
      warmthShelf.gain.value = initialFilter.lowShelfDb;

      warmthLowpass = outputCtx.createBiquadFilter();
      warmthLowpass.type = "lowpass";
      warmthLowpass.frequency.value = initialFilter.lowpassHz;

      outputGain = outputCtx.createGain();
      outputGain.gain.value = gainLevel;

      warmthShelf.connect(warmthLowpass);
      warmthLowpass.connect(outputGain);
      outputGain.connect(outputCtx.destination);
      await outputCtx.resume().catch(() => {});
      if (outputCtx.state === "suspended") {
        options.onEvent({ type: "app.playback.blocked" });
      }

      for (const track of stream.getAudioTracks()) {
        track.enabled = !muted;
        track.addEventListener("ended", stop);
      }

      const auth = await options.startData();
      authTz = auth.tz || authTz;
      if (!starting()) return;

      try {
        socket = new WebSocket(options.url);
      } catch {
        if (tryWsFallback("Voice connection failed")) return;
        fail("Voice connection failed");
        return;
      }

      deadline = setTimeout(() => {
        if (tryWsFallback("Voice session did not start")) return;
        fail("Voice session did not start");
      }, 15_000);

      socket.onopen = () => {
        if (!starting() || mode !== "ws") return release();
        send({ type: "app.start", ...auth });
      };

      socket.onmessage = ({ data }) => {
        if (mode !== "ws") return;
        try {
          const event: LiveEvent = JSON.parse(data);
          if (event.type === "session.started") {
            if (starting()) {
              hasConnected = true;
              state = "active";
              clearTimeout(deadline);
              if (inputCtx && microphone) {
                sourceNode = inputCtx.createMediaStreamSource(microphone);
                processor = inputCtx.createScriptProcessor(4096, 1, 1);
                silentSinkNode = inputCtx.createGain();
                silentSinkNode.gain.value = 0;
                processor.onaudioprocess = (e) => {
                  if (state !== "active" || muted) return;
                  const rawChunk = e.inputBuffer.getChannelData(0);
                  const chunk = downsampleTo16kHz(rawChunk, inputCtx?.sampleRate ?? 16000, 16000);
                  const rms = sampleRms(chunk);
                  const pcmBase64 = floatToPcm16Base64(chunk);

                  if (!speaking) {
                    bargeInMonitor.reset();
                    bargeInPreRoll.length = 0;
                    const now = Date.now();
                    if (now - lastLevelEmitAt >= 100) {
                      lastLevelEmitAt = now;
                      options.onEvent({ type: "app.level", level: rms });
                    }
                    // Synchronize live vision frame right while the user is actively speaking
                    if (rms >= 0.045 && now - lastLiveFramePushAt >= 420) {
                      lastLiveFramePushAt = now;
                      void captureNow().then((frame) => {
                        if (frame) sendVideoFrame(frame);
                      });
                    }
                    send({ type: "audio", data: pcmBase64 });
                    return;
                  }

                  // While AI is speaking: require >= 180ms continuous speech above threshold before interrupting
                  const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
                  const confirmedBargeIn = bargeInMonitor.evaluate(rms, nowMs, true);
                  if (confirmedBargeIn) {
                    const buffered = bargeInPreRoll.splice(0, bargeInPreRoll.length);
                    clearPlayback();
                    options.onEvent({ type: "app.barge_in", level: rms });
                    const wallNow = Date.now();
                    if (wallNow - lastLiveFramePushAt >= 300) {
                      lastLiveFramePushAt = wallNow;
                      void captureNow().then((frame) => {
                        if (frame) sendVideoFrame(frame);
                      });
                    }
                    for (const frame of buffered) {
                      send({ type: "audio", data: frame });
                    }
                    send({ type: "audio", data: pcmBase64 });
                  } else if (rms >= 0.18) {
                    bargeInPreRoll.push(pcmBase64);
                    if (bargeInPreRoll.length > 5) bargeInPreRoll.shift();
                  } else {
                    bargeInPreRoll.length = 0;
                  }
                };
                sourceNode.connect(processor);
                processor.connect(silentSinkNode);
                silentSinkNode.connect(inputCtx.destination);
              }
              heartbeat = setInterval(() => {
                if (state === "active") send({ type: "gateway.heartbeat" });
              }, 15_000);
              options.onEvent({ type: "app.connected" });
            }
          } else if (event.type === "audio" && typeof event.data === "string") {
            playChunk(event.data);
          } else if (event.type === "interrupted") {
            clearPlayback();
          } else if (event.type === "session.closed") {
            finalized =
              typeof event.usage?.seconds === "number" &&
              Number.isFinite(event.usage.seconds) &&
              event.usage.seconds >= 0;
            options.onEvent(event);
            return release();
          } else if (event.type === "app.error" || event.type === "gateway.error") {
            const errMsg = event.error?.message;
            if (tryWsFallback(errMsg)) return;
            options.onEvent(event);
            return stop();
          }
          options.onEvent(event);
        } catch {
          if (tryWsFallback("Invalid voice event")) return;
          fail("Invalid voice event");
        }
      };

      socket.onerror = () => {
        if (tryWsFallback("Voice connection failed")) return;
        fail("Voice connection failed");
      };
      socket.onclose = () => {
        if (mode !== "ws") return;
        if (tryWsFallback("Voice control connection closed")) return;
        if (state !== "stopping" && state !== "closed") {
          options.onEvent({
            type: "app.error",
            error: { message: "Voice control connection closed" },
          });
        }
        release();
      };
    } catch (error) {
      fail(sanitizeUserErrorMessage(error, "Microphone could not start. Please try again."));
    }
  }

  return {
    start,
    stop,
    setMuted,
    resumePlayback,
    setVolume,
    setTuning,
    sendVideoFrame,
    sendJsonEvent,
  };
}
