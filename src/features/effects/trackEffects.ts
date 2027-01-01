import type { InstrumentType, Track } from "../../types/song";
import { board, parseBoard, type Board, type Preset } from "./presets";
import { trackSound } from "./trackSound";

/**
 * Effects on the song's tracks (4.7): each track can have a chain of the same effects as the
 * live guitar. A track with effects on plays from a synthesizer of its own (see
 * playback/trackSynths.ts); without, it stays in the shared one, as before.
 */

export interface TrackEffects {
  enabled: boolean;
  /** The preset the board came from; null once it no longer matches one. */
  presetId: string | null;
  board: Board;
}

/** Effects of a song's tracks, by track id. */
export type TrackEffectsMap = Record<string, TrackEffects>;

/** Built-in presets for song tracks, one per kind of instrument, and one for a clean guitar. */
export const TRACK_PRESETS: Preset[] = [
  {
    id: "track-guitar",
    name: "Guitar: drive + cabinet",
    factory: true,
    board: board({
      drive: { enabled: true, params: { curve: 0, drive: 16, tone: 4500, level: -16 } },
      eq: { enabled: true, params: { bass: 1, mid: 2 } },
      cabinet: { enabled: true },
    }),
  },
  {
    id: "track-guitar-clean",
    name: "Clean guitar: cabinet + reverb",
    factory: true,
    board: board({
      eq: { enabled: true, params: { bass: 1, treble: 1 } },
      cabinet: { enabled: true, params: { brightness: 6000 } },
      reverb: { enabled: true, params: { size: 1.6, mix: 15 } },
    }),
  },
  {
    id: "track-bass",
    name: "Bass: compressor",
    factory: true,
    board: board({
      compressor: { enabled: true, params: { threshold: -26, ratio: 4, attack: 10, makeup: -8 } },
      eq: { enabled: true, params: { bass: 2, mid: -1 } },
    }),
  },
  {
    id: "track-drums",
    name: "Drums: compressor, EQ, room",
    factory: true,
    board: board({
      compressor: { enabled: true, params: { threshold: -22, ratio: 3, attack: 15, release: 120, makeup: -6 } },
      eq: { enabled: true, params: { bass: 2, mid: -2, presence: 2 } },
      reverb: { enabled: true, params: { size: 0.8, damping: 60, mix: 18 } },
    }),
  },
  {
    id: "track-keys",
    name: "Keys: chorus + reverb",
    factory: true,
    board: board({
      chorus: { enabled: true, params: { rate: 0.6, depth: 2.5, mix: 35 } },
      reverb: { enabled: true, params: { size: 2.2, mix: 25 } },
    }),
  },
];

const PRESET_BY_INSTRUMENT: Record<InstrumentType, string> = {
  guitar: "track-guitar",
  bass: "track-bass",
  drums: "track-drums",
  piano: "track-keys",
  synth: "track-keys",
};

type PlayedTrack = Pick<Track, "instrument" | "guitarSound">;

export function trackPresetFor(track: PlayedTrack): Preset {
  // A guitar whose score says nothing of its sound gets the drive, as it always did.
  const clean = track.guitarSound !== undefined && trackSound(track) === "clean";
  const id = clean ? "track-guitar-clean" : PRESET_BY_INSTRUMENT[track.instrument];
  return TRACK_PRESETS.find((preset) => preset.id === id) ?? TRACK_PRESETS[0];
}

/** Effects switched on for the first time on a track: the preset for its instrument. */
export function initialTrackEffects(track: PlayedTrack): TrackEffects {
  const preset = trackPresetFor(track);
  return { enabled: true, presetId: preset.id, board: preset.board };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTrackEffects(value: unknown): TrackEffects | undefined {
  if (!isRecord(value) || typeof value.enabled !== "boolean") {
    return undefined;
  }
  const parsedBoard = parseBoard(value.board);
  if (!parsedBoard) {
    return undefined;
  }
  return {
    enabled: value.enabled,
    presetId: typeof value.presetId === "string" ? value.presetId : null,
    board: parsedBoard,
  };
}

/** Saved track effects, by song id, then track id. */
export type SongTrackEffects = Record<string, TrackEffectsMap>;

/** How many songs' track effects are kept; the oldest go first. */
export const MAX_SAVED_TRACK_EFFECTS = 30;

/** Track effects from storage: broken entries are left out. */
export function parseSongTrackEffects(value: unknown): SongTrackEffects | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const songs: SongTrackEffects = {};
  for (const [songId, tracks] of Object.entries(value)) {
    if (!isRecord(tracks)) {
      continue;
    }
    const parsed = Object.entries(tracks).flatMap(([trackId, effects]) => {
      const item = parseTrackEffects(effects);
      return item ? [[trackId, item] as const] : [];
    });
    if (parsed.length) {
      songs[songId] = Object.fromEntries(parsed);
    }
  }
  return songs;
}

/** Saves a song's track effects, newest last, dropping the oldest past the limit. */
export function rememberTrackEffects(saved: SongTrackEffects, songId: string, effects: TrackEffectsMap): SongTrackEffects {
  const others = Object.entries(saved).filter(([id]) => id !== songId);
  const entries: Array<[string, TrackEffectsMap]> = Object.keys(effects).length ? [...others, [songId, effects]] : others;
  return Object.fromEntries(entries.slice(-MAX_SAVED_TRACK_EFFECTS));
}
