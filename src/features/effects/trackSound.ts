import type { Track } from "../../types/song";
import { FACTORY_PRESETS, findPreset, parseBoard, type PlayedBoard } from "./presets";

/** The kinds of sound a song asks a guitarist for, by what the score says of the track. */
export type TrackSound = "clean" | "overdrive" | "distortion" | "bass";

export const SOUND_NAMES: Record<TrackSound, string> = {
  clean: "clean guitar",
  overdrive: "overdriven guitar",
  distortion: "distorted guitar",
  bass: "bass",
};

/** What the live guitar starts with for each kind, until the player chooses something else. */
const PRESET_FOR_SOUND: Record<TrackSound, string> = {
  clean: "factory-clean",
  overdrive: "factory-crunch",
  distortion: "factory-lead",
  bass: "factory-bass",
};

/** The track's sound, or null if it is not played on a guitar or a bass. */
export function trackSound(track: Pick<Track, "instrument" | "guitarSound"> | undefined): TrackSound | null {
  if (track?.instrument === "bass") {
    return "bass";
  }
  return track?.instrument === "guitar" ? (track.guitarSound ?? "clean") : null;
}

/** The boards the player chose for each kind of sound; a kind left out has its built-in preset. */
export type SoundBoards = Partial<Record<TrackSound, PlayedBoard>>;

export function boardForSound(boards: SoundBoards, sound: TrackSound): PlayedBoard {
  const preset = findPreset(FACTORY_PRESETS, PRESET_FOR_SOUND[sound]) ?? FACTORY_PRESETS[0];
  return boards[sound] ?? { board: preset.board, presetId: preset.id };
}

/** Those boards from storage: what is broken is left out. */
export function parseSoundBoards(value: unknown): SoundBoards | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const boards: SoundBoards = {};
  for (const sound of Object.keys(PRESET_FOR_SOUND) as TrackSound[]) {
    const stored = (value as Record<string, { board?: unknown; presetId?: unknown } | null>)[sound];
    const board = parseBoard(stored?.board);
    if (board) {
      boards[sound] = { board, presetId: typeof stored?.presetId === "string" ? stored.presetId : null };
    }
  }
  return boards;
}
