import type { Track } from "../../types/song";
import { isFrettedTrack, midiToNoteName, noteToMidi } from "../../utils/guitar";
import { TUNING_PRESETS } from "../guitar-input/tunerTarget";
import type { Validator } from "../settings/settings";

export interface DropSettings {
  on: boolean;
  /** Below zero lower, above higher. */
  semitones: number;
  /** The guitar's own sound as well, as a drop pedal's "octave + dry". */
  blend: boolean;
}

export const DROP_RANGE = 12;
export const DEFAULT_DROP: DropSettings = { on: false, semitones: -2, blend: false };

export function clampSemitones(value: number) {
  return Math.max(-DROP_RANGE, Math.min(DROP_RANGE, Math.round(value)));
}

export const isDropSettings: Validator<DropSettings> = (value) => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const { on, semitones, blend } = value as Record<string, unknown>;
  return typeof semitones === "number" && Number.isFinite(semitones)
    ? { on: on === true, semitones: clampSemitones(semitones), blend: blend === true }
    : undefined;
};

export function describeShift(semitones: number) {
  if (semitones === 0) {
    return "No shift";
  }
  const size = Math.abs(semitones);
  const amount = size === 12 ? "1 octave" : `${size} semitone${size === 1 ? "" : "s"}`;
  return `${amount} ${semitones < 0 ? "down" : "up"}`;
}

/** The tuning heard: each string's note, shifted. */
export function shiftedTuning(notes: string[], semitones: number) {
  return notes.map((note) => midiToNoteName(noteToMidi(note) + semitones));
}

export interface TuningMatch {
  semitones: number;
  /** Strings one shift cannot match (the low string of a drop tuning): the note to tune each to by hand. */
  retune: Array<{ from: string; to: string }>;
}

/**
 * The shift that makes a guitar in `presetId` tuning sound like the track's. Strings are paired
 * from the highest down, so a seven-string part is matched on the six strings there are. Null
 * when the track has no tuning, is another instrument, or is further away than the pedal goes.
 */
export function matchTrackTuning(presetId: string, track: Track | undefined): TuningMatch | null {
  const own = TUNING_PRESETS.find((preset) => preset.id === presetId);
  if (!own || !track?.tuning?.length || !isFrettedTrack(track) || track.instrument !== own.instrument) {
    return null;
  }
  const ownNotes = [...own.notes].reverse();
  const trackNotes = [...track.tuning].reverse();
  const pairs = ownNotes.slice(0, trackNotes.length).map((note, index) => ({
    own: noteToMidi(note),
    track: noteToMidi(trackNotes[index]),
  }));
  const differences = pairs.map((pair) => pair.track - pair.own);
  const count = (difference: number) => differences.filter((candidate) => candidate === difference).length;
  const semitones = differences.reduce((best, difference) => (count(difference) > count(best) ? difference : best));
  if (Math.abs(semitones) > DROP_RANGE) {
    return null;
  }
  return {
    semitones,
    retune: pairs
      .filter((pair) => pair.track - pair.own !== semitones)
      .map((pair) => ({ from: midiToNoteName(pair.own, true), to: midiToNoteName(pair.track - semitones, true) })),
  };
}
