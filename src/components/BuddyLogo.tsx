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
  const styleVars = {
    width: size,
    height: size,
    ...(robotColor !== "auto" || animeProfile ? { "--avatar-accent": accent } : {}),
  } as CSSProperties;

  return (
    <div
      data-robot-style={robotStyle}
      className={`buddy-logo buddy-logo-${state} relative inline-flex shrink-0 items-center justify-center ${
        animeProfile ? "rounded-full" : "rounded-2xl"
      } ${className}`.trim()}
      style={styleVars}
      aria-hidden="true"
    >
      {active && <span className={`buddy-logo-ring ${animeProfile ? "!rounded-full" : ""}`} />}
      <div
        className={`buddy-logo-head relative z-10 h-full w-full overflow-hidden bg-black/95 ring-1 ring-white/10 ${
          animeProfile ? "rounded-full" : "rounded-2xl"
        }`}
      >
        <img
          src={animeProfile ? animeProfile.imageSrc : "/buddyx-logo.png"}
          alt={animeProfile ? animeProfile.name : "BuddyX"}
          referrerPolicy="no-referrer"
          className={`h-full w-full select-none object-cover ${animeProfile ? "object-top" : ""}`}
          draggable={false}
        />
        {state === "speaking" && (
          <span
            className="buddy-logo-mouth pointer-events-none absolute bottom-1 left-1/2 h-1 w-3 -translate-x-1/2 rounded-full opacity-90"
            style={{ backgroundColor: accent, boxShadow: `0 0 8px ${accent}` }}
          />
        )}
      </div>
    </div>
  );
}
