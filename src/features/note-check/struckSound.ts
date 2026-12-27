import { detectPitch, midiToFrequency } from "../guitar-input/pitch";
import { findPeaks, levelAround, spectrumOf } from "./spectrum";

/** A partial heard after a strike, and how many times louder it is than just before. */
export interface StruckPartial {
  frequency: number;
  level: number;
  rise: number;
}

/**
 * What a strike sounded like: enough to say whether given notes were struck. Asked that way,
 * strings still ringing do not matter, and a chord is no harder than a note; naming what was
 * played, with nothing to compare it with, is.
 */
export interface StruckSound {
  partials: StruckPartial[];
  /** The loudest partial. */
  top: number;
  /** Partials closer than this run into one. */
  blurHz: number;
  /** The pitch on its own, when it is clear; on a real string it is at times an octave low. */
  frequency: number | null;
}

/** Strings sound between these; above, partials are weak and off their places. */
const LOWEST_HZ = 27;
const HIGHEST_HZ = 3500;
/** Partials this far under the loudest are left out (−48 dB). */
const FAINT = 0.004;

// The shares below were set on one sampled guitar and checked on two others and a bass.

/** A partial this many times louder than before the strike was struck. */
const RISEN = 1.5;
/** One that is at least this share of what it was may be a string struck again. */
const KEPT = 0.5;
/** A note is told by this many of its first partials; those fainter than this share do not count. */
const MIN_HARMONICS = 2;
const FAINT_HARMONIC = 0.03;
/** Its odd partials are at least this strong next to its loudest, or it is an octave higher. */
const ODD_SHARE = 0.1;
/** Partials halfway between its own stay under this share, or it is an octave lower; */
const BETWEEN_SHARE = 0.15;
/** but no string sounds an octave below a note this low, or lower: that is the body's thump. */
const LOWEST_OCTAVE_HZ = 61;
/** Any other new partial stays under this share, or another note was struck; */
const FOREIGN_SHARE = 0.42;
/** and under this one where the note sounded before and no partial of it has risen. */
const FOREIGN_SHARE_AGAIN = 0.2;
const FOREIGN_BELOW_HZ = 1500;
/** A string of a chord sounds when a partial only it has is this strong next to the chord's loudest. */
const CHORD_STRING_SHARE = 0.03;
/** New partials no string of the chord has stay under this share, or it is another chord; */
const CHORD_FOREIGN_SHARE = 0.25;
/** and under this one if a string is not heard: a string left out is forgiven, a wrong one is not. */
const CHORD_FOREIGN_SHARE_MISSING = 0.12;
/** One string in three may go unheard, soft or hidden behind the others, */
const UNHEARD_STRINGS = 1 / 3;
/** but none of a chord smaller than this. */
const FORGIVING_CHORD = 4;

/** Compares the sound just after a strike with the sound just before it. */
export function hearStrike(before: Float32Array, after: Float32Array, sampleRate: number): StruckSound {
  const was = spectrumOf(before, sampleRate);
  const is = spectrumOf(after, sampleRate);
  const peaks = findPeaks(is, LOWEST_HZ, HIGHEST_HZ, 0);
  const top = peaks.reduce((loudest, peak) => Math.max(loudest, peak.level), 0);
  return {
    partials: peaks
      .filter((peak) => peak.level > top * FAINT)
      .map((peak) => ({ ...peak, rise: peak.level / Math.max(1e-9, levelAround(was, peak.frequency, was.blurHz * 0.6)) })),
    top,
    blurHz: is.blurHz,
    frequency: detectPitch(after, sampleRate)?.frequency ?? null,
  };
}

/** The loudest of the partials at a frequency, a slightly sharp or flat string included. */
function levelAt(partials: readonly StruckPartial[], frequency: number) {
  const reach = Math.max(5, frequency * 0.021);
  return partials.reduce(
    (loudest, partial) => (Math.abs(partial.frequency - frequency) < reach ? Math.max(loudest, partial.level) : loudest),
    0,
  );
}

/** Whether a frequency is that of a partial of the note, as closely as the window can tell. */
function isPartialOf(note: number, frequency: number, blurHz: number) {
  const harmonic = Math.max(1, Math.round(frequency / note)) * note;
  return Math.abs(frequency - harmonic) < Math.max(blurHz, harmonic * 0.026);
}

/** The loudest partial that belongs to none of the notes. */
function foreignLevel(partials: readonly StruckPartial[], notes: readonly number[], blurHz: number) {
  return partials.reduce(
    (loudest, { frequency, level }) =>
      frequency > FOREIGN_BELOW_HZ || level <= loudest || notes.some((note) => isPartialOf(note, frequency, blurHz)) ? loudest : level,
    0,
  );
}

/**
 * Whether the pitch heard rules the note out: an octave above it; or, for a low note, whose
 * partials are too close together to tell its neighbours by, any other note.
 */
function pitchRulesOut({ frequency, blurHz }: StruckSound, note: number) {
  if (frequency === null) {
    return false;
  }
  const semitones = 12 * Math.log2(frequency / note);
  const isAnotherNote = Math.abs(semitones - 12 * Math.round(semitones / 12)) > 0.6;
  return Math.abs(semitones - 12) < 0.6 || (isAnotherNote && note < 3 * blurHz);
}

/** Whether what was struck may be an octave below the note: not if the pitch heard is the note's. */
function mayBeOctaveBelow({ frequency }: StruckSound, note: number) {
  const isPitch = frequency !== null && Math.abs(12 * Math.log2(frequency / note)) < 0.6;
  return note > LOWEST_OCTAVE_HZ && !isPitch;
}

function isNote(sound: StruckSound, midi: number, again: boolean) {
  const { partials, blurHz } = sound;
  const note = midiToFrequency(midi);
  if (pitchRulesOut(sound, note)) {
    return false;
  }
  const risen = partials.filter(({ rise }) => rise > RISEN);
  const foreign = foreignLevel(risen, [note], blurHz);
  const between = mayBeOctaveBelow(sound, note) ? Math.max(...[0.5, 1.5, 2.5, 3.5].map((step) => levelAt(risen, step * note))) : 0;
  const isIn = (heard: readonly StruckPartial[], foreignShare: number) => {
    const harmonics = [1, 2, 3, 4, 5, 6].map((harmonic) => levelAt(heard, harmonic * note));
    const loudest = Math.max(...harmonics);
    const isHeard = (level: number | undefined) => level !== undefined && level > loudest * FAINT_HARMONIC;
    return (
      loudest > 0 &&
      harmonics.filter(isHeard).length >= MIN_HARMONICS &&
      // With no first partial, two in a row: every third alone is a note a twelfth above.
      (isHeard(harmonics[0]) || harmonics.some((level, index) => isHeard(level) && isHeard(harmonics[index + 1]))) &&
      Math.max(harmonics[0], harmonics[2], harmonics[4]) > loudest * ODD_SHARE &&
      between < loudest * BETWEEN_SHARE &&
      foreign < loudest * foreignShare
    );
  };
  return isIn(risen, FOREIGN_SHARE) || (again && isIn(partials.filter(({ rise }) => rise > KEPT), FOREIGN_SHARE_AGAIN));
}

function isChord({ partials, top, blurHz }: StruckSound, midis: readonly number[], before: readonly number[] | null) {
  const notes = midis.map((midi) => midiToFrequency(midi));
  const missing = notes.filter((note) => {
    const others = notes.filter((other) => other !== note);
    const own = [1, 2, 3, 4, 5, 6, 7, 8]
      .map((harmonic) => harmonic * note)
      .filter((frequency) => frequency < HIGHEST_HZ && !others.some((other) => isPartialOf(other, frequency, blurHz)))
      .slice(0, 4);
    // A string with no partial of its own (an octave above another) cannot be told: let it pass.
    return own.length > 0 && !own.some((frequency) => levelAt(partials, frequency) > top * CHORD_STRING_SHARE);
  }).length;
  // What rings on is another chord's too, unless the tab had it there: strummed again, a wrong
  // chord brings nothing new.
  const ringing = before?.map((midi) => midiToFrequency(midi));
  const isNews = ({ frequency, rise }: StruckPartial) =>
    rise > RISEN || (ringing !== undefined && rise > KEPT && !ringing.some((note) => isPartialOf(note, frequency, blurHz)));
  const foreign = foreignLevel(partials.filter(isNews), notes, blurHz);
  if (missing === 0) {
    return foreign < top * CHORD_FOREIGN_SHARE;
  }
  return (
    notes.length >= FORGIVING_CHORD && missing <= notes.length * UNHEARD_STRINGS && foreign < top * CHORD_FOREIGN_SHARE_MISSING
  );
}

/**
 * Whether the strike was of these notes (MIDI numbers), one or a chord. `before`: the notes the
 * tab has right before it, which may ring on or be struck again; null when that is not known.
 */
export function soundsLike(sound: StruckSound, midis: readonly number[], before: readonly number[] | null = null) {
  const notes = [...new Set(midis)];
  if (notes.length > 1) {
    return isChord(sound, notes, before);
  }
  return isNote(sound, notes[0], before?.length === 1 && before[0] === notes[0]);
}
