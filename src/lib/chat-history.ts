export interface HistoryTopicSummary {
  id: string;
  title: string;
  updated_at: string;
}

export type HistoryGroupLabel = "Today" | "Yesterday" | "This week" | "Older";

export interface HistoryTopicGroup<T extends HistoryTopicSummary = HistoryTopicSummary> {
  label: HistoryGroupLabel;
  items: T[];
}

export function cleanTopicTitle(title: string): string {
  const collapsed = title.replace(/\s+/g, " ").trim();
  if (!collapsed) return "New conversation";
  return collapsed.length > 68 ? `${collapsed.slice(0, 67).trimEnd()}…` : collapsed;
}

export function formatCompactRelativeTime(isoDate: string, now: Date = new Date()): string {
  const target = new Date(isoDate);
  const ms = target.getTime();
  if (!Number.isFinite(ms)) return "";

  const diffMs = Math.max(0, now.getTime() - ms);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24 && isSameLocalDay(target, now)) {
    return `${hours}h ago`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameLocalDay(target, yesterday)) return "Yesterday";

  const days = Math.floor(diffMs / 86_400_000);
  if (days < 7) {
    return target.toLocaleDateString(undefined, { weekday: "short" });
  }

  if (target.getFullYear() === now.getFullYear()) {
    return target.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  return target.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function groupTopicsByRecency<T extends HistoryTopicSummary>(
  topics: readonly T[],
  now: Date = new Date(),
): HistoryTopicGroup<T>[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 6 * 86_400_000;

  const buckets: Record<HistoryGroupLabel, T[]> = {
    Today: [],
    Yesterday: [],
    "This week": [],
    Older: [],
  };

  const sorted = [...topics].sort(
    (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
  );

  for (const topic of sorted) {
    const time = new Date(topic.updated_at).getTime();
    if (!Number.isFinite(time) || time < startOfWeek) {
      buckets.Older.push(topic);
    } else if (time >= startOfToday) {
      buckets.Today.push(topic);
    } else if (time >= startOfYesterday) {
      buckets.Yesterday.push(topic);
    } else {
      buckets["This week"].push(topic);
    }
  }

  const order: HistoryGroupLabel[] = ["Today", "Yesterday", "This week", "Older"];
  return order
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({
      label,
      items: buckets[label],
    }));
}
