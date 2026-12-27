import type { AnimeCharacterId } from "./workspace";

export interface AnimeCharacterMeta {
  id: AnimeCharacterId;
  name: string;
  gender: "woman" | "man";
  title: string;
  tagline: string;
  accentHex: string;
  glowHex: string;
  voiceTone: "female" | "male";
}

export const ANIME_CHARACTER_META: readonly AnimeCharacterMeta[] = [
  {
    id: "aiko",
    name: "Aiko",
    gender: "woman",
    title: "Starlight Strategist",
    tagline: "Calm, luminous focus with gentle clarity",
    accentHex: "#38bdf8",
    glowHex: "#67e8f9",
    voiceTone: "female",
  },
  {
    id: "hana",
    name: "Hana",
    gender: "woman",
    title: "Sunlit Muse",
    tagline: "Warm, encouraging energy for creative work",
    accentHex: "#f59e0b",
    glowHex: "#fcd34d",
    voiceTone: "female",
  },
  {
    id: "rei",
    name: "Rei",
    gender: "woman",
    title: "Velvet Tactician",
    tagline: "Sharp composure and poised analytical edge",
    accentHex: "#c084fc",
    glowHex: "#f472b6",
    voiceTone: "female",
  },
  {
    id: "ren",
    name: "Ren",
    gender: "man",
    title: "Emerald Architect",
    tagline: "Steady, thoughtful execution under pressure",
    accentHex: "#10b981",
    glowHex: "#6ee7b7",
    voiceTone: "male",
  },
  {
    id: "kaito",
    name: "Kaito",
    gender: "man",
    title: "Solar Vanguard",
    tagline: "Confident momentum and uplifting drive",
    accentHex: "#fb923c",
    glowHex: "#fde047",
    voiceTone: "male",
  },
  {
    id: "sora",
    name: "Sora",
    gender: "man",
    title: "Azure Navigator",
    tagline: "Crisp focus for fast problem solving",
    accentHex: "#3b82f6",
    glowHex: "#7dd3fc",
    voiceTone: "male",
  },
] as const;

export function getAnimeCharacterMeta(id?: string | null): AnimeCharacterMeta {
  const normalized = (id ?? "").trim().toLowerCase();
  return (
    ANIME_CHARACTER_META.find((character) => character.id === normalized) ?? ANIME_CHARACTER_META[0]
  );
}
