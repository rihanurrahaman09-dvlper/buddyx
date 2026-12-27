import aikoPortrait from "../assets/images/anime_woman_aiko_1797172883556.jpg";
import hanaPortrait from "../assets/images/anime_woman_hana_1797172884254.jpg";
import reiPortrait from "../assets/images/anime_woman_rei_1797172886101.jpg";
import renPortrait from "../assets/images/anime_man_ren_1797172886207.jpg";
import kaitoPortrait from "../assets/images/anime_man_kaito_1797172885319.jpg";
import soraPortrait from "../assets/images/anime_man_sora_1797172887779.jpg";
import { ANIME_CHARACTER_META, type AnimeCharacterMeta } from "./anime-character-meta";
import type { AnimeCharacterId } from "./workspace";

export interface AnimeCharacterProfile extends AnimeCharacterMeta {
  imageSrc: string;
}

const PORTRAIT_BY_ID: Record<AnimeCharacterId, string> = {
  aiko: aikoPortrait,
  hana: hanaPortrait,
  rei: reiPortrait,
  ren: renPortrait,
  kaito: kaitoPortrait,
  sora: soraPortrait,
};

export const ANIME_CHARACTERS: readonly AnimeCharacterProfile[] = ANIME_CHARACTER_META.map(
  (meta) => ({
    ...meta,
    imageSrc: PORTRAIT_BY_ID[meta.id],
  }),
);

export function getAnimeCharacter(id?: string | null): AnimeCharacterProfile {
  const normalized = (id ?? "").trim().toLowerCase();
  return ANIME_CHARACTERS.find((character) => character.id === normalized) ?? ANIME_CHARACTERS[0];
}
