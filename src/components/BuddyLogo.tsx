import type { CSSProperties } from "react";
import type { BuddyAvatarState } from "@/contexts/LiveVoiceContext";
import { getAnimeCharacter } from "@/lib/anime-characters";
import { resolveRobotAccent } from "@/lib/theme";
import type { AnimeCharacterId, AvatarKind, RobotColor, RobotStyle } from "@/lib/workspace";

export function BuddyLogo({
  state = "ready",
  size = 40,
  robotStyle = "classic",
  robotColor = "auto",
  avatarKind = "robot",
  animeCharacterId = "aiko",
  className = "",
}: {
  state?: BuddyAvatarState;
  size?: number;
  robotStyle?: RobotStyle;
  robotColor?: RobotColor;
  avatarKind?: AvatarKind;
  animeCharacterId?: AnimeCharacterId;
  className?: string;
}) {
  const active = state === "speaking" || state === "listening" || state === "thinking";
  const animeProfile = avatarKind === "anime" ? getAnimeCharacter(animeCharacterId) : null;
  const accent =
    robotColor === "auto" && animeProfile ? animeProfile.accentHex : resolveRobotAccent(robotColor);
  const barColor = robotColor === "auto" ? "var(--primary)" : accent;
  const styleVars = {
    width: size,
    height: size,
    ...(robotColor !== "auto" || animeProfile ? { "--avatar-accent": accent } : {}),
  } as CSSProperties;

  if (animeProfile) {
    return (
      <div
        data-robot-style={robotStyle}
        className={`buddy-logo buddy-logo-${state} relative inline-flex shrink-0 items-center justify-center rounded-full ${className}`.trim()}
        style={styleVars}
        aria-hidden="true"
      >
        <div
          className={`buddy-logo-head relative z-10 h-full w-full overflow-hidden rounded-full bg-card ring-1 transition-colors ${
            active ? "ring-primary/60" : "ring-border"
          }`}
        >
          <img
            src={animeProfile.imageSrc}
            alt={animeProfile.name}
            referrerPolicy="no-referrer"
            className="h-full w-full select-none object-cover object-top"
            draggable={false}
          />
        </div>
      </div>
    );
  }

  const radius = Math.max(8, Math.round(size * 0.26));

  return (
    <div
      data-robot-style={robotStyle}
      className={`buddy-logo buddy-logo-${state} relative inline-flex shrink-0 items-center justify-center ${className}`.trim()}
      style={{ ...styleVars, borderRadius: radius }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        className="h-full w-full select-none"
        role="img"
        aria-label="BuddyX"
      >
        <rect width="64" height="64" rx="16" style={{ fill: "var(--logo-surface, var(--card))" }} />
        <rect
          x="1"
          y="1"
          width="62"
          height="62"
          rx="15"
          style={{
            stroke: active ? barColor : "var(--border)",
            strokeOpacity: active ? 0.55 : 1,
          }}
          strokeWidth="2"
        />
        <rect
          x="18.5"
          y="25"
          width="5.5"
          height="14"
          rx="2.75"
          className={state === "speaking" ? "buddy-logo-bar-1" : ""}
          style={{ fill: barColor, opacity: active ? 0.95 : 0.68 }}
        />
        <rect
          x="29.25"
          y="17"
          width="5.5"
          height="30"
          rx="2.75"
          className={state === "speaking" ? "buddy-logo-bar-2" : ""}
          style={{ fill: "var(--foreground)" }}
        />
        <rect
          x="40"
          y="22.5"
          width="5.5"
          height="19"
          rx="2.75"
          className={state === "speaking" ? "buddy-logo-bar-3" : ""}
          style={{ fill: barColor, opacity: active ? 1 : 0.85 }}
        />
      </svg>
    </div>
  );
}
