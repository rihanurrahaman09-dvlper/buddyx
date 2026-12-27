import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CloudSun, Music, Newspaper, Play, Sunrise, Sunset, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { buildDailyBriefing } from "@/lib/companion.functions";
import { speakWithBuddyVoice } from "@/lib/voice-tts";

type BriefingData = Awaited<ReturnType<typeof buildDailyBriefing>>;

export function BriefingModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const fetchBriefing = useServerFn(buildDailyBriefing);
  const { avatarGender, robotVolume, voiceTuning, setActiveMedia, setMediaVolume, isOnline } =
    useBuddyVoice();

  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<BriefingData | null>(null);

  if (!open) return null;

  async function runBriefing(period: "morning" | "evening" | "auto", playTrack = true) {
    if (!isOnline) {
      toast.info("Daily briefing needs network for live weather & headlines.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetchBriefing({
        data: {
          period,
          location: "Dhaka",
          day: new Date().toLocaleDateString("en-CA"),
        },
      });
      setData(res);
      speakWithBuddyVoice(res.spokenScript, {
        gender: avatarGender,
        volumePercent: robotVolume,
        tuning: voiceTuning,
      });
      if (playTrack && res.musicUrl) {
        setMediaVolume(22);
        setActiveMedia({
          query: res.musicTitle,
          media: "music",
          url: res.musicUrl,
        });
      }
    } catch {
      toast.error("Could not load daily briefing right now.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="briefing-title"
      className="fixed inset-0 z-[90] grid place-items-center bg-background/80 p-4 backdrop-blur-sm"
    >
      <div className="buddy-panel-enter w-full max-w-lg space-y-4 rounded-2xl border bg-card p-5 shadow-glow">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sunrise className="size-4 text-primary" />
            <h2 id="briefing-title" className="font-display text-lg font-semibold">
              Morning &amp; Evening Briefing
            </h2>
          </div>
          <Button size="icon" variant="ghost" aria-label="Close briefing" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={loading} onClick={() => void runBriefing("morning", true)}>
            <Sunrise className="size-3.5" /> Start My Day
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void runBriefing("evening", true)}
          >
            <Sunset className="size-3.5" /> Evening Wind-Down
          </Button>
          {data && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                speakWithBuddyVoice(data.spokenScript, {
                  gender: avatarGender,
                  volumePercent: robotVolume,
                  tuning: voiceTuning,
                })
              }
            >
              <Volume2 className="size-3.5" /> Read aloud
            </Button>
          )}
        </div>

        {loading && (
          <p className="text-xs text-muted-foreground">
            Gathering your planner, weather, top news &amp; background soundtrack…
          </p>
        )}

        {data && (
          <div className="space-y-3 border-t pt-3 text-sm">
            <p className="leading-relaxed">{data.spokenScript}</p>

            <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
              <div className="space-y-1 rounded-xl border bg-background/60 p-3">
                <p className="flex items-center gap-1.5 font-semibold text-foreground">
                  <CloudSun className="size-3.5 text-primary" /> Live Weather
                </p>
                <p>{data.weatherSummary}</p>
              </div>

              <div className="space-y-1 rounded-xl border bg-background/60 p-3">
                <p className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Newspaper className="size-3.5 text-primary" /> Top Headlines
                </p>
                {data.headlines.length > 0 ? (
                  <ul className="space-y-1">
                    {data.headlines.map((h, i) => (
                      <li key={i} className="line-clamp-2">
                        • {h}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No live headlines returned right now.</p>
                )}
              </div>
            </div>

            {data.musicUrl && (
              <div className="flex items-center justify-between gap-2 rounded-xl border bg-background/60 px-3 py-2 text-xs">
                <span className="flex items-center gap-1.5">
                  <Music className="size-3.5 text-primary" /> {data.musicTitle} (22% volume)
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setMediaVolume(22);
                    setActiveMedia({
                      query: data.musicTitle,
                      media: "music",
                      url: data.musicUrl,
                    });
                  }}
                >
                  <Play className="size-3" /> Play
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
