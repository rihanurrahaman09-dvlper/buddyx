import { ExternalLink, Globe2, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export type NewsCardArticle = {
  title: string;
  link: string;
  source: string;
  pubDate: string;
  region?: string;
};

function formatNewsTimestamp(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "live") return "Live";
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return trimmed;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(parsed));
  } catch {
    return trimmed;
  }
}

export function NewsBriefingCard({
  region,
  query,
  articles,
  onDismiss,
}: {
  region: string;
  query: string;
  articles: NewsCardArticle[];
  onDismiss?: () => void;
}) {
  if (articles.length === 0) return null;

  const grouped = new Map<string, { source: string; region: string; items: NewsCardArticle[] }>();
  for (const item of articles) {
    const itemRegion = item.region || region || "Global";
    const key = `${itemRegion}::${item.source}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      grouped.set(key, {
        source: item.source,
        region: itemRegion,
        items: [item],
      });
    }
  }

  return (
    <div
      className="w-full space-y-2.5 rounded-xl border border-border/80 bg-background/85 p-3 text-left text-xs"
      aria-label={`Live news briefing for ${region}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Globe2 className="size-3.5 shrink-0 text-primary" />
          <span className="truncate font-semibold text-foreground">
            {region} · {query}
          </span>
        </div>
        {onDismiss && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-6 shrink-0"
            aria-label="Dismiss news briefing"
            onClick={onDismiss}
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>

      <div className="space-y-2.5">
        {Array.from(grouped.values()).map((group) => (
          <div key={`${group.region}::${group.source}`} className="space-y-1">
            <p className="text-[11px] font-semibold tracking-wide text-primary">
              {group.source}{" "}
              <span className="font-normal text-muted-foreground">· {group.region}</span>
            </p>
            <ul className="space-y-1">
              {group.items.map((item, idx) => (
                <li key={`${item.link}-${idx}`}>
                  <a
                    href={item.link}
                    target="_blank"
                    rel="noreferrer"
                    className="group flex items-start justify-between gap-2 rounded-lg px-2 py-1 transition-colors hover:bg-accent/70"
                  >
                    <span className="min-w-0 flex-1 font-medium text-foreground group-hover:text-primary">
                      {item.title}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap pt-0.5 text-[10px] tabular-nums text-muted-foreground">
                      {formatNewsTimestamp(item.pubDate)}
                      <ExternalLink className="size-3 opacity-70 group-hover:opacity-100" />
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
