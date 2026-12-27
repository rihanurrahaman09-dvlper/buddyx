export type MediaPlaybackStatus = "playing" | "paused";

export const MEDIA_IDLE_TO_WAKE_MS = 30_000;

export type ManagedMediaState = {
  query: string;
  media: "video" | "music";
  url: string;
  playback: MediaPlaybackStatus;
  triedUrls: string[];
  sessionId: number;
};

export type MediaCommand =
  "pause" | "resume" | "close" | "next" | "switch_to_audio" | "switch_to_video";

export function createManagedMedia(
  query: string,
  media: "video" | "music",
  url: string,
  prevSessionId = 0,
): ManagedMediaState {
  return {
    query,
    media,
    url,
    playback: "playing",
    triedUrls: url ? [url] : [],
    sessionId: prevSessionId + 1,
  };
}

export function applyMediaCommand(
  current: ManagedMediaState | null,
  command: MediaCommand,
): {
  next: ManagedMediaState | null;
  needsNextSearch: boolean;
  excludeUrls: string[];
} {
  if (!current) {
    return { next: null, needsNextSearch: false, excludeUrls: [] };
  }
  if (command === "close") {
    return { next: null, needsNextSearch: false, excludeUrls: [] };
  }
  if (command === "pause") {
    return {
      next: { ...current, playback: "paused" },
      needsNextSearch: false,
      excludeUrls: [],
    };
  }
  if (command === "resume") {
    return {
      next: { ...current, playback: "playing" },
      needsNextSearch: false,
      excludeUrls: [],
    };
  }
  if (command === "switch_to_audio") {
    return {
      next: {
        ...current,
        media: "music",
        playback: "playing",
      },
      needsNextSearch: false,
      excludeUrls: [],
    };
  }
  if (command === "switch_to_video") {
    return {
      next: {
        ...current,
        media: "video",
        playback: "playing",
      },
      needsNextSearch: false,
      excludeUrls: [],
    };
  }
  const excludeUrls = Array.from(
    new Set([...current.triedUrls, current.url].map((u) => u.trim()).filter(Boolean)),
  );
  return {
    next: current,
    needsNextSearch: true,
    excludeUrls,
  };
}

export function isAudioMode(media: "video" | "music"): boolean {
  return media === "music";
}

export type ResolvedMediaLink = {
  kind: "youtube" | "iframe" | "audio" | "video";
  src: string;
};

export function resolveLinkEmbed(rawUrl: string): ResolvedMediaLink | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  } catch {
    return null;
  }

  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  const href = url.href;

  // YouTube
  const ytId =
    host === "youtu.be"
      ? url.pathname.slice(1)
      : ["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)
        ? (url.searchParams.get("v") ?? url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)/)?.[1])
        : null;
  if (ytId && /^[\w-]{11}$/.test(ytId)) {
    return { kind: "youtube", src: href };
  }

  // Vimeo share -> embed
  const vimeoMatch = host === "vimeo.com" ? url.pathname.match(/^\/(\d+)/) : null;
  if (vimeoMatch?.[1]) {
    return { kind: "iframe", src: `https://player.vimeo.com/video/${vimeoMatch[1]}?autoplay=1` };
  }
  if (host === "player.vimeo.com") {
    return { kind: "iframe", src: href };
  }

  // Google Drive file share -> preview embed
  const driveMatch = host === "drive.google.com" ? url.pathname.match(/^\/file\/d\/([^/]+)/) : null;
  if (driveMatch?.[1]) {
    return { kind: "iframe", src: `https://drive.google.com/file/d/${driveMatch[1]}/preview` };
  }

  // Dailymotion share -> embed
  const dmMatch =
    host === "dailymotion.com" ? url.pathname.match(/^\/video\/([a-zA-Z0-9]+)/) : null;
  if (dmMatch?.[1]) {
    return { kind: "iframe", src: `https://www.dailymotion.com/embed/video/${dmMatch[1]}` };
  }

  // Direct audio extensions
  if (/\.(?:mp3|wav|ogg|m4a|aac|flac|opus)(?:[?#].*)?$/i.test(href)) {
    return { kind: "audio", src: href };
  }

  return { kind: "video", src: href };
}

export function deriveLinkTitle(rawUrl: string): string {
  try {
    const url = new URL(rawUrl.trim());
    const seg = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "");
    const clean = seg
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[-_]+/g, " ")
      .trim();
    if (clean && clean !== "watch") return clean.slice(0, 60);
    return url.hostname.replace(/^www\./, "");
  } catch {
    return "Custom media link";
  }
}
