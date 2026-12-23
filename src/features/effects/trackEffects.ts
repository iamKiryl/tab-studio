import type { InstrumentType } from "../../types/song";
import { board, parseBoard, type Board, type Preset } from "./presets";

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

/** Built-in presets for song tracks, one per kind of instrument. */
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

export function trackPresetFor(instrument: InstrumentType): Preset {
  return TRACK_PRESETS.find((preset) => preset.id === PRESET_BY_INSTRUMENT[instrument]) ?? TRACK_PRESETS[0];
}

/** Effects switched on for the first time on a track: its instrument's preset. */
export function initialTrackEffects(instrument: InstrumentType): TrackEffects {
  const preset = trackPresetFor(instrument);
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
