import { Square, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAdaptiveVoice } from "@/hooks/useAdaptiveVoice";
import type { KokoroVoiceId, VoiceOutputMode } from "@/lib/kokoro-voice";
import { stopBuddyTts } from "@/lib/voice-tts";

const VOICE_MODES: ReadonlyArray<{ id: VoiceOutputMode; label: string; shortLabel: string }> = [
  { id: "auto", label: "Auto", shortLabel: "Auto" },
  { id: "neural", label: "Neural HD", shortLabel: "HD" },
  { id: "system", label: "Fast System", shortLabel: "Fast" },
];

export function KokoroVoiceControls({
  compact = false,
  speed = 1,
  volume = 85,
  showTest = false,
}: {
  compact?: boolean;
  speed?: number;
  volume?: number;
  showTest?: boolean;
}) {
  const {
    mode,
    setMode,
    effectiveEngine,
    profileReason,
    status,
    progress,
    voice,
    voices,
    setVoice,
    muted,
    toggleMuted,
    speaking,
    speak,
    stop,
  } = useAdaptiveVoice();

  const handleStop = () => {
    stop();
    stopBuddyTts();
  };

  if (compact) {
    return (
      <div className="inline-flex items-center gap-1 rounded-xl border bg-background/80 p-0.5">
        <div
          role="group"
          aria-label="Voice mode"
          className="hidden items-center rounded-lg bg-muted/60 p-0.5 sm:inline-flex"
        >
          {VOICE_MODES.map((m) => {
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={active}
                title={m.label}
                onClick={() => setMode(m.id)}
                className={`h-6 rounded-md px-1.5 text-[11px] font-medium transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m.shortLabel}
              </button>
            );
          })}
        </div>
        <select
          aria-label="Voice mode"
          title="Select voice mode"
          value={mode}
          onChange={(e) => setMode(e.target.value as VoiceOutputMode)}
          className="h-7 rounded-lg bg-transparent px-1 text-[11px] font-medium text-foreground focus:outline-none sm:hidden"
        >
          {VOICE_MODES.map((m) => (
            <option key={m.id} value={m.id} className="bg-card text-foreground">
              {m.shortLabel}
            </option>
          ))}
        </select>
        <select
          aria-label="Voice preset"
          title="Select AI voice"
          value={voice}
          onChange={(e) => setVoice(e.target.value as KokoroVoiceId)}
          className="h-7 max-w-[104px] rounded-lg bg-transparent px-1.5 text-xs font-medium text-foreground focus:outline-none"
        >
          {voices.map((v) => (
            <option key={v.id} value={v.id} className="bg-card text-foreground">
              {v.label} ({v.accent})
            </option>
          ))}
        </select>
        <Button
          type="button"
          size="icon"
          variant={muted ? "secondary" : "ghost"}
          className="size-7 rounded-lg"
          aria-label={muted ? "Unmute AI voice" : "Mute AI voice"}
          aria-pressed={muted}
          title={muted ? "Unmute voice" : "Mute voice"}
          onClick={toggleMuted}
        >
          {muted ? (
            <VolumeX className="size-3.5 text-destructive" />
          ) : (
            <Volume2 className="size-3.5" />
          )}
        </Button>
        <Button
          type="button"
          size="icon"
          variant={speaking ? "destructive" : "ghost"}
          className="size-7 rounded-lg"
          aria-label="Stop playback"
          title="Stop speech playback"
          disabled={!speaking}
          onClick={handleStop}
        >
          <Square className="size-3" />
        </Button>
      </div>
    );
  }

  return (
    <div className="w-full space-y-3">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Voice Output Mode</span>
          <span className="text-[11px] text-muted-foreground">
            {effectiveEngine === "neural"
              ? status === "ready"
                ? "Kokoro-82M Neural HD active"
                : `Loading Neural HD (${progress}%) · using instant voice`
              : profileReason}
          </span>
        </div>
        <div role="group" aria-label="Voice mode" className="grid grid-cols-3 gap-2">
          {VOICE_MODES.map((m) => {
            const active = mode === m.id;
            return (
              <Button
                key={m.id}
                type="button"
                size="sm"
                variant={active ? "default" : "outline"}
                aria-pressed={active}
                onClick={() => setMode(m.id)}
              >
                {m.label}
              </Button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {voices.map((v) => {
          const active = voice === v.id;
          return (
            <Button
              key={v.id}
              type="button"
              size="sm"
              variant={active ? "default" : "outline"}
              className="h-auto flex-col items-start gap-0.5 px-2.5 py-1.5 text-left"
              aria-pressed={active}
              onClick={() => setVoice(v.id)}
            >
              <span className="text-xs font-semibold">
                {v.label} ({v.accent})
              </span>
              <span className="text-[10px] opacity-80">
                {v.gender} · {v.id}
              </span>
            </Button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={muted ? "secondary" : "outline"}
          aria-pressed={muted}
          onClick={toggleMuted}
        >
          {muted ? (
            <VolumeX className="size-3.5 text-destructive" />
          ) : (
            <Volume2 className="size-3.5" />
          )}
          {muted ? "Unmute Voice" : "Mute Voice"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={speaking ? "destructive" : "outline"}
          disabled={!speaking}
          onClick={handleStop}
        >
          <Square className="size-3" /> Stop Playback
        </Button>
        {showTest && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              void speak(
                "Hi there! I am using BuddyX's adaptive natural voice engine. Ask me anything whenever you are ready.",
                { speed, volume },
              )
            }
          >
            <Volume2 className="size-3.5" /> Test Natural Voice
          </Button>
        )}
      </div>
    </div>
  );
}
