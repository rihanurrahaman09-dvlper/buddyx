import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BriefingModal } from "@/components/BriefingCard";
import { BuddyAvatar } from "@/components/BuddyAvatar";
import { DailyRecapCard } from "@/components/DailyRecapCard";
import { KokoroVoiceControls } from "@/components/KokoroVoiceControls";
import { LibraryItemCard } from "@/components/LibraryItemCard";
import { NewsBriefingCard } from "@/components/NewsBriefingCard";
import { QuickCaptureModal } from "@/components/QuickCaptureModal";
import { VoiceQuizModal } from "@/components/VoiceQuizModal";
import { LiveVoiceProvider } from "@/contexts/LiveVoiceContext";
import { resetSharedKokoroEngineForTest, useKokoroVoice } from "@/hooks/useKokoroVoice";
import { fetchGoogleNews, getGlobalNews } from "@/lib/global-news";
import { applyThemeMood, readStoredThemeMood } from "@/lib/theme";
import { buildImageAttachmentName, extractClipboardImageFile } from "@/lib/vision-capture";

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    useNavigate: () => vi.fn(),
  };
});

describe("Daily recap, companion avatar life, RAG library, quiz, vision, briefing, and quick capture", () => {
  it("renders avatar studying micro-behavior, celebratory sparkles, sleepy state, and unlockable accessories", () => {
    const studying = render(<BuddyAvatar state="ready" mood="studying" accessory="headphones" />);
    expect(studying.container.querySelector(".avatar-holo-book")).not.toBeNull();
    expect(studying.container.querySelector(".avatar-accessory-headphones")).not.toBeNull();

    const celebrating = render(<BuddyAvatar state="ready" mood="celebrating" accessory="crown" />);
    expect(celebrating.container.querySelector(".avatar-celebrate-fx")).not.toBeNull();
    expect(celebrating.container.querySelector(".buddy-mood-celebrating")).not.toBeNull();

    const sleepy = render(<BuddyAvatar state="ready" mood="sleepy" accessory="glasses" />);
    expect(sleepy.getByText("Zzz")).toBeInTheDocument();
    expect(sleepy.container.querySelector(".avatar-accessory-glasses")).not.toBeNull();

    const halo = render(<BuddyAvatar state="ready" mood="happy" accessory="halo" />);
    expect(halo.container.querySelector(".avatar-halo-ring")).not.toBeNull();
  });

  it("renders DailyRecapCard with 24-hour stats and action buttons", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <DailyRecapCard />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText("24-Hour Daily Recap")).toBeInTheDocument();
    expect(screen.getByText("Tasks Done")).toBeInTheDocument();
    expect(screen.getByText("Focus & Streak")).toBeInTheDocument();
    expect(screen.getByText("Due / Cards")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /read daily recap aloud/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ai summary/i })).toBeInTheDocument();
  });

  it("ranks weak/due flashcards in VoiceQuizModal and persists SM-2 ratings", async () => {
    const onRateCard = vi.fn();
    const qc = new QueryClient();
    const cards = [
      {
        id: "c-mastered",
        subject: "Biology",
        question: "Powerhouse of the cell?",
        answer: "Mitochondria",
      },
      {
        id: "c-weak",
        subject: "Physics",
        question: "Unit of Force?",
        answer: "Newton",
      },
    ];
    const srProgress = {
      "c-mastered": {
        intervalDays: 14,
        ease: 2.6,
        dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        lapses: 0,
        reps: 4,
      },
      "c-weak": {
        intervalDays: 1,
        ease: 1.5,
        dueAt: new Date(Date.now() - 3600_000).toISOString(),
        lapses: 2,
        reps: 1,
      },
    };

    render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <VoiceQuizModal
            open
            onClose={vi.fn()}
            cards={cards}
            srProgress={srProgress}
            onRateCard={onRateCard}
          />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText("Hands-Free Voice Quiz")).toBeInTheDocument();
    // Weak card should be surfaced first!
    expect(screen.getByText("Unit of Force?")).toBeInTheDocument();

    act(() => {
      screen.getByRole("button", { name: /reveal answer/i }).click();
    });
    expect(screen.getByText("Newton")).toBeInTheDocument();

    await act(async () => {
      screen.getByRole("button", { name: /^good$/i }).click();
    });
    expect(onRateCard).toHaveBeenCalledWith(
      "c-weak",
      expect.objectContaining({ reps: 2, lapses: 2 }),
    );
  });

  it("opens QuickCaptureModal with Alt+B and saves tasks offline cleanly", async () => {
    localStorage.clear();
    const origOnline = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });

    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <QuickCaptureModal />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    act(() => {
      fireEvent.keyDown(window, { key: "b", altKey: true });
    });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const input = screen.getByLabelText("Quick task title");
    fireEvent.change(input, { target: { value: "Review Biology Chapter 3" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /save to planner/i }));
    });

    expect(localStorage.getItem("buddyx:offline-pending-tasks")).toContain(
      "Review Biology Chapter 3",
    );

    Object.defineProperty(navigator, "onLine", { configurable: true, value: origOnline });
  });

  it("renders Chat-with-Library RAG actions on PDF & note cards, plus Briefing and Vision modals", () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <LibraryItemCard
            item={{
              id: "11111111-1111-1111-1111-111111111111",
              title: "Chapter 3 Kinematics.pdf",
              kind: "note",
              content: "Equations of motion v = u + at",
              url: "data:application/pdf;base64,JVBERi0x",
              folder_id: null,
              created_at: new Date().toISOString(),
            }}
            large={false}
            onDelete={vi.fn()}
          />
          <BriefingModal open onClose={vi.fn()} />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("button", { name: /summarize & listen/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /quiz me/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^ask$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /start my day/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /evening wind-down/i })).toBeInTheDocument();
  });

  it("switches theme mood classes cleanly and persists across boots", () => {
    localStorage.clear();
    applyThemeMood("ocean");
    expect(document.documentElement.classList.contains("theme-ocean")).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("ocean");
    expect(readStoredThemeMood()).toBe("ocean");

    applyThemeMood("light");
    expect(document.documentElement.classList.contains("theme-light")).toBe(true);
    expect(document.documentElement.classList.contains("theme-ocean")).toBe(false);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(readStoredThemeMood()).toBe("light");
  });

  it("extracts clipboard images cleanly for pasted chat pictures", () => {
    const pasted = new File(["img"], "screenshot.png", { type: "image/png" });
    const found = extractClipboardImageFile({
      items: [
        { type: "text/plain", getAsFile: () => null },
        { type: "image/png", getAsFile: () => pasted },
      ],
    });
    expect(found).toBe(pasted);
    expect(buildImageAttachmentName("", "image/jpeg")).toMatch(/^pasted-image-\d+\.jpeg$/);
  });

  it("fetches getGlobalNews via browser CORS proxy fallback using DOMParser and renders grouped clickable NewsBriefingCard", async () => {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title>Global AI Accord Signed</title>
          <link>https://bbc.co.uk/news/ai-accord</link>
          <pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate>
          <source>BBC World</source>
        </item>
      </channel></rss>`;

    const seenUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (!url.startsWith("https://api.allorigins.win/raw?url=")) {
        throw new TypeError("Simulated browser CORS rejection");
      }
      return new Response(sampleXml, { status: 200 });
    }) as typeof fetch;

    try {
      const result = await getGlobalNews("GLOBAL", "AI today", 2);
      expect(seenUrls.some((u) => u.startsWith("https://api.allorigins.win/raw?url="))).toBe(true);
      expect(result.found).toBe(true);
      expect(result.articles[0]?.title).toBe("Global AI Accord Signed");

      render(
        <NewsBriefingCard
          region={result.regionLabel}
          query={result.query}
          articles={result.articles}
        />,
      );

      const link = screen.getByRole("link", { name: /global ai accord signed/i });
      expect(link).toHaveAttribute("href", "https://bbc.co.uk/news/ai-accord");
      expect(link).toHaveAttribute("target", "_blank");
      expect(screen.getByText(/BBC World/i)).toBeInTheDocument();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("renders KokoroVoiceControls with all 4 natural voices, mute/stop controls, and falls back to speechSynthesis cleanly while loading", async () => {
    localStorage.clear();
    resetSharedKokoroEngineForTest();

    const spokenTexts: string[] = [];
    const cancelSpy = vi.fn();
    const speakSpy = vi.fn((utt: { text: string; onend?: () => void }) => {
      spokenTexts.push(utt.text);
      setTimeout(() => utt.onend?.(), 5);
    });

    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        speak: speakSpy,
        cancel: cancelSpy,
        getVoices: () => [],
      },
    });
    if (typeof globalThis.SpeechSynthesisUtterance === "undefined") {
      Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
        configurable: true,
        value: class {
          text: string;
          lang = "en-US";
          rate = 1;
          volume = 1;
          voice: unknown = null;
          onend: (() => void) | null = null;
          onerror: (() => void) | null = null;
          constructor(text: string) {
            this.text = text;
          }
        },
      });
    }

    function Harness() {
      const kokoro = useKokoroVoice();
      return (
        <div>
          <KokoroVoiceControls showTest />
          <button
            type="button"
            onClick={() =>
              void kokoro.speak("# **Breaking** _News_! Check `status`. Second sentence here.")
            }
          >
            Trigger Speak
          </button>
        </div>
      );
    }

    render(<Harness />);

    expect(screen.getByRole("button", { name: /af_heart/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /am_adam/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /bf_emma/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /bm_george/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /bm_george/i }));
    expect(localStorage.getItem("buddyx:kokoro-voice")).toBe("bm_george");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /trigger speak/i }));
      await new Promise((r) => setTimeout(r, 35));
    });

    expect(spokenTexts.length).toBeGreaterThanOrEqual(2);
    expect(spokenTexts[0]).toBe("Breaking News!");
    expect(spokenTexts.join(" ")).not.toMatch(/[*#_`]/);

    // Mute stops active speech cleanly
    fireEvent.click(screen.getByRole("button", { name: /mute voice/i }));
    expect(localStorage.getItem("buddyx:kokoro-muted")).toBe("true");
    expect(cancelSpy).toHaveBeenCalled();

    resetSharedKokoroEngineForTest();
  });

  it("fetchGoogleNews extracts top 8 items cleanly via client CORS proxy fallback", async () => {
    const itemsXml = Array.from({ length: 9 }, (_, i) => {
      return `<item><title>Story ${i + 1}</title><link>https://news.google.com/s/${i + 1}</link><pubDate>Mon, 07 Dec 2026 09:00:00 GMT</pubDate><source>Reuters</source></item>`;
    }).join("");
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>${itemsXml}</channel></rss>`;

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.startsWith("https://api.allorigins.win/raw?url=")) {
        throw new TypeError("Blocked by CORS");
      }
      return new Response(xml, { status: 200 });
    }) as typeof fetch;

    try {
      const res = await fetchGoogleNews("SpaceX");
      expect(res.found).toBe(true);
      expect(res.articles).toHaveLength(8);
      expect(res.articles[0]).toEqual({
        title: "Story 1",
        link: "https://news.google.com/s/1",
        pubDate: "Mon, 07 Dec 2026 09:00:00 GMT",
        source: "Reuters",
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
