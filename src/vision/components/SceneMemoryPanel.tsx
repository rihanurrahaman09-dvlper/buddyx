import { History, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SceneEvent, SceneSnapshot } from "../types/scene.types";

export interface SceneMemoryPanelProps {
  snapshots: readonly SceneSnapshot[];
  events: readonly SceneEvent[];
  summary: string;
  onClearScene: () => Promise<void>;
}

function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function SceneMemoryPanel({
  snapshots,
  events,
  summary,
  onClearScene,
}: SceneMemoryPanelProps) {
  return (
    <section
      className="space-y-3 rounded-2xl border border-border bg-card/60 p-4"
      data-testid="scene-memory-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <History className="size-4 text-primary" /> Scene Memory
          </h3>
          <p className="text-[11px] text-muted-foreground">
            Stores coarse luminance hashes and presence changes only — never raw images.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          disabled={snapshots.length === 0 && events.length === 0}
          onClick={() => void onClearScene()}
        >
          <Trash2 className="size-3.5" /> Clear Scene Memory
        </Button>
      </div>

      {summary && (
        <div className="rounded-xl border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-foreground">
          {summary}
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Recent Events ({events.length})
          </p>
          {events.length === 0 ? (
            <p className="rounded-lg border border-border/60 bg-background/40 px-3 py-3 text-xs text-muted-foreground">
              No scene changes logged yet.
            </p>
          ) : (
            <ul className="max-h-48 space-y-1 overflow-y-auto pr-1">
              {events.slice(0, 12).map((evt) => (
                <li
                  key={evt.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5 text-xs"
                >
                  <span className="text-foreground">{evt.message}</span>
                  <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
                    {formatClock(evt.timestamp)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Rolling Snapshots ({snapshots.length})
          </p>
          {snapshots.length === 0 ? (
            <p className="rounded-lg border border-border/60 bg-background/40 px-3 py-3 text-xs text-muted-foreground">
              No snapshots recorded in this session.
            </p>
          ) : (
            <ul className="max-h-48 space-y-1 overflow-y-auto pr-1">
              {snapshots
                .slice(-8)
                .reverse()
                .map((snap) => (
                  <li
                    key={snap.sceneId}
                    className="rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{snap.metadata.summary}</span>
                      <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
                        {formatClock(snap.timestamp)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      Known:{" "}
                      {snap.presentRecognizedNames.length > 0
                        ? snap.presentRecognizedNames.join(", ")
                        : "None"}{" "}
                      · Unknown: {snap.presentUnknownTrackIds.length} · Bg hash:{" "}
                      <span className="font-mono">{snap.backgroundSignature?.hash ?? "n/a"}</span>
                    </p>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
