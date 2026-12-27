import { useState, type CSSProperties } from "react";
import { Sparkles } from "lucide-react";
import { getAnimeCharacter } from "@/lib/anime-characters";
import type { AvatarMood } from "@/lib/avatar-life";
import { resolveRobotAccent } from "@/lib/theme";
import type {
  AnimeCharacterId,
  AvatarAccessory,
  AvatarKind,
  BotGender,
  RobotColor,
  RobotStyle,
} from "@/lib/workspace";

export function BuddyAvatar({
  state = "ready",
  gender = "neutral",
  avatarKind = "robot",
  animeCharacterId = "aiko",
  robotStyle = "classic",
  robotColor = "auto",
  mood = "default",
  accessory = "none",
  level = 0,
  className = "",
}: {
  state?: "ready" | "listening" | "thinking" | "speaking";
  gender?: BotGender;
  avatarKind?: AvatarKind;
  animeCharacterId?: AnimeCharacterId;
  robotStyle?: RobotStyle;
  robotColor?: RobotColor;
  mood?: AvatarMood;
  accessory?: AvatarAccessory;
  level?: number;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const isFemale = gender === "female";
  const isMale = gender === "male";
  const shoulderLeft = isMale ? 84 : isFemale ? 114 : 96;
  const shoulderRight = isMale ? 276 : isFemale ? 246 : 264;
  const eyeRx = robotStyle === "cyber" ? 3 : isFemale ? 10 : 7;
  const headRadius = robotStyle === "cyber" ? 26 : isFemale ? 52 : 44;
  const faceRadius = robotStyle === "cyber" ? 16 : isFemale ? 34 : 28;
  const clampedLevel = Math.max(0, Math.min(1, level));
  const speakingEnergy = state === "speaking" ? Math.max(0.22, clampedLevel) : clampedLevel;
  const accent = resolveRobotAccent(robotColor);
  const showHeadphones = accessory === "headphones" || mood === "studying";
  const showGlasses = accessory === "glasses";
  const showHalo = accessory === "halo";
  const showCrown = accessory === "crown";

  const style = {
    "--voice-level": speakingEnergy,
    ...(robotColor !== "auto" ? { "--avatar-accent": accent } : {}),
  } as CSSProperties;

  if (avatarKind === "anime") {
    const profile = getAnimeCharacter(animeCharacterId);
    const activeGlow = robotColor === "auto" ? profile.accentHex : accent;
    const isTalking = state === "speaking";
    const mouthBars = [0.52, 0.88, 1, 0.84, 0.48];
    const animeStyle = {
      ...style,
      "--avatar-accent": activeGlow,
    } as CSSProperties;

    return (
      <div
        style={animeStyle}
        className={`buddy-avatar buddy-avatar-anime buddy-avatar-${state} buddy-avatar-${gender} buddy-mood-${mood} relative flex items-center justify-center p-1.5 ${className}`.trim()}
        aria-label={`BuddyX ${state}${mood !== "default" ? ` · ${mood}` : ""}`}
        role="img"
      >
        <div
          className="anime-ring-pulse relative aspect-square h-full max-h-full w-full max-w-full overflow-hidden rounded-full border-2 bg-background/80"
          style={{
            borderColor: isTalking || state === "listening" ? activeGlow : "var(--border)",
            boxShadow: isTalking
              ? `0 0 ${Math.round(14 + speakingEnergy * 24)}px ${activeGlow}70, inset 0 0 18px ${activeGlow}30`
              : state === "listening"
                ? `0 0 14px ${activeGlow}40`
                : "0 4px 16px rgba(0,0,0,0.22)",
          }}
        >
          {!imgFailed ? (
            <img
              src={profile.imageSrc}
              alt={`${profile.name} (${profile.gender === "woman" ? "Woman" : "Man"} Anime Companion)`}
              onError={() => setImgFailed(true)}
              className="anime-portrait-motion h-full w-full select-none object-cover object-top"
              draggable={false}
            />
          ) : (
            <div
              className="flex h-full w-full flex-col items-center justify-center gap-1 text-center"
              style={{
                background: `radial-gradient(circle at 50% 35%, ${profile.glowHex}35, ${activeGlow}15 70%, transparent)`,
              }}
            >
              <Sparkles className="size-7" style={{ color: activeGlow }} />
              <span className="font-display text-sm font-semibold">{profile.name}</span>
            </div>
          )}

          {/* Expressive vocal glow & bottom lip-cadence resonance bars */}
          <div
            className="pointer-events-none absolute inset-0 rounded-full transition-opacity duration-150"
            style={{
              background: isTalking
                ? `radial-gradient(circle at 50% 82%, ${activeGlow}44, transparent 55%)`
                : mood === "celebrating"
                  ? `radial-gradient(circle at 50% 25%, ${profile.glowHex}38, transparent 60%)`
                  : "none",
              opacity: isTalking ? 0.55 + speakingEnergy * 0.45 : mood === "celebrating" ? 0.8 : 0,
            }}
          />

          {(isTalking || state === "listening" || state === "thinking") && (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-1.5 flex items-end justify-center gap-0.5 px-2"
              aria-hidden="true"
            >
              {mouthBars.map((weight, idx) => {
                const heightPx = isTalking
                  ? Math.max(4, Math.round(4 + speakingEnergy * 14 * weight))
                  : state === "listening"
                    ? 5
                    : 4;
                return (
                  <span
                    key={idx}
                    className="anime-mouth-wave-bar w-1 rounded-full"
                    style={{
                      height: `${heightPx}px`,
                      backgroundColor: activeGlow,
                      boxShadow: `0 0 6px ${activeGlow}`,
                      opacity: isTalking ? 0.95 : 0.7,
                    }}
                  />
                );
              })}
            </div>
          )}

          {showCrown && (
            <span
              className="pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 rounded-full bg-background/85 px-1.5 py-0.5 text-[10px] font-bold shadow-xs"
              style={{ color: activeGlow }}
              aria-hidden="true"
            >
              ♛
            </span>
          )}
          {showHalo && (
            <span
              className="avatar-halo-ring pointer-events-none absolute inset-x-4 top-1 h-1.5 rounded-full border"
              style={{ borderColor: activeGlow, boxShadow: `0 0 10px ${activeGlow}` }}
              aria-hidden="true"
            />
          )}
          {mood === "sleepy" && (
            <span
              className="pointer-events-none absolute top-2 right-2 rounded-lg bg-background/85 px-1.5 py-0.5 text-[10px] font-bold"
              style={{ color: activeGlow }}
            >
              Zzz
            </span>
          )}
        </div>
      </div>
    );
  }

  // Dynamic robot vocal aperture geometry driven smoothly by speakingEnergy
  const mouthRx = Math.round((isFemale ? 14 : 17) + speakingEnergy * 5);
  const mouthRy = Math.max(3, Math.round(3 + speakingEnergy * (isFemale ? 10 : 12)));

  return (
    <div
      style={style}
      className={`buddy-avatar buddy-avatar-${state} buddy-avatar-${gender} buddy-style-${robotStyle} buddy-mood-${mood} ${className}`.trim()}
      aria-label={`BuddyX ${state}${mood !== "default" ? ` · ${mood}` : ""}`}
      role="img"
    >
      <svg viewBox="0 0 360 340" className="h-full w-full" aria-hidden="true">
        <ellipse cx="180" cy="322" rx={isFemale ? 92 : 104} ry="9" className="avatar-shadow" />

        {mood === "celebrating" && (
          <g className="avatar-celebrate-fx">
            <circle cx="72" cy="74" r="5" className="avatar-signal" />
            <circle cx="288" cy="70" r="5" className="avatar-signal" />
            <polygon
              points="94,40 98,50 108,50 100,56 103,66 94,60 85,66 88,56 80,50 90,50"
              className="avatar-signal"
            />
            <polygon
              points="266,44 269,52 277,52 271,57 273,65 266,60 259,65 261,57 255,52 263,52"
              className="avatar-signal"
            />
          </g>
        )}

        <g className="avatar-body">
          {isFemale ? (
            <>
              <path
                d="M114 304 C116 280 128 266 138 254 C122 236 124 212 152 208 H208 C236 212 238 236 222 254 C232 266 244 280 246 304 Q180 314 114 304 Z"
                className="avatar-shell"
              />
              <path d="M161 210V188H199V210Q180 226 161 210" className="avatar-joint" />
              <g className="avatar-arm-left">
                <path
                  d="M128 228 Q94 240 88 268 L84 294 Q92 304 104 296 L118 264"
                  className="avatar-shell"
                />
                <circle cx="94" cy="292" r="7" className="avatar-joint" />
              </g>
              <g className="avatar-arm-right">
                <path
                  d="M232 228 Q266 240 272 268 L276 294 Q268 304 256 296 L242 264"
                  className="avatar-shell"
                />
                <circle cx="266" cy="292" r="7" className="avatar-joint" />
              </g>
              <rect x="152" y="232" width="56" height="40" rx="14" className="avatar-inset" />
              <path
                d="M180 264 C169 256 166 248 172 243 C176 240 180 244 180 246 C180 244 184 240 188 243 C194 248 191 256 180 264 Z"
                className="avatar-signal"
              />
              <path d="M138 282 Q180 292 222 282" className="avatar-detail" />
            </>
          ) : (
            <>
              <path
                d={`M${shoulderLeft} 306 ${shoulderLeft + 9} 242Q114 210 146 208H214Q246 210 ${shoulderRight - 9} 242L${shoulderRight} 306Z`}
                className="avatar-shell"
              />
              <path d="M156 210V186H204V210Q180 228 156 210" className="avatar-joint" />
              <g className="avatar-arm-left">
                <path
                  d={`M${shoulderLeft + 15} 234Q78 242 74 268L70 298Q80 310 96 302L110 268`}
                  className="avatar-shell"
                />
                <circle cx="82" cy="296" r="8" className="avatar-joint" />
              </g>
              <g className="avatar-arm-right">
                <path
                  d={`M${shoulderRight - 15} 234Q282 242 286 268L290 298Q280 310 264 302L250 268`}
                  className="avatar-shell"
                />
                <circle cx="278" cy="296" r="8" className="avatar-joint" />
              </g>
              <rect x="148" y="234" width="64" height="42" rx="10" className="avatar-inset" />
              {robotStyle === "cyber" ? (
                <polygon points="180,242 193,255 180,268 167,255" className="avatar-signal" />
              ) : (
                <circle cx="180" cy="255" r="11" className="avatar-signal" />
              )}
              <circle cx="180" cy="255" r="16" fill="none" className="avatar-cheek" />
              <path d="M134 290H226" className="avatar-detail" />
            </>
          )}
        </g>

        <g className="avatar-head">
          {showHalo && (
            <ellipse
              cx="180"
              cy="34"
              rx="50"
              ry="10"
              fill="none"
              strokeWidth="5"
              className="avatar-signal avatar-halo-ring"
              style={{ stroke: "var(--avatar-accent, var(--avatar-light))" }}
            />
          )}

          {showCrown && (
            <path
              d="M142 66 L150 38 L168 54 L180 32 L192 54 L210 38 L218 66 Z"
              className="avatar-signal"
              stroke="var(--avatar-joint)"
              strokeWidth="2"
            />
          )}

          {isFemale ? (
            <>
              <path
                d="M94 128 C74 124 72 80 100 58 Q138 34 180 34 Q222 34 260 58 C288 80 286 124 266 128 C279 158 274 188 252 204 Q242 208 238 188 L244 134 Q246 80 180 80 Q114 80 116 134 L122 188 Q118 208 108 204 C86 188 81 158 94 128 Z"
                className="avatar-hair"
              />
              <circle cx="92" cy="126" r="10" className="avatar-joint" />
              <circle cx="268" cy="126" r="10" className="avatar-joint" />
              <circle cx="92" cy="126" r="4.5" className="avatar-signal" />
              <circle cx="268" cy="126" r="4.5" className="avatar-signal" />
              <path d="M158 46 Q180 34 202 46 Q180 56 158 46 Z" className="avatar-signal" />
            </>
          ) : (
            <>
              <path d="M180 64V44" className="avatar-detail" />
              <circle cx="180" cy="38" r="8" className="avatar-signal" />
              {isMale ? (
                <>
                  <rect x="80" y="108" width="20" height="58" rx="6" className="avatar-joint" />
                  <rect x="260" y="108" width="20" height="58" rx="6" className="avatar-joint" />
                </>
              ) : (
                <>
                  <rect x="82" y="110" width="18" height="54" rx="9" className="avatar-joint" />
                  <rect x="260" y="110" width="18" height="54" rx="9" className="avatar-joint" />
                </>
              )}
            </>
          )}

          {showHeadphones && (
            <g className="avatar-accessory-headphones">
              <path
                d="M90 124 C90 54 270 54 270 124"
                fill="none"
                stroke="var(--avatar-joint)"
                strokeWidth="9"
                strokeLinecap="round"
              />
              <rect x="74" y="106" width="22" height="46" rx="10" className="avatar-signal" />
              <rect x="264" y="106" width="22" height="46" rx="10" className="avatar-signal" />
            </g>
          )}

          <rect
            x={isFemale ? 104 : 98}
            y={isFemale ? 68 : 66}
            width={isFemale ? 152 : 164}
            height={isFemale ? 130 : 134}
            rx={headRadius}
            className="avatar-shell"
          />
          <rect
            x={isFemale ? 118 : 114}
            y={isFemale ? 84 : 84}
            width={isFemale ? 124 : 132}
            height={isFemale ? 96 : 98}
            rx={faceRadius}
            className="avatar-face"
          />

          <g
            className="avatar-brows"
            style={{
              transform:
                state === "speaking"
                  ? `translateY(${(-speakingEnergy * 3.5).toFixed(1)}px)`
                  : undefined,
            }}
          >
            {isFemale ? (
              <>
                <path d="M130 101 Q144 90 158 99" className="avatar-brow" />
                <path d="M202 99 Q216 90 230 101" className="avatar-brow" />
              </>
            ) : (
              <>
                <path d="M132 103Q145 95 156 102" className="avatar-brow" />
                <path d="M204 102Q215 95 228 103" className="avatar-brow" />
              </>
            )}
          </g>

          <g className="avatar-eyes">
            {mood === "sleepy" ? (
              <>
                <path d="M133 125 Q146 132 159 125" className="avatar-mouth" />
                <path d="M201 125 Q214 132 227 125" className="avatar-mouth" />
              </>
            ) : mood === "celebrating" ? (
              <>
                <path d="M134 126 Q146 112 158 126" className="avatar-mouth" />
                <path d="M202 126 Q214 112 226 126" className="avatar-mouth" />
              </>
            ) : robotStyle === "visor" ? (
              <>
                <rect x="128" y="113" width="104" height="20" rx="10" className="avatar-signal" />
                <g className="avatar-pupils">
                  <rect x="148" y="119" width="14" height="8" rx="4" fill="var(--background)" />
                  <rect x="198" y="119" width="14" height="8" rx="4" fill="var(--background)" />
                </g>
              </>
            ) : robotStyle === "humanoid" || isFemale ? (
              <>
                <ellipse
                  cx="146"
                  cy="123"
                  rx={isFemale ? 13 : 12}
                  ry={isFemale ? 14 : 12}
                  className="avatar-signal"
                />
                <ellipse
                  cx="214"
                  cy="123"
                  rx={isFemale ? 13 : 12}
                  ry={isFemale ? 14 : 12}
                  className="avatar-signal"
                />
                <g className="avatar-pupils">
                  <circle cx="146" cy="124" r={isFemale ? 5.6 : 5} fill="var(--background)" />
                  <circle cx="214" cy="124" r={isFemale ? 5.6 : 5} fill="var(--background)" />
                  <circle cx="150" cy="118" r="2.6" fill="white" />
                  <circle cx="218" cy="118" r="2.6" fill="white" />
                  {isFemale && (
                    <>
                      <circle cx="142" cy="128" r="1.4" fill="white" opacity="0.85" />
                      <circle cx="210" cy="128" r="1.4" fill="white" opacity="0.85" />
                    </>
                  )}
                </g>
              </>
            ) : (
              <>
                <rect x="135" y="112" width="18" height="24" rx={eyeRx} className="avatar-signal" />
                <rect x="207" y="112" width="18" height="24" rx={eyeRx} className="avatar-signal" />
                <g className="avatar-pupils">
                  <circle cx="144" cy="121" r="3.4" fill="var(--background)" />
                  <circle cx="216" cy="121" r="3.4" fill="var(--background)" />
                </g>
              </>
            )}

            {isFemale && mood !== "sleepy" && mood !== "celebrating" && (
              <>
                <path d="M134 114 Q126 109 122 103" className="avatar-lash" />
                <path d="M133 120 Q124 118 120 113" className="avatar-lash" />
                <path d="M226 114 Q234 109 238 103" className="avatar-lash" />
                <path d="M227 120 Q236 118 240 113" className="avatar-lash" />
              </>
            )}
          </g>

          {showGlasses && (
            <g className="avatar-accessory-glasses">
              <rect
                x="126"
                y="108"
                width="42"
                height="28"
                rx="8"
                fill="none"
                stroke="white"
                strokeWidth="3"
                opacity="0.9"
              />
              <rect
                x="192"
                y="108"
                width="42"
                height="28"
                rx="8"
                fill="none"
                stroke="white"
                strokeWidth="3"
                opacity="0.9"
              />
              <line
                x1="168"
                y1="120"
                x2="192"
                y2="120"
                stroke="white"
                strokeWidth="3"
                opacity="0.9"
              />
            </g>
          )}

          {state === "speaking" ? (
            <g className="avatar-mouth-group">
              <ellipse
                cx="180"
                cy="154"
                rx={mouthRx}
                ry={mouthRy}
                className="avatar-mouth-speaking"
              />
              <ellipse
                cx="180"
                cy="157"
                rx={Math.max(6, Math.round(mouthRx * 0.52))}
                ry={Math.max(2, Math.round(mouthRy * 0.48))}
                fill="var(--background)"
                opacity="0.4"
              />
            </g>
          ) : mood === "celebrating" ? (
            <path d="M158 148 Q180 170 202 148" className="avatar-mouth" />
          ) : mood === "sleepy" ? (
            <circle cx="180" cy="155" r="4.5" fill="none" className="avatar-mouth" />
          ) : state === "listening" ? (
            <path
              d={isFemale ? "M165 151 Q180 163 195 151" : "M164 152Q180 162 196 152"}
              className="avatar-mouth avatar-mouth-listen"
            />
          ) : state === "thinking" ? (
            <path d="M166 154Q180 146 194 154" className="avatar-mouth" />
          ) : isFemale ? (
            <path d="M164 149 Q172 159 180 156 Q188 159 196 149" className="avatar-mouth" />
          ) : (
            <path d="M162 150Q180 165 198 150" className="avatar-mouth" />
          )}

          {isFemale ? (
            <>
              <ellipse cx="131" cy="145" rx="9" ry="4.5" className="avatar-blush" />
              <ellipse cx="229" cy="145" rx="9" ry="4.5" className="avatar-blush" />
            </>
          ) : (
            <path d="M118 162H134M226 162H242" className="avatar-cheek" />
          )}
        </g>

        {mood === "studying" && (
          <g className="avatar-holo-book" opacity="0.92">
            <rect
              x="128"
              y="264"
              width="104"
              height="46"
              rx="8"
              fill="var(--background)"
              stroke="var(--avatar-accent, var(--avatar-light))"
              strokeWidth="2.5"
              opacity="0.95"
            />
            <line
              x1="180"
              y1="268"
              x2="180"
              y2="306"
              stroke="var(--avatar-accent, var(--avatar-light))"
              strokeWidth="2"
              opacity="0.7"
            />
            <line
              x1="138"
              y1="278"
              x2="170"
              y2="278"
              stroke="var(--avatar-accent, var(--avatar-light))"
              strokeWidth="2"
            />
            <line
              x1="138"
              y1="288"
              x2="168"
              y2="288"
              stroke="var(--avatar-accent, var(--avatar-light))"
              strokeWidth="2"
              opacity="0.65"
            />
            <line
              x1="190"
              y1="278"
              x2="222"
              y2="278"
              stroke="var(--avatar-accent, var(--avatar-light))"
              strokeWidth="2"
            />
            <line
              x1="190"
              y1="288"
              x2="220"
              y2="288"
              stroke="var(--avatar-accent, var(--avatar-light))"
              strokeWidth="2"
              opacity="0.65"
            />
          </g>
        )}

        {mood === "sleepy" && (
          <text
            x="276"
            y="62"
            fontSize="20"
            fontWeight="700"
            className="avatar-signal"
            opacity="0.85"
          >
            Zzz
          </text>
        )}
      </svg>
    </div>
  );
}
