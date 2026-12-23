import type { Track } from "../../types/song";
import { isFrettedTrack, noteToMidi } from "../../utils/guitar";
import { centsBetween, midiToFrequency, midiToName, type StringTarget } from "./pitch";

export interface TuningPreset {
  id: string;
  name: string;
  instrument: "guitar" | "bass";
  /** Low to high, as in the song model. */
  notes: string[];
}

/** Common tunings; low to high. */
export const TUNING_PRESETS: TuningPreset[] = [
  { id: "guitar-standard", name: "Standard E", instrument: "guitar", notes: ["E2", "A2", "D3", "G3", "B3", "E4"] },
  { id: "guitar-half-down", name: "Half step down (Eb)", instrument: "guitar", notes: ["Eb2", "Ab2", "Db3", "Gb3", "Bb3", "Eb4"] },
  { id: "guitar-drop-d", name: "Drop D", instrument: "guitar", notes: ["D2", "A2", "D3", "G3", "B3", "E4"] },
  { id: "guitar-d-standard", name: "D standard", instrument: "guitar", notes: ["D2", "G2", "C3", "F3", "A3", "D4"] },
  { id: "guitar-drop-c-sharp", name: "Drop C#", instrument: "guitar", notes: ["Db2", "Ab2", "Db3", "Gb3", "Bb3", "Eb4"] },
  { id: "guitar-drop-c", name: "Drop C", instrument: "guitar", notes: ["C2", "G2", "C3", "F3", "A3", "D4"] },
  { id: "guitar-c-standard", name: "C standard", instrument: "guitar", notes: ["C2", "F2", "Bb2", "Eb3", "G3", "C4"] },
  { id: "guitar-drop-b", name: "Drop B", instrument: "guitar", notes: ["B1", "F#2", "B2", "E3", "G#3", "C#4"] },
  { id: "guitar-open-g", name: "Open G", instrument: "guitar", notes: ["D2", "G2", "D3", "G3", "B3", "D4"] },
  { id: "guitar-dadgad", name: "DADGAD", instrument: "guitar", notes: ["D2", "A2", "D3", "G3", "A3", "D4"] },
  { id: "guitar-7-standard", name: "7-string standard", instrument: "guitar", notes: ["B1", "E2", "A2", "D3", "G3", "B3", "E4"] },
  { id: "bass-standard", name: "Bass standard", instrument: "bass", notes: ["E1", "A1", "D2", "G2"] },
  { id: "bass-drop-d", name: "Bass drop D", instrument: "bass", notes: ["D1", "A1", "D2", "G2"] },
  { id: "bass-drop-c", name: "Bass drop C", instrument: "bass", notes: ["C1", "G1", "C2", "F2"] },
  { id: "bass-5-standard", name: "5-string bass", instrument: "bass", notes: ["B0", "E1", "A1", "D2", "G2"] },
];

/** The preset id that means "the selected track's tuning". */
export const TRACK_TUNING = "track";

export interface TunerTuning {
  /** Low to high, as in the song model. */
  notes: string[];
  midi: number[];
  /** Where the tuning comes from, shown to the player. */
  source: string;
}

function fromNotes(notes: string[], source: string): TunerTuning {
  return { notes, midi: notes.map(noteToMidi), source };
}

/** The selected track's tuning if it is a guitar or bass with one, else standard tuning. */
export function trackTuning(track: Track | undefined): TunerTuning {
  if (isFrettedTrack(track) && track?.tuning?.length) {
    return fromNotes(track.tuning, track.name);
  }
  const preset = TUNING_PRESETS.find((candidate) =>
    candidate.id === (track?.instrument === "bass" ? "bass-standard" : "guitar-standard"),
  )!;
  return fromNotes(preset.notes, isFrettedTrack(track) ? track!.name : preset.name);
}

/** The tuning to tune to: a preset, or the selected track's (`TRACK_TUNING`). */
export function tunerTuning(track: Track | undefined, presetId: string = TRACK_TUNING): TunerTuning {
  const preset = TUNING_PRESETS.find((candidate) => candidate.id === presetId);
  return preset ? fromNotes(preset.notes, preset.name) : trackTuning(track);
}

/** Strings are named by players from the highest (1) down; the song model counts from the lowest. */
export function playerStringNumber(stringNumber: number, stringCount: number) {
  return stringCount - stringNumber + 1;
}

/** The given string of a tuning (1 = lowest) and how far a frequency is from it. */
export function stringTarget(frequency: number, tuningMidi: number[], stringNumber: number, a4 = 440): StringTarget | null {
  const midi = tuningMidi[stringNumber - 1];
  if (midi === undefined) {
    return null;
  }
  return { stringNumber, midi, name: midiToName(midi), cents: centsBetween(frequency, midiToFrequency(midi, a4)) };
}

/** Within this many cents a string counts as in tune. */
export const IN_TUNE_CENTS = 3;

export type TuneDirection = "up" | "down" | "in-tune";

/**
 * Which way to turn: a flat string (below the target) is tuned up — tighter, higher; a sharp
 * one is tuned down — looser, lower.
 */
export function tuneDirection(cents: number): TuneDirection {
  if (Math.abs(cents) <= IN_TUNE_CENTS) {
    return "in-tune";
  }
  return cents < 0 ? "up" : "down";
}

/** How far off, in words: cents when close, semitones when a string is far from its target. */
export function describeOffset(cents: number) {
  const magnitude = Math.abs(cents);
  if (magnitude < 50) {
    return `${Math.round(magnitude)} cents`;
  }
  const semitones = Math.round(magnitude / 10) / 10;
  return `${semitones.toFixed(1)} semitones`;
}
