import { DEFAULT_KOKORO_VOICE, isKokoroVoiceId } from "./lib/kokoro-voice";

const MODEL_ID = "onnx-community/Kokoro-82M-ONNX";
const KOKORO_CDN_URLS = [
  "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js",
  "https://unpkg.com/kokoro-js@1.2.1/dist/kokoro.web.js",
] as const;

interface KokoroGeneratedAudio {
  toWav: () => ArrayBuffer;
}

interface KokoroTTSInstance {
  generate: (
    text: string,
    options: { voice: string; speed: number },
  ) => Promise<KokoroGeneratedAudio>;
}

interface KokoroTTSModule {
  KokoroTTS: {
    from_pretrained: (
      modelId: string,
      options: {
        dtype?: string;
        device?: string;
        progress_callback?: (info: { progress?: number; status?: string }) => void;
      },
    ) => Promise<KokoroTTSInstance>;
  };
}

type WorkerOutgoingMessage =
  | { status: "loading"; progress: number }
  | { status: "ready" }
  | { status: "audio"; id: string; audio: ArrayBuffer; mimeType: string; text: string }
  | { status: "error"; id?: string; message: string };

type WorkerIncomingMessage =
  { type: "init" } | { type: "generate"; id: string; text: string; voice?: string; speed?: number };

function postToHost(message: WorkerOutgoingMessage, transfer: Transferable[] = []) {
  const workerSelf = self as unknown as {
    postMessage: (data: WorkerOutgoingMessage, transfer?: Transferable[]) => void;
  };
  workerSelf.postMessage(message, transfer);
}

let modelInstance: KokoroTTSInstance | null = null;
let loadingPromise: Promise<KokoroTTSInstance> | null = null;
let kokoroModulePromise: Promise<KokoroTTSModule["KokoroTTS"]> | null = null;

async function loadKokoroLibrary(): Promise<KokoroTTSModule["KokoroTTS"]> {
  if (kokoroModulePromise) return kokoroModulePromise;

  kokoroModulePromise = (async () => {
    let lastError: unknown = null;
    for (const url of KOKORO_CDN_URLS) {
      try {
        const mod = (await import(/* @vite-ignore */ url)) as KokoroTTSModule;
        if (typeof mod?.KokoroTTS?.from_pretrained === "function") {
          return mod.KokoroTTS;
        }
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error("Unable to load Kokoro-82M runtime from CDN");
  })().catch((err) => {
    kokoroModulePromise = null;
    throw err;
  });

  return kokoroModulePromise;
}

async function ensureModelLoaded(): Promise<KokoroTTSInstance> {
  if (modelInstance) return modelInstance;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    postToHost({ status: "loading", progress: 0 });
    const KokoroTTS = await loadKokoroLibrary();

    const progress_callback = (info: { progress?: number; status?: string }) => {
      if (typeof info.progress === "number" && Number.isFinite(info.progress)) {
        postToHost({
          status: "loading",
          progress: Math.max(0, Math.min(100, Math.round(info.progress))),
        });
      }
    };

    try {
      const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: "q8",
        progress_callback,
      });
      modelInstance = tts;
      postToHost({ status: "ready" });
      return tts;
    } catch {
      // Fallback explicitly to WASM if WebGPU / auto backend fails on host device
      const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: "q8",
        device: "wasm",
        progress_callback,
      });
      modelInstance = tts;
      postToHost({ status: "ready" });
      return tts;
    }
  })().catch((err: unknown) => {
    loadingPromise = null;
    const message = err instanceof Error ? err.message : "Failed to load Kokoro-82M model";
    postToHost({ status: "error", message });
    throw err;
  });

  return loadingPromise;
}

// Start loading Kokoro-82M-ONNX immediately when worker boots
void ensureModelLoaded().catch(() => {});

self.addEventListener("message", (event: MessageEvent<WorkerIncomingMessage>) => {
  const payload = event.data;
  if (!payload || typeof payload !== "object") return;

  if (payload.type === "init") {
    if (modelInstance) {
      postToHost({ status: "ready" });
    } else {
      void ensureModelLoaded().catch(() => {});
    }
    return;
  }

  if (payload.type === "generate") {
    const cleanText = payload.text.trim();
    if (!cleanText) return;
    const chosenVoice =
      payload.voice && isKokoroVoiceId(payload.voice) ? payload.voice : DEFAULT_KOKORO_VOICE;
    const chosenSpeed =
      typeof payload.speed === "number" && Number.isFinite(payload.speed)
        ? Math.max(0.7, Math.min(1.4, payload.speed))
        : 1;

    void (async () => {
      try {
        const tts = await ensureModelLoaded();
        const rawAudio = await tts.generate(cleanText, {
          voice: chosenVoice,
          speed: chosenSpeed,
        });
        const wav = rawAudio.toWav();
        postToHost(
          {
            status: "audio",
            id: payload.id,
            audio: wav,
            mimeType: "audio/wav",
            text: cleanText,
          },
          [wav],
        );
      } catch (err) {
        postToHost({
          status: "error",
          id: payload.id,
          message: err instanceof Error ? err.message : "Kokoro synthesis failed",
        });
      }
    })();
  }
});
