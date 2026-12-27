export type OfflinePendingTask = {
  id: string;
  title: string;
  day: string;
  createdAt: string;
};

export type CachedAlarmItem = {
  id: string;
  title: string;
  due_at: string;
  recurrence: string;
};

const OFFLINE_TASKS_KEY = "buddyx:offline-pending-tasks";
const CACHED_ALARMS_KEY = "buddyx:cached-alarms";

export function readOfflineTaskQueue(storage?: Pick<Storage, "getItem">): OfflinePendingTask[] {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!store) return [];
  try {
    const raw = store.getItem(OFFLINE_TASKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is OfflinePendingTask =>
        Boolean(x) &&
        typeof x.id === "string" &&
        typeof x.title === "string" &&
        typeof x.day === "string",
    );
  } catch {
    return [];
  }
}

export function enqueueOfflineTask(
  task: { title: string; day: string },
  storage?: Pick<Storage, "getItem" | "setItem">,
): OfflinePendingTask {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  const entry: OfflinePendingTask = {
    id: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: task.title.trim(),
    day: task.day,
    createdAt: new Date().toISOString(),
  };
  const next = [...readOfflineTaskQueue(store), entry].slice(-30);
  if (store) {
    try {
      store.setItem(OFFLINE_TASKS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return entry;
}

export function clearOfflineTaskQueue(storage?: Pick<Storage, "removeItem">): void {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!store) return;
  try {
    store.removeItem(OFFLINE_TASKS_KEY);
  } catch {
    // ignore storage errors
  }
}

export function readCachedAlarms(storage?: Pick<Storage, "getItem">): CachedAlarmItem[] {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!store) return [];
  try {
    const raw = store.getItem(CACHED_ALARMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (x): x is CachedAlarmItem =>
            Boolean(x) &&
            typeof x.id === "string" &&
            typeof x.title === "string" &&
            typeof x.due_at === "string",
        )
      : [];
  } catch {
    return [];
  }
}

export function writeCachedAlarms(
  alarms: readonly CachedAlarmItem[],
  storage?: Pick<Storage, "setItem">,
): void {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(CACHED_ALARMS_KEY, JSON.stringify(alarms.slice(0, 40)));
  } catch {
    // ignore storage errors
  }
}
