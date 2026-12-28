import type { RobotColor, ThemeMood } from "./workspace";

export const THEME_STORAGE_KEY = "buddyx:theme-mood";

const THEME_CLASSES = [
  "dark",
  "theme-night",
  "theme-dark",
  "theme-deep",
  "theme-light",
  "theme-ocean",
  "theme-sunset",
  "theme-forest",
  "theme-rose",
] as const;

export function readStoredThemeMood(): ThemeMood | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (
      raw === "night" ||
      raw === "dark" ||
      raw === "deep" ||
      raw === "light" ||
      raw === "ocean" ||
      raw === "sunset" ||
      raw === "forest" ||
      raw === "rose"
    ) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function writeStoredThemeMood(theme: ThemeMood) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

export function applyThemeMood(theme: ThemeMood) {
  writeStoredThemeMood(theme);
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove(...THEME_CLASSES);
  if (theme !== "light") {
    root.classList.add("dark");
  }
  root.classList.add(`theme-${theme}`);
  root.setAttribute("data-theme", theme);
}

export function resolveRobotAccent(color: RobotColor): string {
  switch (color) {
    case "cyan":
      return "oklch(0.73 0.11 215)";
    case "emerald":
      return "oklch(0.72 0.12 158)";
    case "amber":
      return "oklch(0.77 0.12 72)";
    case "violet":
      return "oklch(0.71 0.13 265)";
    case "rose":
      return "oklch(0.72 0.12 10)";
    default:
      return "var(--avatar-light)";
  }
}

export const ROBOT_COLORS: Array<{ id: RobotColor; label: string; swatch: string }> = [
  { id: "auto", label: "Match Theme", swatch: "var(--primary)" },
  { id: "cyan", label: "Slate Sky", swatch: "oklch(0.73 0.11 215)" },
  { id: "emerald", label: "Soft Sage", swatch: "oklch(0.72 0.12 158)" },
  { id: "amber", label: "Warm Sand", swatch: "oklch(0.77 0.12 72)" },
  { id: "violet", label: "Muted Iris", swatch: "oklch(0.71 0.13 265)" },
  { id: "rose", label: "Dusty Rose", swatch: "oklch(0.72 0.12 10)" },
];

export const ROBOT_STYLES: Array<{
  id: "classic" | "visor" | "humanoid" | "cyber";
  label: string;
}> = [
  { id: "classic", label: "Classic Bot" },
  { id: "visor", label: "Smart Visor" },
  { id: "humanoid", label: "Friendly Eyes" },
  { id: "cyber", label: "Neo Cyber" },
];

export const THEME_MOODS: Array<{
  id: ThemeMood;
  label: string;
  description: string;
  swatch: string;
}> = [
  {
    id: "dark",
    label: "Studio Dark",
    description: "Calm graphite dark with soft indigo accent",
    swatch: "oklch(0.71 0.125 258)",
  },
  {
    id: "light",
    label: "Paper Light",
    description: "Clean daylight workspace with crisp ink contrast",
    swatch: "oklch(0.49 0.145 258)",
  },
  {
    id: "night",
    label: "Midnight OLED",
    description: "True low-glare black for late-night focus",
    swatch: "oklch(0.70 0.11 250)",
  },
  {
    id: "deep",
    label: "Deep Slate",
    description: "Subtle indigo-slate quiet workspace",
    swatch: "oklch(0.72 0.125 272)",
  },
  {
    id: "ocean",
    label: "Mist Ocean",
    description: "Cool slate-blue horizon tones",
    swatch: "oklch(0.73 0.105 215)",
  },
  {
    id: "forest",
    label: "Quiet Pine",
    description: "Restrained sage & deep charcoal canopy",
    swatch: "oklch(0.71 0.105 150)",
  },
  {
    id: "sunset",
    label: "Warm Dusk",
    description: "Muted amber & charcoal evening warmth",
    swatch: "oklch(0.75 0.115 58)",
  },
  {
    id: "rose",
    label: "Soft Rose",
    description: "Subtle dusty rose on dark charcoal",
    swatch: "oklch(0.72 0.12 355)",
  },
];
