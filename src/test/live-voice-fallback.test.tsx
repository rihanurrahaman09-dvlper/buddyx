import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLiveVoice } from "@/hooks/use-live-voice";

describe("useLiveVoice HTTP fallback when WebSocket /api/live fails (e.g. Vercel serverless)", () => {
  const origWebSocket = globalThis.WebSocket;
  const origAudioContext = globalThis.AudioContext;
  const origMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    class FailingWebSocket {
      static readonly OPEN = 1;
      readyState = 0;
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(_url: string) {
        setTimeout(() => {
          this.onerror?.();
          this.onclose?.();
        }, 10);
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    globalThis.WebSocket = FailingWebSocket as unknown as typeof WebSocket;

    class MockAudioContext {
      sampleRate = 16000;
      state = "running";
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createBiquadFilter = () => ({
        type: "",
        frequency: { value: 0, setValueAtTime: vi.fn() },
        gain: { value: 0, setValueAtTime: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
      createGain = () => ({
        gain: { value: 1, setValueAtTime: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
      createMediaStreamSource = () => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
      createScriptProcessor = () => ({
        onaudioprocess: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
    }
    globalThis.AudioContext = MockAudioContext as unknown as typeof AudioContext;

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getAudioTracks: () => [{ enabled: true, addEventListener: vi.fn(), stop: vi.fn() }],
          getTracks: () => [{ stop: vi.fn() }],
        }),
      },
    });
  });

  afterEach(() => {
    globalThis.WebSocket = origWebSocket;
    globalThis.AudioContext = origAudioContext;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: origMediaDevices,
    });
    vi.restoreAllMocks();
  });

  it("falls back to HTTP voice mode cleanly without throwing 'Voice connection failed'", async () => {
    const events: string[] = [];
    const { result } = renderHook(() =>
      useLiveVoice({
        startData: async () => ({ token: "test-token", tz: "UTC" }),
        sendAudioTurn: async () => ({
          ok: true,
          transcript: "Hello",
          reply: "Hi!",
          actions: [],
        }),
        onEvent: (ev) => {
          events.push(ev.type);
        },
      }),
    );

    act(() => {
      result.current.start();
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    expect(result.current.status).toBe("connected");
    expect(result.current.hasConnected).toBe(true);
    expect(result.current.error).toBeNull();
    expect(events).toContain("app.connected");

    // Sending a camera/screen frame succeeds in HTTP voice mode
    expect(result.current.sendVideoFrame("ZmFrZS1qcGVn")).toBe(true);

    act(() => {
      result.current.stop();
    });
    expect(result.current.status).toBe("closed");
  });
});
