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
      return "oklch(0.78 0.16 205)";
    case "emerald":
      return "oklch(0.78 0.17 160)";
    case "amber":
      return "oklch(0.80 0.16 65)";
    case "violet":
      return "oklch(0.75 0.18 285)";
    case "rose":
      return "oklch(0.74 0.18 10)";
    default:
      return "var(--avatar-light)";
  }
}

export const ROBOT_COLORS: Array<{ id: RobotColor; label: string; swatch: string }> = [
  { id: "auto", label: "Match Theme", swatch: "var(--primary)" },
  { id: "cyan", label: "Electric Cyan", swatch: "oklch(0.78 0.16 205)" },
  { id: "emerald", label: "Neon Mint", swatch: "oklch(0.78 0.17 160)" },
  { id: "amber", label: "Warm Gold", swatch: "oklch(0.80 0.16 65)" },
  { id: "violet", label: "Cyber Violet", swatch: "oklch(0.75 0.18 285)" },
  { id: "rose", label: "Coral Rose", swatch: "oklch(0.74 0.18 10)" },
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
    id: "night",
    label: "Night Mode",
    description: "True OLED midnight for zero eye strain",
    swatch: "oklch(0.70 0.14 250)",
  },
  {
    id: "dark",
    label: "Emerald Dark",
    description: "Balanced studio dark with emerald glow",
    swatch: "oklch(0.78 0.17 160)",
  },
  {
    id: "deep",
    label: "Deep Obsidian",
    description: "Deep indigo focus atmosphere",
    swatch: "oklch(0.72 0.19 265)",
  },
  {
    id: "ocean",
    label: "Deep Ocean",
    description: "Cool cyan & abyssal slate tones",
    swatch: "oklch(0.76 0.15 210)",
  },
  {
    id: "forest",
    label: "Calm Forest",
    description: "Warm pine & sage dark canopy",
    swatch: "oklch(0.74 0.15 142)",
  },
  {
    id: "sunset",
    label: "Warm Dusk",
    description: "Cozy amber & plum evening mood",
    swatch: "oklch(0.76 0.16 45)",
  },
  {
    id: "rose",
    label: "Rose Velvet",
    description: "Soft dusk crimson & berry accents",
    swatch: "oklch(0.73 0.17 355)",
  },
  {
    id: "light",
    label: "Light Mode",
    description: "Crisp daylight minimalist workspace",
    swatch: "oklch(0.55 0.16 160)",
  },
];
