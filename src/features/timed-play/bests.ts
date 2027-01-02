import type { Song } from "../../types/song";
import type { Validator } from "../settings/settings";

/** The best run of a track at a speed. */
export interface Best {
  points: number;
  /** Notes and chords in time, of all of them. */
  hit: number;
  total: number;
  /** When it was played, in ms since 1970. */
  playedAt: number;
}

/** By song, track and speed (see `bestKey`), the oldest first. */
export type Bests = Record<string, Best>;

/** How many are kept; the oldest go first. */
export const MAX_BESTS = 300;

/** With the title and the artist as written, and the former id: so the kept ones are found. */
export function bestKey(
  { id, formerId, title, artist }: Pick<Song, "id" | "formerId" | "title" | "artist">,
  trackId: string,
  speed: number,
) {
  return [formerId ?? id, title, artist, trackId, speed].join("/");
}

export const isBests: Validator<Bests> = (value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, Best] => isBest(entry[1])));
};

function isBest(value: unknown): value is Best {
  const { points, hit, total, playedAt } = (value ?? {}) as Partial<Best>;
  return [points, hit, total, playedAt].every((number) => typeof number === "number" && Number.isFinite(number) && number >= 0);
}

/** Whether a run is the best so far: a run worth nothing is not. */
export function isNewBest(best: Best | undefined, points: number) {
  return points > (best?.points ?? 0);
}

export function rememberBest(bests: Bests, key: string, best: Best): Bests {
  const others = Object.entries(bests).filter(([other]) => other !== key);
  return Object.fromEntries([...others, [key, best]].slice(-MAX_BESTS));
}
