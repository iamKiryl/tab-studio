import type { Track } from "../../types/song";
import { isFrettedTrack, noteToMidi } from "../../utils/guitar";

const STANDARD_GUITAR = ["E2", "A2", "D3", "G3", "B3", "E4"];
const STANDARD_BASS = ["E1", "A1", "D2", "G2"];

export interface TunerTuning {
  /** Low to high, as in the song model. */
  notes: string[];
  midi: number[];
  /** Where the tuning comes from, shown to the player. */
  source: string;
}

/** The tuning to tune to: the selected track's if it is a guitar or bass, else standard guitar. */
export function tunerTuning(track: Track | undefined): TunerTuning {
  const notes =
    isFrettedTrack(track) && track?.tuning?.length
      ? track.tuning
      : track?.instrument === "bass"
        ? STANDARD_BASS
        : STANDARD_GUITAR;
  const source = isFrettedTrack(track) ? track!.name : "Standard guitar";
  return { notes, midi: notes.map(noteToMidi), source };
}

/** Strings are named by players from the highest (1) down; the song model counts from the lowest. */
export function playerStringNumber(stringNumber: number, stringCount: number) {
  return stringCount - stringNumber + 1;
}
