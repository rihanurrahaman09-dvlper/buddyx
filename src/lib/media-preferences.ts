export type VolumeTarget = "robot" | "media" | "all";

export type VolumeLevels = {
  robotVolume: number;
  mediaVolume: number;
};

export type VolumePatch = {
  level?: number;
  delta?: number;
  muted?: boolean;
  target?: VolumeTarget;
};

function clampVolume(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function resolveVolumeUpdate(
  current: VolumeLevels,
  patch: VolumePatch,
  hasActiveMedia: boolean,
): VolumeLevels & { changedTarget: VolumeTarget } {
  const effectiveTarget: VolumeTarget = patch.target ?? (hasActiveMedia ? "media" : "robot");

  const computeNext = (prev: number): number => {
    if (patch.muted) return 0;
    if (typeof patch.level === "number" && Number.isFinite(patch.level)) {
      return clampVolume(patch.level);
    }
    if (typeof patch.delta === "number" && Number.isFinite(patch.delta)) {
      return clampVolume(prev + patch.delta);
    }
    return prev;
  };

  if (effectiveTarget === "all") {
    return {
      robotVolume: computeNext(current.robotVolume),
      mediaVolume: computeNext(current.mediaVolume),
      changedTarget: "all",
    };
  }

  if (effectiveTarget === "robot") {
    return {
      robotVolume: computeNext(current.robotVolume),
      mediaVolume: current.mediaVolume,
      changedTarget: "robot",
    };
  }

  return {
    robotVolume: current.robotVolume,
    mediaVolume: computeNext(current.mediaVolume),
    changedTarget: "media",
  };
}

export function cleanMediaTitle(rawTitle: string): string {
  return rawTitle
    .replace(/\([^)]*(official|video|audio|lyrics?|hd|4k|mv|Visualizer)[^)]*\)/gi, "")
    .replace(/\[[^\]]*(official|video|audio|lyrics?|hd|4k|mv)[^\]]*\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildSimilarMediaQuery(
  currentTitle: string,
  kind: "video" | "music",
  recentLiked: readonly string[] = [],
): string {
  const base = cleanMediaTitle(currentTitle) || currentTitle.trim();
  const suffix = kind === "music" ? "similar songs" : "similar videos";
  const altLiked = recentLiked
    .map((item) => cleanMediaTitle(item))
    .find((item) => item && item.toLowerCase() !== base.toLowerCase());

  if (altLiked && base) {
    return `${base} ${altLiked} ${suffix}`.slice(0, 140);
  }
  return base
    ? `${base} ${suffix}`.slice(0, 140)
    : kind === "music"
      ? "chill mix songs"
      : "trending mix videos";
}

export function formatLikedMediaMemory(title: string, kind: "video" | "music"): string {
  const clean = cleanMediaTitle(title) || title.trim();
  return kind === "music"
    ? `User enjoys listening to song/audio matching "${clean}" — recommend & play similar vibes.`
    : `User enjoys watching videos matching "${clean}" — recommend & play similar videos.`;
}
