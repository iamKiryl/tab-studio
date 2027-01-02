import { useEffect, useState } from "react";
import type { Song, TrackMix, TrackMixState } from "../../types/song";
import { MAX_TRACK_GAIN } from "../playback/mixLevels";

/**
 * Settings kept between visits, in localStorage: one key each, so a damaged value loses only
 * itself. Every value is checked when read; anything unexpected falls back to the default.
 */

const PREFIX = "tab-studio:";

/** Turns a stored value (already JSON-parsed) into a setting, or undefined if it is not one. */
export type Validator<T> = (value: unknown) => T | undefined;

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    // Storage can be blocked (privacy settings): settings then last for the visit only.
    return null;
  }
}

export function readSetting<T>(key: string, validate: Validator<T>, fallback: T, storage = browserStorage()): T {
  try {
    const raw = storage?.getItem(PREFIX + key);
    if (raw === null || raw === undefined) {
      return fallback;
    }
    return validate(JSON.parse(raw)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeSetting(key: string, value: unknown, storage = browserStorage()) {
  try {
    storage?.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Full or blocked storage: the setting is not kept, nothing else breaks.
  }
}

/** useState whose value is read from storage at first and written back on every change. */
export function usePersistentState<T>(key: string, validate: Validator<T>, fallback: T) {
  const [value, setValue] = useState<T>(() => readSetting(key, validate, fallback));
  useEffect(() => writeSetting(key, value), [key, value]);
  return [value, setValue] as const;
}

export const isNumberIn =
  (min: number, max: number): Validator<number> =>
  (value) =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : undefined;

export const isOneOf =
  <T extends string>(...options: T[]): Validator<T> =>
  (value) =>
    options.includes(value as T) ? (value as T) : undefined;

export const isString: Validator<string> = (value) => (typeof value === "string" ? value : undefined);

export const isStringOrNull: Validator<string | null> = (value) =>
  value === null || typeof value === "string" ? value : undefined;

function isTrackMixState(value: unknown): value is TrackMixState {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const state = value as Record<string, unknown>;
  return (
    typeof state.muted === "boolean" &&
    typeof state.solo === "boolean" &&
    isNumberIn(0, MAX_TRACK_GAIN)(state.volume) !== undefined &&
    (state.pan === undefined || isNumberIn(-1, 1)(state.pan) !== undefined)
  );
}

/** What is kept for a song: under its id, or else under the one it had before. */
export function keptFor<T>(kept: Record<string, T>, { id, formerId }: Pick<Song, "id" | "formerId">): T | undefined {
  return kept[id] ?? (formerId === undefined ? undefined : kept[formerId]);
}

/** Saved track mixes, by song id. */
export type SongMixes = Record<string, TrackMix>;

/** How many songs' mixes are kept; the oldest go first. */
export const MAX_SAVED_MIXES = 30;

export const isSongMixes: Validator<SongMixes> = (value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const mixes: SongMixes = {};
  for (const [songId, mix] of Object.entries(value)) {
    if (typeof mix !== "object" || mix === null) {
      continue;
    }
    const tracks = Object.entries(mix).filter((entry): entry is [string, TrackMixState] => isTrackMixState(entry[1]));
    if (tracks.length) {
      mixes[songId] = Object.fromEntries(tracks);
    }
  }
  return mixes;
};

/** The song's default mix with the saved one laid over it, for the tracks the song has. */
export function restoreMix(initial: TrackMix, saved: TrackMix | undefined): TrackMix {
  if (!saved) {
    return initial;
  }
  return Object.fromEntries(
    Object.entries(initial).map(([trackId, state]) => [trackId, saved[trackId] ?? state]),
  );
}

/** Saves a song's mix, newest last, dropping the oldest past the limit. */
export function rememberMix(mixes: SongMixes, songId: string, mix: TrackMix): SongMixes {
  const others = Object.entries(mixes).filter(([id]) => id !== songId);
  return Object.fromEntries([...others, [songId, mix]].slice(-MAX_SAVED_MIXES));
}

export const isBoolean: Validator<boolean> = (value) => (typeof value === "boolean" ? value : undefined);
