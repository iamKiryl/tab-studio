import type { GuitarNote, Track } from "../types/song";

const NOTE_TO_SEMITONE: Record<string, number> = {
  C: 0,
  "C#": 1,
  Db: 1,
  D: 2,
  "D#": 3,
  Eb: 3,
  E: 4,
  F: 5,
  "F#": 6,
  Gb: 6,
  G: 7,
  "G#": 8,
  Ab: 8,
  A: 9,
  "A#": 10,
  Bb: 10,
  B: 11,
};

const NOTE_NAMES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function isFrettedTrack(track?: Track) {
  return track?.instrument === "guitar" || track?.instrument === "bass";
}

export function getStringCount(track: Track) {
  return track.tuning?.length ?? (track.instrument === "bass" ? 4 : 6);
}

export function getDisplayStrings(track: Track) {
  const tuning = track.tuning ?? [];
  return tuning
    .map((name, index) => ({
      name,
      stringNumber: index + 1,
    }))
    .reverse();
}

export function noteToMidi(noteWithOctave: string) {
  const match = /^([A-G](?:#|b)?)(-?\d+)$/.exec(noteWithOctave);
  if (!match) {
    return 60;
  }

  const [, note, octaveText] = match;
  return (Number(octaveText) + 1) * 12 + NOTE_TO_SEMITONE[note];
}

export function midiToNoteName(midi: number, includeOctave = false) {
  const rounded = Math.round(midi);
  const name = NOTE_NAMES_SHARP[((rounded % 12) + 12) % 12];
  if (!includeOctave) {
    return name;
  }

  return `${name}${Math.floor(rounded / 12) - 1}`;
}

export function frettedNoteMidi(track: Track, note: GuitarNote) {
  const tuningNote = track.tuning?.[note.stringNumber - 1] ?? "E2";
  return noteToMidi(tuningNote) + note.fret;
}

export function frettedNoteName(track: Track, note: GuitarNote, includeOctave = false) {
  return midiToNoteName(frettedNoteMidi(track, note), includeOctave);
}

export function frettedNoteToFrequency(track: Track, note: GuitarNote) {
  const midi = frettedNoteMidi(track, note);
  return 440 * 2 ** ((midi - 69) / 12);
}

export function formatTechnique(technique?: string) {
  if (!technique) {
    return "";
  }

  return technique
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
