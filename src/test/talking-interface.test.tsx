import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AlarmAlertOverlay } from "@/components/AlarmAlertOverlay";
import { BuddyAvatar } from "@/components/BuddyAvatar";
import { BuddyLogo } from "@/components/BuddyLogo";
import { CornerTalkingBuddy } from "@/components/CornerTalkingBuddy";
import { MediaPlayer } from "@/components/MediaPlayer";
import { VoiceWave } from "@/components/VoiceWave";
import { LiveVoiceProvider, useBuddyVoice } from "@/contexts/LiveVoiceContext";

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    useNavigate: () => vi.fn(),
  };
});

function VoiceHarness({ fullVisible }: { fullVisible: boolean }) {
  const { setFullViewVisible, setActiveMedia, setAuthenticated, triggerAlarm } = useBuddyVoice();
  return (
    <>
      <button type="button" onClick={() => setFullViewVisible(fullVisible)}>
        toggle-full
      </button>
      <button type="button" onClick={() => setAuthenticated(true)}>
        mark-auth
      </button>
      <button
        type="button"
        onClick={() =>
          setActiveMedia({
            query: "lofi beats",
            media: "music",
            url: "https://www.youtube.com/watch?v=xVf4Zk8CBj0",
          })
        }
      >
        play-lofi
      </button>
      <button
        type="button"
        onClick={() =>
          triggerAlarm({
            id: "rem-1",
            title: "Study Physics",
            due_at: new Date().toISOString(),
            recurrence: "once",
            mode: "alarm",
            triggeredAt: Date.now(),
          })
        }
      >
        fire-alarm
      </button>
    </>
  );
}

describe("Talking interface, custom robot, persistent media player, and mini mode", () => {
  it("renders animated speaking mouth and customized robot styles", () => {
    const { container } = render(
      <BuddyAvatar state="speaking" gender="female" robotStyle="visor" robotColor="cyan" />,
    );
    expect(screen.getByRole("img", { name: "BuddyX speaking" })).toBeInTheDocument();
    expect(container.querySelector(".avatar-mouth-speaking")).not.toBeNull();
    expect(container.querySelector(".buddy-avatar-female")).not.toBeNull();
    expect(container.querySelector(".buddy-style-visor")).not.toBeNull();
  });

  it("renders minimal animated BuddyLogo with voice-wave bars and custom style", () => {
    const { container } = render(
      <BuddyLogo state="speaking" robotStyle="cyber" robotColor="violet" size={40} />,
    );
    const logo = container.querySelector(".buddy-logo-speaking");
    expect(logo).not.toBeNull();
    expect(logo?.getAttribute("data-robot-style")).toBe("cyber");
    expect(container.querySelector(".buddy-logo-bar-1")).not.toBeNull();
    expect(container.querySelector(".buddy-logo-bar-2")).not.toBeNull();
    expect(container.querySelector(".buddy-logo-bar-3")).not.toBeNull();
  });

  it("renders VoiceWave bars", () => {
    const { container } = render(<VoiceWave state="speaking" level={0.8} />);
    expect(container.querySelectorAll("span")).toHaveLength(5);
  });

  it("renders MediaPlayer directly with Play/Pause and Close controls without confirmation popup", () => {
    const onClose = vi.fn();
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MediaPlayer
          url="https://www.youtube.com/watch?v=xVf4Zk8CBj0"
          title="Sample"
          kind="music"
          autoPlay
          compact
          onClose={onClose}
        />
      </QueryClientProvider>,
    );
    expect(screen.queryByText("Did this match what you wanted?")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /pause/i })).toBeInTheDocument();
    screen.getByRole("button", { name: /close/i }).click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps CornerTalkingBuddy docked, preserves active media on minimize, and shows mini launcher on subpages", () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <VoiceHarness fullVisible={true} />
          <CornerTalkingBuddy />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByLabelText("BuddyX talking corner")).not.toBeInTheDocument();

    act(() => {
      screen.getByText("mark-auth").click();
    });
    expect(
      screen.getByRole("button", { name: /talk to buddyx in mini mode/i }),
    ).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: true } }));
    });
    expect(screen.getByLabelText("BuddyX talking corner")).toBeInTheDocument();
    expect(screen.getByText("Reading aloud")).toBeInTheDocument();

    act(() => {
      screen.getByRole("button", { name: /pause/i }).click();
    });
    expect(screen.getByText("BuddyX paused")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resume/i })).toBeInTheDocument();

    act(() => {
      screen.getByText("play-lofi").click();
    });
    expect(screen.getByText("Audio: lofi beats")).toBeInTheDocument();
    expect(screen.queryByText("Did this match what you wanted?")).not.toBeInTheDocument();

    // Minimizing corner robot MUST NOT close or unmount active media!
    act(() => {
      screen.getByRole("button", { name: /minimize corner buddy/i }).click();
    });
    expect(screen.getByTestId("persistent-media-slot")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /pause media/i })).toBeInTheDocument();

    // Switch live between Audio -> Video -> Audio without closing playback
    act(() => {
      screen.getByRole("button", { name: /video mode/i }).click();
    });
    expect(screen.getByText("Video: lofi beats")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /audio mode/i })).toBeInTheDocument();

    act(() => {
      screen.getByRole("button", { name: /audio mode/i }).click();
    });
    expect(screen.getByText("Audio: lofi beats")).toBeInTheDocument();

    // Volume slider updates cleanly
    expect(screen.getByLabelText("Volume")).toBeInTheDocument();

    // Expanding corner robot brings player view right back without restarting
    act(() => {
      screen.getByText("toggle-full").click();
    });
    expect(screen.queryByText("BuddyX paused")).not.toBeInTheDocument();
    expect(screen.getByText("Audio: lofi beats")).toBeInTheDocument();

    act(() => {
      screen.getByRole("button", { name: /^pause$/i }).click();
    });
    expect(screen.getByText("Audio paused")).toBeInTheDocument();

    act(() => {
      screen.getByRole("button", { name: /^close$/i }).click();
    });
    expect(screen.queryByText("Audio: lofi beats")).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent("buddyx:tts", { detail: { speaking: false } }));
    });
  });

  it("renders interactive AlarmAlertOverlay with snooze, I am starting, and I have done it actions", () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <VoiceHarness fullVisible={false} />
          <AlarmAlertOverlay />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    act(() => {
      screen.getByText("fire-alarm").click();
    });

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText("Study Physics")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /i have done it/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /i am starting/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /wait 1 hour/i })).toBeInTheDocument();
    expect(screen.getByLabelText("Custom snooze minutes")).toBeInTheDocument();
  });

  it("renders separated Audio, Video, PDF, and Notes tabs in Library", async () => {
    const { LibraryCategoryTabs, LibraryItemCard } = await import("@/components/LibraryItemCard");
    const qc = new QueryClient();
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <LibraryCategoryTabs
            active="pdf"
            counts={{ all: 5, image: 1, audio: 1, video: 1, pdf: 1, other: 1 }}
            onChange={onChange}
          />
          <LibraryItemCard
            item={{
              id: "img-1",
              title: "screen-snap.png",
              kind: "image",
              content: "Captured PNG screenshot",
              url: "data:image/png;base64,iVBORw0KGgo=",
              folder_id: "f1",
              created_at: new Date().toISOString(),
            }}
            large={false}
            onDelete={vi.fn()}
          />
          <LibraryItemCard
            item={{
              id: "pdf-1",
              title: "Chapter1.pdf",
              kind: "note",
              content: "PDF document",
              url: "data:application/pdf;base64,JVBERi0x",
              folder_id: "f1",
              created_at: new Date().toISOString(),
            }}
            large={false}
            onDelete={vi.fn()}
          />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("tab", { name: /images/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /audio/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /video/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /pdf/i })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByAltText("screen-snap.png")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /download png/i })).toBeInTheDocument();
    expect(screen.getByText("Chapter1.pdf")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /download pdf/i })).toBeInTheDocument();
  });

  it("renders upgraded female robot features, preserves iframe identity on audio/video switch, and triggers Like", async () => {
    const { FocusTimer } = await import("@/components/FocusTimer");
    const onLike = vi.fn();
    const qc = new QueryClient();
    const { container } = render(
      <QueryClientProvider client={qc}>
        <LiveVoiceProvider>
          <BuddyAvatar state="ready" gender="female" robotStyle="humanoid" robotColor="rose" />
          <VoiceHarness fullVisible={false} />
          <CornerTalkingBuddy />
          <FocusTimer />
        </LiveVoiceProvider>
      </QueryClientProvider>,
    );

    expect(container.querySelector(".avatar-hair")).not.toBeNull();
    expect(container.querySelector(".avatar-lash")).not.toBeNull();
    expect(container.querySelector(".avatar-blush")).not.toBeNull();
    expect(screen.getByText("Deep Work Timer")).toBeInTheDocument();

    act(() => {
      screen.getByText("mark-auth").click();
      screen.getByText("play-lofi").click();
    });

    const iframeBefore = container.querySelector("iframe");
    expect(iframeBefore).not.toBeNull();

    act(() => {
      screen.getByRole("button", { name: /video mode/i }).click();
    });
    const iframeAfter = container.querySelector("iframe");
    expect(iframeAfter).toBe(iframeBefore);

    render(
      <QueryClientProvider client={qc}>
        <MediaPlayer
          url="https://www.youtube.com/watch?v=xVf4Zk8CBj0"
          title="Favorite Track"
          kind="music"
          autoPlay
          onLike={onLike}
        />
      </QueryClientProvider>,
    );
    const likeButtons = screen.getAllByRole("button", { name: /like this track/i });
    likeButtons[likeButtons.length - 1]?.click();
    expect(onLike).toHaveBeenCalledOnce();

    // Bottom focus tracks toggle and Fullscreen Wake Focus dialog in FocusTimer
    expect(screen.getByText("Focus tracks (Lo-Fi at 25%)")).toBeInTheDocument();
    act(() => {
      screen.getByRole("button", { name: /enter fullscreen focus mode/i }).click();
    });
    expect(
      screen.getByRole("dialog", { name: /fullscreen focus with buddyx in wake mode/i }),
    ).toBeInTheDocument();
    act(() => {
      screen.getByRole("button", { name: /exit fullscreen focus/i }).click();
    });

    // Link embed support for external Vimeo URLs
    const vimeo = render(
      <QueryClientProvider client={qc}>
        <MediaPlayer
          url="https://vimeo.com/76979871"
          title="Vimeo Study Clip"
          kind="video"
          autoPlay
        />
      </QueryClientProvider>,
    );
    expect(
      vimeo.container.querySelector('iframe[src*="player.vimeo.com/video/76979871"]'),
    ).not.toBeNull();
  });
});
