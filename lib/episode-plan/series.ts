import { toAd, type AdSettings } from "@/lib/ads/settings";
import { GRADES, toGrade, type Grade } from "@/lib/film/sound-plan";
import { toStory, type SeasonStory } from "@/lib/writer/story";

/** A show's look, music and sound, decided once and reused by every episode. Pure code. */
export type OutlineEpisode = { title: string; logline: string };
export type SeriesBible = {
  /** The whole show in one sentence, for viewers. */
  synopsis: string;
  /** Camera, light, colour and production design, in words the video model understands. */
  look: string;
  grade: Grade;
  music: string;
  sound: string;
  outline: OutlineEpisode[];
  /** The season story every script is written from. Older shows have none until one is written. */
  story?: SeasonStory;
  /** Put away: left out of the home page and show lists. Nothing is deleted. */
  hidden?: boolean;
  /** Drawn as 2D anime. Chosen when the show is made, and never changed after. */
  anime?: boolean;
  /** Only on an ad: its length, end card and two versions. */
  ad?: AdSettings;
};

export const EMPTY_BIBLE: SeriesBible = { synopsis: "", look: "", grade: "natural", music: "", sound: "", outline: [] };
export const MAX_OUTLINE = 40;
export const MAX_SYNOPSIS = 400;
export const MAX_SHOW_TITLE = 120;
export { GRADES };

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

/** A typed show title on one line. Empty means it cannot be used. */
export const cleanShowTitle = (value: unknown) => text(value, MAX_SHOW_TITLE);

export const isHiddenShow = (show: { bible?: unknown }) => toBible(show.bible).hidden === true;

/** Clean untrusted input: the database, the AI's answer, or the page's edited copy. */
export function toBible(raw: unknown): SeriesBible {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ad = toAd(input.ad);
  const story = toStory(input.story);
  return {
    synopsis: text(input.synopsis, MAX_SYNOPSIS),
    look: text(input.look, 600),
    grade: toGrade(input.grade),
    music: text(input.music, 400),
    sound: text(input.sound, 300),
    outline: (Array.isArray(input.outline) ? input.outline : [])
      .slice(0, MAX_OUTLINE)
      .map((item) => ({ title: text(item?.title, 120), logline: text(item?.logline, 400) }))
      .filter((item) => item.title || item.logline),
    ...(story ? { story } : {}),
    ...(input.hidden === true ? { hidden: true } : {}),
    ...(input.anime === true ? { anime: true } : {}),
    ...(ad ? { ad } : {}),
  };
}
