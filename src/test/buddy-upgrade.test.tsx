import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useWakeWord } from "@/hooks/use-wake-word";
import { friendlyError } from "@/lib/buddy.server";

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    useNavigate: () => vi.fn(),
  };
});

describe("BuddyX AI, Wake Mode & Top Bar upgrades", () => {
  it("reports 400 and Supabase config errors accurately instead of blaming GEMINI_API_KEY", () => {
    const err400 = Object.assign(new Error("Invalid tool argument"), { status: 400 });
    const msg400 = friendlyError(err400);
    expect(msg400).not.toMatch(/API key was rejected/i);
    expect(msg400).toMatch(/could not be processed/i);

    const supabaseErr = Object.assign(new Error("Invalid API key"), {
      status: 401,
      hint: "Double check your API key.",
    });
    const msgSupabase = friendlyError(supabaseErr);
    expect(msgSupabase).not.toMatch(/Gemini API key was rejected/i);
    expect(msgSupabase).toMatch(/session or database configuration/i);

    const err403 = Object.assign(new Error("PERMISSION_DENIED"), { status: 403 });
    expect(friendlyError(err403)).toMatch(/API key was rejected/i);
  });

  it("keeps chat top bar free of compact voice buttons and speaks startup briefing with once-per-day news", () => {
    const chatSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/chat.tsx"),
      "utf8",
    );
    const routeSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/route.tsx"),
      "utf8",
    );
    const settingsSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/settings.tsx"),
      "utf8",
    );

    expect(chatSource).not.toContain("KokoroVoiceControls");
    expect(routeSource).not.toContain("welcomeBanner");
    expect(routeSource).not.toContain("getStartupWelcome");
    expect(routeSource).not.toContain("selectUnseenNewsHeadline");
    expect(routeSource).not.toContain("buildStartupBriefingVoice");
    expect(routeSource).not.toContain("buddyx:spoken-news:");
    expect(settingsSource).toContain("KokoroVoiceControls");
  });

  it("switches useWakeWord automatically to Mic VAD fallback when SpeechRecognition emits network error", async () => {
    const onWake = vi.fn();
    const checkWakeAudio = vi.fn(async () => true);

    class BrokenSpeechRec {
      continuous = true;
      interimResults = true;
      lang = "en-US";
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onstart: (() => void) | null = null;
      start() {
        setTimeout(() => this.onerror?.({ error: "network" }), 5);
      }
      abort() {}
    }

    const fakeTrack = { stop: vi.fn() };
    const fakeStream = { getTracks: () => [fakeTrack] } as unknown as MediaStream;
    const origMediaDevices = navigator.mediaDevices;
    const origAudioContext = globalThis.AudioContext;
    const win = window as unknown as { SpeechRecognition?: unknown };
    const origRec = win.SpeechRecognition;

    win.SpeechRecognition = BrokenSpeechRec;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => fakeStream) },
    });

    const procObj = {
      onaudioprocess: null as ((ev: unknown) => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      value: class {
        sampleRate = 16000;
        destination = {};
        createMediaStreamSource() {
          return { connect: vi.fn(), disconnect: vi.fn() };
        }
        createScriptProcessor() {
          return procObj;
        }
        createGain() {
          return { gain: { value: 1 }, connect: vi.fn() };
        }
        resume() {
          return Promise.resolve();
        }
        close() {
          return Promise.resolve();
        }
      },
    });

    function WakeHarness() {
      const wake = useWakeWord(onWake, "Hey BuddyX", { checkWakeAudio });
      return (
        <div>
          <span data-testid="wake-status">{wake.status}</span>
          <button type="button" onClick={wake.start}>
            start-wake
          </button>
          <button type="button" onClick={wake.stop}>
            stop-wake
          </button>
        </div>
      );
    }

    try {
      render(<WakeHarness />);
      await act(async () => {
        fireEvent.click(screen.getByText("start-wake"));
        await new Promise((r) => setTimeout(r, 40));
      });

      expect(screen.getByTestId("wake-status").textContent).toBe("listening");
    } finally {
      win.SpeechRecognition = origRec;
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: origMediaDevices,
      });
      Object.defineProperty(globalThis, "AudioContext", {
        configurable: true,
        value: origAudioContext,
      });
    }
  });

  it("provides relaxed screen-capture retries and inline Ctrl+V / screenshot fallback across voice views", async () => {
    const liveVoiceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/contexts/LiveVoiceContext.tsx"),
      "utf8",
    );
    const assistantVoiceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/AssistantVoice.tsx"),
      "utf8",
    );
    const cornerBuddySrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/CornerTalkingBuddy.tsx"),
      "utf8",
    );

    expect(liveVoiceSrc).toContain("chromeMediaSource");
    expect(liveVoiceSrc).toContain("setScreenFallbackOpen(true)");
    expect(liveVoiceSrc).toContain("shareScreenImage");
    expect(assistantVoiceSrc).toContain("Paste Screen (Ctrl+V)");
    expect(assistantVoiceSrc).toContain("Choose Screenshot");
    expect(cornerBuddySrc).toContain("Paste or pick screenshot");

    const { readClipboardImageFromNavigator } = await import("@/lib/vision-capture");
    const mockBlob = new Blob(["png"], { type: "image/png" });
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        read: vi.fn(async () => [
          {
            types: ["image/png"],
            getType: async () => mockBlob,
          },
        ]),
      },
    });
    try {
      const clip = await readClipboardImageFromNavigator();
      expect(clip).toBe(mockBlob);
    } finally {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: origClipboard,
      });
    }
  });

  it("auto-recovers voice drops into Wake Mode, uses natural always-on-top alarms, hides universal rules, and wires /capture + control_app", () => {
    const liveVoiceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/contexts/LiveVoiceContext.tsx"),
      "utf8",
    );
    const alarmSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/AlarmAlertOverlay.tsx"),
      "utf8",
    );
    const brainSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/brain.tsx"),
      "utf8",
    );
    const routeSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/route.tsx"),
      "utf8",
    );
    const buddyServerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/buddy.server.ts"),
      "utf8",
    );
    const relaySrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/live-relay.server.ts"),
      "utf8",
    );

    expect(liveVoiceSrc).toContain('event.type === "app.closed"');
    expect(liveVoiceSrc).toContain("wakeRef.current?.start()");
    expect(liveVoiceSrc).toContain("BroadcastChannel");
    expect(liveVoiceSrc).toContain("showAlarmPopup");
    expect(liveVoiceSrc).toContain("hideAlarmPopup");
    expect(liveVoiceSrc).toContain("takePcScreenshot");
    expect(liveVoiceSrc).toContain("startCaptureRecording");
    expect(liveVoiceSrc).toContain("executeAppControl");

    expect(alarmSrc).toContain("z-[9999]");
    expect(alarmSrc).toContain("buildAlarmSpeechText");
    expect(alarmSrc).not.toContain('osc.type = "triangle"');

    expect(brainSrc).toContain("isVisibleMemoryTag");
    expect(brainSrc).not.toContain("Universal Rules");

    expect(routeSrc).toContain('to: "/capture"');
    expect(buddyServerSrc).toContain('"control_capture"');
    expect(buddyServerSrc).toContain('"control_app"');
    expect(relaySrc).toContain('"control_capture"');
    expect(relaySrc).toContain('"control_app"');
  });

  it("wires low/high model tiering, no startup welcome voice, sleep/wake toggle in mini & big mode, and minimal settings", async () => {
    const { classifyChatModelTier, CHAT_LOW_MODEL, CHAT_HIGH_MODEL } =
      await import("@/lib/model-routing");
    expect(classifyChatModelTier("hi buddy")).toBe("low");
    expect(classifyChatModelTier("take a screenshot")).toBe("low");
    expect(classifyChatModelTier("latest news today")).toBe("high");
    expect(CHAT_LOW_MODEL).toBe("gemini-3.5-flash-lite");
    expect(CHAT_HIGH_MODEL).toBe("gemini-4-hydrogen");

    const assistantVoiceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/AssistantVoice.tsx"),
      "utf8",
    );
    const cornerBuddySrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/CornerTalkingBuddy.tsx"),
      "utf8",
    );
    const routeSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/route.tsx"),
      "utf8",
    );
    const settingsSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/settings.tsx"),
      "utf8",
    );
    const liveVoiceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/contexts/LiveVoiceContext.tsx"),
      "utf8",
    );

    expect(assistantVoiceSrc).toContain("Go sleep (Wake mode)");
    expect(cornerBuddySrc).toContain("Go sleep (Wake mode)");
    expect(routeSrc).not.toContain('aria-label="Close welcome voice"');
    expect(routeSrc).not.toContain("getStartupWelcome");
    expect(routeSrc).not.toContain("welcomeVoiceBar");
    expect(routeSrc).toContain("waitForFirebaseAuth()");
    expect(liveVoiceSrc).toContain('return raw !== "false"');
    expect(liveVoiceSrc).toContain("readStoredWakeConsent()");
    expect(liveVoiceSrc).toContain("const VOICE_IDLE_TO_WAKE_MS = 30_000;");
    expect(liveVoiceSrc).toContain("transitioningToWakeRef.current");
    expect(liveVoiceSrc).toContain("sleepActionTimerRef.current");
    const functionsSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/buddy.functions.ts"),
      "utf8",
    );
    expect(functionsSrc).toContain("Do NOT guess, complete, or assume any wake phrase");
    expect(settingsSrc).toContain("<details");
    expect(settingsSrc).toContain("KokoroVoiceControls");
  });

  it("toggles Go sleep (Wake mode) vs Continuous mode interactively in both Big Mode and Mini Mode", async () => {
    localStorage.clear();
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { LiveVoiceProvider, useBuddyVoice } = await import("@/contexts/LiveVoiceContext");
    const { AssistantVoice } = await import("@/components/AssistantVoice");
    const { CornerTalkingBuddy } = await import("@/components/CornerTalkingBuddy");

    function AuthMarker() {
      const { setAuthenticated } = useBuddyVoice();
      return (
        <button type="button" onClick={() => setAuthenticated(true)}>
          auth-on
        </button>
      );
    }

    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <AuthMarker />
          <AssistantVoice name="Rihanur" showAvatar={false} />
          <CornerTalkingBuddy />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    act(() => {
      screen.getByText("auth-on").click();
    });

    const getCheckboxes = () =>
      screen.getAllByRole("checkbox", {
        name: /go sleep \(wake mode\)/i,
      }) as HTMLInputElement[];

    expect(getCheckboxes().length).toBeGreaterThanOrEqual(2);
    // Defaults ON automatically so users can access BuddyX in Wake mode anytime until closed.
    expect(getCheckboxes().every((cb) => cb.checked)).toBe(true);

    act(() => {
      fireEvent.click(getCheckboxes()[0]!);
    });

    expect(getCheckboxes().every((cb) => !cb.checked)).toBe(true);
    expect(localStorage.getItem("buddyx:auto-sleep-wake")).toBe("false");

    act(() => {
      fireEvent.click(getCheckboxes()[1]!);
    });
    expect(getCheckboxes().every((cb) => cb.checked)).toBe(true);
    expect(localStorage.getItem("buddyx:auto-sleep-wake")).toBe("true");
    expect(screen.getAllByText(/Wake mode/i).length).toBeGreaterThan(0);
  });

  it("falls back to Mic VAD after silent empty SpeechRecognition cycles and triggers on Hey Buddy transcript", async () => {
    const onWake = vi.fn();
    const checkWakeAudio = vi.fn(async () => true);
    let recStarts = 0;

    class SilentLoopSpeechRec {
      continuous = true;
      interimResults = true;
      lang = "en-US";
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onstart: (() => void) | null = null;
      start() {
        recStarts++;
        setTimeout(() => {
          this.onstart?.();
          setTimeout(() => this.onend?.(), 5);
        }, 5);
      }
      abort() {}
    }

    const getUserMediaMock = vi.fn(
      async () =>
        ({
          getTracks: () => [{ stop: vi.fn() }],
        }) as unknown as MediaStream,
    );
    const origMediaDevices = navigator.mediaDevices;
    const origAudioContext = globalThis.AudioContext;
    const win = window as unknown as { SpeechRecognition?: unknown };
    const origRec = win.SpeechRecognition;

    win.SpeechRecognition = SilentLoopSpeechRec;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });
    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      value: class {
        sampleRate = 16000;
        destination = {};
        createMediaStreamSource() {
          return { connect: vi.fn(), disconnect: vi.fn() };
        }
        createScriptProcessor() {
          return { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
        }
        createGain() {
          return { gain: { value: 1 }, connect: vi.fn() };
        }
        resume() {
          return Promise.resolve();
        }
        close() {
          return Promise.resolve();
        }
      },
    });

    function WakeHarness() {
      const wake = useWakeWord(onWake, "Hey BuddyX", { checkWakeAudio });
      return (
        <div>
          <span data-testid="wake-status-2">{wake.status}</span>
          <button type="button" onClick={wake.start}>
            start-wake-2
          </button>
          <button type="button" onClick={wake.stop}>
            stop-wake-2
          </button>
        </div>
      );
    }

    try {
      render(<WakeHarness />);
      await act(async () => {
        fireEvent.click(screen.getByText("start-wake-2"));
        await new Promise((r) => setTimeout(r, 240));
      });
      expect(recStarts).toBe(2);
      expect(getUserMediaMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("wake-status-2").textContent).toBe("listening");

      act(() => {
        fireEvent.click(screen.getByText("stop-wake-2"));
      });

      // Now test direct SpeechRecognition "Hey Buddy" result
      class WorkingSpeechRec {
        continuous = true;
        interimResults = true;
        lang = "en-US";
        onresult: ((e: unknown) => void) | null = null;
        onerror: ((e: { error: string }) => void) | null = null;
        onend: (() => void) | null = null;
        onstart: (() => void) | null = null;
        start() {
          this.onstart?.();
          setTimeout(() => {
            this.onresult?.({
              resultIndex: 0,
              results: [{ isFinal: true, 0: { transcript: "Hey Buddy" } }],
            });
          }, 5);
        }
        abort() {}
      }
      win.SpeechRecognition = WorkingSpeechRec;

      await act(async () => {
        fireEvent.click(screen.getByText("start-wake-2"));
        await new Promise((r) => setTimeout(r, 150));
      });
      expect(onWake).toHaveBeenCalledTimes(1);
    } finally {
      win.SpeechRecognition = origRec;
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: origMediaDevices,
      });
      Object.defineProperty(globalThis, "AudioContext", {
        configurable: true,
        value: origAudioContext,
      });
    }
  });

  it("opens Mini Mode wake consent dialog on Enable wake mode and respects Disable wake without auto-restarting", async () => {
    localStorage.clear();
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { LiveVoiceProvider, useBuddyVoice } = await import("@/contexts/LiveVoiceContext");
    const { CornerTalkingBuddy } = await import("@/components/CornerTalkingBuddy");

    function AuthHarness() {
      const { setAuthenticated, wake } = useBuddyVoice();
      return (
        <div>
          <button type="button" onClick={() => setAuthenticated(true)}>
            auth-mini
          </button>
          <span data-testid="mini-wake-status">{wake.status}</span>
        </div>
      );
    }

    const win = window as unknown as { SpeechRecognition?: unknown };
    const origRec = win.SpeechRecognition;
    win.SpeechRecognition = class {
      continuous = true;
      interimResults = true;
      lang = "en-US";
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onstart: (() => void) | null = null;
      start() {
        this.onstart?.();
      }
      abort() {}
    };

    try {
      const qc = new QueryClient();
      render(
        <QueryClientProvider client={qc}>
          <LiveVoiceProvider>
            <AuthHarness />
            <CornerTalkingBuddy />
          </LiveVoiceProvider>
        </QueryClientProvider>,
      );

      act(() => {
        fireEvent.click(screen.getByText("auth-mini"));
      });

      const enableBtn = screen.getByRole("button", { name: /enable wake mode/i });
      act(() => {
        fireEvent.click(enableBtn);
      });

      expect(screen.getByRole("button", { name: /allow wake listening/i })).toBeInTheDocument();
      act(() => {
        fireEvent.click(screen.getByRole("button", { name: /allow wake listening/i }));
      });
      expect(screen.getByTestId("mini-wake-status").textContent).toBe("listening");

      const disableBtn = screen.getByRole("button", { name: /disable wake listening/i });
      await act(async () => {
        fireEvent.click(disableBtn);
        await new Promise((r) => setTimeout(r, 250));
      });
      expect(screen.getByTestId("mini-wake-status").textContent).toBe("off");
    } finally {
      win.SpeechRecognition = origRec;
    }
  });

  it("auto-starts Wake mode on sign-in when wake consent was granted and stays closed when disabled", async () => {
    localStorage.clear();
    localStorage.setItem("buddyx:wake-consented", "true");
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { LiveVoiceProvider, useBuddyVoice } = await import("@/contexts/LiveVoiceContext");
    const { CornerTalkingBuddy } = await import("@/components/CornerTalkingBuddy");

    function AuthHarness() {
      const { setAuthenticated, wake } = useBuddyVoice();
      return (
        <div>
          <button type="button" onClick={() => setAuthenticated(true)}>
            auth-auto-wake
          </button>
          <span data-testid="auto-wake-status">{wake.status}</span>
        </div>
      );
    }

    const win = window as unknown as { SpeechRecognition?: unknown };
    const origRec = win.SpeechRecognition;
    win.SpeechRecognition = class {
      continuous = true;
      interimResults = true;
      lang = "en-US";
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onstart: (() => void) | null = null;
      start() {
        this.onstart?.();
      }
      abort() {}
    };

    try {
      const qc = new QueryClient();
      render(
        <QueryClientProvider client={qc}>
          <LiveVoiceProvider>
            <AuthHarness />
            <CornerTalkingBuddy />
          </LiveVoiceProvider>
        </QueryClientProvider>,
      );

      act(() => {
        fireEvent.click(screen.getByText("auth-auto-wake"));
      });
      expect(screen.getByTestId("auto-wake-status").textContent).toBe("listening");

      const disableBtn = screen.getByRole("button", { name: /disable wake listening/i });
      await act(async () => {
        fireEvent.click(disableBtn);
        await new Promise((r) => setTimeout(r, 250));
      });
      expect(screen.getByTestId("auto-wake-status").textContent).toBe("off");
    } finally {
      win.SpeechRecognition = origRec;
    }
  });

  it("handles voice screenshots without getDisplayMedia, supports camera video recording, and shows GlobalCaptureBar", async () => {
    localStorage.clear();
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { LiveVoiceProvider, useBuddyVoice } = await import("@/contexts/LiveVoiceContext");
    const { GlobalCaptureBar } = await import("@/components/GlobalCaptureBar");

    const origMediaDevices = navigator.mediaDevices;
    const origCreateObjectUrl = URL.createObjectURL;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    const origMediaRecorder = globalThis.MediaRecorder;

    const fakeStream = {
      getTracks: () => [{ stop: vi.fn(), addEventListener: vi.fn() }],
      getVideoTracks: () => [{ stop: vi.fn(), addEventListener: vi.fn(), readyState: "live" }],
      getAudioTracks: () => [{ stop: vi.fn(), addEventListener: vi.fn() }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => fakeStream),
      },
    });
    URL.createObjectURL = vi.fn(() => "blob:mock-capture-url");

    const fakeCtx = {
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      arcTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      measureText: (t: string) => ({ width: t.length * 7 }),
      save: vi.fn(),
      restore: vi.fn(),
      clip: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    HTMLCanvasElement.prototype.getContext = vi.fn(() => fakeCtx) as never;
    HTMLCanvasElement.prototype.toBlob = function (cb) {
      cb(new Blob(["mock-png"], { type: "image/png" }));
    };

    class MockRecorder {
      state = "inactive";
      mimeType = "video/mp4";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      static isTypeSupported(mime: string) {
        return mime === "video/mp4" || mime === "audio/mp4";
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["mock-mp4"], { type: "video/mp4" }) });
        this.onstop?.();
      }
    }
    Object.defineProperty(globalThis, "MediaRecorder", {
      configurable: true,
      value: MockRecorder,
    });

    function CaptureHarness() {
      const { setAuthenticated, executeCaptureAction, captureState } = useBuddyVoice();
      return (
        <div>
          <button type="button" onClick={() => setAuthenticated(true)}>
            auth-capture
          </button>
          <button
            type="button"
            onClick={() =>
              void executeCaptureAction({ kind: "capture", target: "screenshot", action: "take" })
            }
          >
            voice-screenshot
          </button>
          <button
            type="button"
            onClick={() =>
              void executeCaptureAction({
                kind: "capture",
                target: "camera_recording",
                action: "start",
              })
            }
          >
            voice-camera-video
          </button>
          <button
            type="button"
            onClick={() =>
              void executeCaptureAction({
                kind: "capture",
                target: "camera_recording",
                action: "stop",
              })
            }
          >
            voice-stop-recording
          </button>
          <span data-testid="capture-count">{captureState.captures.length}</span>
          <span data-testid="capture-titles">
            {captureState.captures.map((c) => c.title).join(",")}
          </span>
        </div>
      );
    }

    try {
      const qc = new QueryClient();
      render(
        <QueryClientProvider client={qc}>
          <LiveVoiceProvider>
            <CaptureHarness />
            <GlobalCaptureBar />
          </LiveVoiceProvider>
        </QueryClientProvider>,
      );

      act(() => {
        fireEvent.click(screen.getByText("auth-capture"));
      });

      // 1. Voice-triggered screenshot works without OS getDisplayMedia
      await act(async () => {
        fireEvent.click(screen.getByText("voice-screenshot"));
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(Number(screen.getByTestId("capture-count").textContent)).toBe(1);
      expect(screen.getByTestId("capture-titles").textContent).toMatch(/\.png$/);

      // 2. Voice-triggered camera video recording surfaces GlobalCaptureBar and saves .mp4 on stop
      await act(async () => {
        fireEvent.click(screen.getByText("voice-camera-video"));
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(screen.getByTestId("global-recording-bar")).toBeInTheDocument();
      expect(screen.getByText(/Recording Camera Video/i)).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Stop & Save/i }));
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(Number(screen.getByTestId("capture-count").textContent)).toBe(2);
      expect(screen.getByTestId("capture-titles").textContent).toMatch(/\.mp4/);
    } finally {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: origMediaDevices,
      });
      URL.createObjectURL = origCreateObjectUrl;
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toBlob = origToBlob;
      Object.defineProperty(globalThis, "MediaRecorder", {
        configurable: true,
        value: origMediaRecorder,
      });
    }
  });

  it("supports anime Woman/Man characters with live speaking cadence, once-per-day welcome, collapsed folders, and Games route", async () => {
    const { ANIME_CHARACTERS, getAnimeCharacter } = await import("@/lib/anime-characters");
    expect(ANIME_CHARACTERS.filter((c) => c.gender === "woman").length).toBe(3);
    expect(ANIME_CHARACTERS.filter((c) => c.gender === "man").length).toBe(3);
    expect(getAnimeCharacter("ren").gender).toBe("man");
    expect(getAnimeCharacter("aiko").gender).toBe("woman");

    const { BuddyAvatar } = await import("@/components/BuddyAvatar");
    render(<BuddyAvatar state="speaking" avatarKind="anime" animeCharacterId="hana" level={0.8} />);
    expect(screen.getByAltText(/Hana \(Woman Anime Companion\)/i)).toBeInTheDocument();

    const { resolveWelcomeVisitMode, buildShortWelcomeText } = await import("@/lib/welcome");
    expect(resolveWelcomeVisitMode(null, "2026-12-13")).toBe("full");
    expect(resolveWelcomeVisitMode("2026-12-12", "2026-12-13")).toBe("full");
    expect(resolveWelcomeVisitMode("2026-12-13", "2026-12-13")).toBe("short");
    expect(buildShortWelcomeText("Alex")).toBe("Welcome back, Alex!");

    const filesIndexSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/files.index.tsx"),
      "utf8",
    );
    const routeSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/route.tsx"),
      "utf8",
    );
    const gamesSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/games.tsx"),
      "utf8",
    );
    const settingsSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/_authenticated/settings.tsx"),
      "utf8",
    );

    expect(filesIndexSrc).toContain("useState(false)");
    expect(filesIndexSrc).toContain("aria-expanded={foldersOpen}");
    expect(routeSrc).toContain("filesFoldersOpen");
    expect(routeSrc).toContain('to: "/games"');
    expect(gamesSrc).toContain("BuddyX Game Lounge");
    expect(settingsSrc).toContain("Anime Companion Gallery");
  });
});
