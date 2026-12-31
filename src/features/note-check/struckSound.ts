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
/**
 * A string of a chord sounds when a partial only it has is this strong next to the chord's loudest,
 * divided by the number of strings, but never as faint as a harmonic that does not count.
 */
const CHORD_STRING_SHARE = 0.12;
/** New partials no string of the chord has stay under this share, or it is another chord; */
const CHORD_FOREIGN_SHARE = 0.25;
/** and under this one if a string is not heard: a string left out is forgiven, a wrong one is not. */
const CHORD_FOREIGN_SHARE_MISSING = 0.12;
/**
 * Where low strings' partials crowd, a fret off fits nearly as well as the note itself. So the
 * partials are asked where they fit the notes best: as they are, or moved up or down. A partial
 * is worth less the further it is from where it should be: this far, about half.
 */
const FIT_HZ = 4;
const FIT_SHARE = 0.012;
/** The notes are tried moved this far each way, in semitones, in steps of this, */
const FURTHEST = 2.5;
const FIT_STEP = 0.1;
/** and are the right ones up to so flat or sharp: a hard pick starts a string sharp; */
const FLATTEST = -0.4;
const SHARPEST = 0.5;
/** this much further, it is not clear which fret it is. */
const BETWEEN_FRETS = 0.15;
/** Another fret has to fit this much better. */
const FIT_SLACK = 0.02;
/** So does a chord with one string a fret off; less where a string is not heard. */
const STRING_SLACK = 0.12;
const STRING_SLACK_MISSING = 0.04;
/** Notes that fit this well, and so many times better than other frets, are heard for sure. */
const CLEAR_FIT = 0.4;
const CLEAR_FIT_TIMES = 1.4;
/** Notes that fit worse than this are not what was struck. */
const UNLIKE_FIT = 0.3;
/** What rang before counts this much next to what is new. */
const RINGING_WEIGHT = 0.3;
/** One string in three may go unheard, soft or hidden behind the others, */
const UNHEARD_STRINGS = 1 / 3;
/** but none of a chord smaller than this. */
const FORGIVING_CHORD = 4;
/** The pitch heard is a note's when it is this close to it, in semitones. */
const SAME_PITCH = 0.6;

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

/** Whether the partials are all those of a note an octave or a twelfth above the note. */
function isOfNoteAbove(partials: readonly StruckPartial[], note: number) {
  const below = partials.filter(({ frequency }) => frequency < FOREIGN_BELOW_HZ);
  const loudest = Math.max(0, ...below.map(({ level }) => level));
  const harmonics = below.filter(({ level }) => level > loudest * ODD_SHARE).map(({ frequency }) => Math.round(frequency / note));
  return [2, 3].some((times) => harmonics.every((harmonic) => harmonic % times === 0));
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
  const isAnotherNote = Math.abs(semitones - 12 * Math.round(semitones / 12)) > SAME_PITCH;
  return Math.abs(semitones - 12) < SAME_PITCH || (isAnotherNote && note < 3 * blurHz);
}

function isPitchOf({ frequency }: StruckSound, note: number) {
  return frequency !== null && Math.abs(12 * Math.log2(frequency / note)) < SAME_PITCH;
}

/** How well the partials fit the notes: 1 when each is right where a partial of theirs is. */
function fitOf({ partials, top }: StruckSound, midis: readonly number[]) {
  const notes = midis.map((midi) => midiToFrequency(midi));
  let [fits, all] = [0, 0];
  for (const { frequency, level, rise } of partials) {
    if (frequency > FOREIGN_BELOW_HZ || level < top * FAINT_HARMONIC) {
      continue;
    }
    const off = Math.min(...notes.map((note) => Math.abs(frequency - Math.max(1, Math.round(frequency / note)) * note)));
    const reach = Math.max(FIT_HZ, frequency * FIT_SHARE);
    const weight = Math.sqrt(level / top) * (rise > RISEN ? 1 : RINGING_WEIGHT);
    fits += weight * Math.exp(-((off / reach) ** 2) * 0.7);
    all += weight;
  }
  return all > 0 ? fits / all : 0;
}

/** Whether the chord fits better with one of its strings a fret off: that string was. */
function hasWrongString(sound: StruckSound, midis: readonly number[], slack: number) {
  const fit = fitOf(sound, midis) + slack;
  return midis.some((_, wrong) =>
    [-1, 1].some((fret) => fitOf(sound, midis.map((midi, index) => (index === wrong ? midi + fret : midi))) > fit),
  );
}

/**
 * Where the notes fit what was struck best: how far they are moved for it, in semitones, and how
 * well they fit there; null when that is another fret. `isClear`: no other fret fits nearly as well.
 */
function findFret(sound: StruckSound, midis: readonly number[]) {
  let shift = 0;
  let fit = fitOf(sound, midis);
  let elsewhere = 0;
  const steps = Math.round(FURTHEST / FIT_STEP);
  for (let step = -steps; step <= steps; step += 1) {
    const moved = Math.round(step * FIT_STEP * 10) / 10;
    const fits = fitOf(sound, midis.map((midi) => midi + moved));
    if (moved < FLATTEST - BETWEEN_FRETS || moved > SHARPEST + BETWEEN_FRETS) {
      elsewhere = Math.max(elsewhere, fits);
    } else if (moved >= FLATTEST && moved <= SHARPEST && fits > fit) {
      shift = moved;
      fit = fits;
    }
  }
  return elsewhere > fit + FIT_SLACK ? null : { shift, fit, isClear: fit > CLEAR_FIT && fit > elsewhere * CLEAR_FIT_TIMES };
}

function isNote(sound: StruckSound, midi: number, again: boolean) {
  const { partials, blurHz } = sound;
  const fret = findFret(sound, [midi]);
  if (!fret || pitchRulesOut(sound, midiToFrequency(midi))) {
    return false;
  }
  const note = midiToFrequency(midi + fret.shift);
  const isPitch = isPitchOf(sound, note);
  const risen = partials.filter(({ rise }) => rise > RISEN);
  const foreign = foreignLevel(risen, [note], blurHz);
  const mayBeOctaveBelow = note > LOWEST_OCTAVE_HZ && !isPitch;
  const between = mayBeOctaveBelow ? Math.max(...[0.5, 1.5, 2.5, 3.5].map((step) => levelAt(risen, step * note))) : 0;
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
  const kept = partials.filter(({ rise }) => rise > KEPT);
  if (isIn(risen, FOREIGN_SHARE) || (again && isIn(kept, FOREIGN_SHARE_AGAIN))) {
    return true;
  }
  // Over a string that shares its partials, a soft or muted note brings little that is new: then
  // it is told by its pitch, or by fitting well, if what is new is not of a note above it.
  return (
    !isOfNoteAbove(risen, note) && ((isPitch && isIn(kept, FOREIGN_SHARE)) || (fret.isClear && isIn(kept, FOREIGN_SHARE_AGAIN)))
  );
}

function isChord(sound: StruckSound, midis: readonly number[], before: readonly number[] | null) {
  const { partials, top, blurHz } = sound;
  const fret = findFret(sound, midis);
  if (!fret) {
    return false;
  }
  const { shift, isClear } = fret;
  const tuned = midis.map((midi) => midi + shift);
  const notes = tuned.map((midi) => midiToFrequency(midi));
  const audible = top * Math.max(FAINT_HARMONIC, CHORD_STRING_SHARE / notes.length);
  const missing = notes.filter((note) => {
    const others = notes.filter((other) => other !== note);
    const own = [1, 2, 3, 4, 5, 6, 7, 8]
      .map((harmonic) => harmonic * note)
      .filter((frequency) => frequency < HIGHEST_HZ && !others.some((other) => isPartialOf(other, frequency, blurHz)))
      .slice(0, 4);
    // A string with no partial of its own (an octave above another) cannot be told: let it pass.
    return own.length > 0 && !own.some((frequency) => levelAt(partials, frequency) > audible);
  }).length;
  // What rings on is another chord's too, unless the tab had it there: strummed again, a wrong
  // chord brings nothing new.
  const ringing = before?.map((midi) => midiToFrequency(midi + shift));
  const isNews = ({ frequency, rise }: StruckPartial) =>
    rise > RISEN || (ringing !== undefined && rise > KEPT && !ringing.some((note) => isPartialOf(note, frequency, blurHz)));
  const foreign = foreignLevel(partials.filter(isNews), notes, blurHz);
  if (missing === 0) {
    return foreign < top * CHORD_FOREIGN_SHARE && !hasWrongString(sound, tuned, STRING_SLACK);
  }
  return (
    notes.length >= FORGIVING_CHORD &&
    missing <= notes.length * UNHEARD_STRINGS &&
    foreign < top * (isClear ? CHORD_FOREIGN_SHARE : CHORD_FOREIGN_SHARE_MISSING) &&
    !hasWrongString(sound, tuned, STRING_SLACK_MISSING)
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

/**
 * Whether the strike was clearly of other notes than these. What is neither this nor `soundsLike`
 * them is unclear: too short, too soft, or lost among strings that ring.
 */
export function isClearlyNot(sound: StruckSound, midis: readonly number[]) {
  const notes = [...new Set(midis)];
  const { frequency } = sound;
  if (notes.length === 1 && frequency !== null) {
    const semitones = 12 * Math.log2(frequency / midiToFrequency(notes[0]));
    // An octave off, the pitch heard may be the one that is wrong.
    const octaves = Math.round(semitones / 12);
    if (Math.abs(semitones - 12 * octaves) > SAME_PITCH) {
      return true;
    }
    if (octaves === 0) {
      return false;
    }
  }
  const fret = findFret(sound, notes);
  return fret === null || fret.fit < UNLIKE_FIT;
}
