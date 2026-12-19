/**
 * Pitch detection for the tuner (YIN: de Cheveigné & Kawahara, 2002), and the note, string and
 * cents a frequency stands for.
 */

/** Lowest pitch looked for: just under B0 (30.9 Hz), the low string of a five-string bass. */
export const MIN_FREQUENCY = 27;
/** Highest: above the 24th fret of a guitar's high E string (1319 Hz) is not needed. */
export const MAX_FREQUENCY = 1400;
/** A dip in the difference function below this is taken as the period. */
const YIN_THRESHOLD = 0.12;

export interface PitchReading {
  frequency: number;
  /** 0…1: how periodic the signal is; low values are noise or a chord. */
  clarity: number;
}

/**
 * The fundamental frequency of `samples`, or null if there is none to find.
 * Needs at least two periods of the lowest pitch plus as many samples again (about 4000 samples
 * at 48 kHz for B0). The first dip below the threshold is taken, not the deepest, so a strong
 * second harmonic does not make the reading jump an octave up.
 */
export function detectPitch(samples: Float32Array, sampleRate: number): PitchReading | null {
  const maxLag = Math.min(Math.floor(sampleRate / MIN_FREQUENCY), Math.floor(samples.length / 2));
  const minLag = Math.max(2, Math.floor(sampleRate / MAX_FREQUENCY));
  const window = samples.length - maxLag;
  if (maxLag <= minLag || window < maxLag) {
    return null;
  }

  // Difference function d(τ) and its cumulative mean normalisation d'(τ).
  const normalized = new Float32Array(maxLag + 1);
  normalized[0] = 1;
  let runningSum = 0;
  for (let lag = 1; lag <= maxLag; lag += 1) {
    let sum = 0;
    for (let index = 0; index < window; index += 1) {
      const delta = samples[index] - samples[index + lag];
      sum += delta * delta;
    }
    runningSum += sum;
    normalized[lag] = runningSum > 0 ? (sum * lag) / runningSum : 1;
  }

  let lag = -1;
  for (let candidate = minLag; candidate <= maxLag; candidate += 1) {
    if (normalized[candidate] < YIN_THRESHOLD) {
      // Walk down to the bottom of this dip.
      while (candidate + 1 <= maxLag && normalized[candidate + 1] < normalized[candidate]) {
        candidate += 1;
      }
      lag = candidate;
      break;
    }
  }
  if (lag < 0) {
    return null;
  }

  // Parabolic interpolation between neighbouring lags for sub-sample accuracy.
  let refined = lag;
  if (lag > 1 && lag < maxLag) {
    const before = normalized[lag - 1];
    const at = normalized[lag];
    const after = normalized[lag + 1];
    const curvature = before + after - 2 * at;
    if (curvature > 0) {
      refined = lag + (before - after) / (2 * curvature);
    }
  }

  const frequency = sampleRate / refined;
  if (frequency < MIN_FREQUENCY || frequency > MAX_FREQUENCY) {
    return null;
  }
  return { frequency, clarity: Math.max(0, Math.min(1, 1 - normalized[lag])) };
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function midiToFrequency(midi: number, a4 = 440) {
  return a4 * 2 ** ((midi - 69) / 12);
}

/** Cents from `reference` to `frequency`; positive is sharp. */
export function centsBetween(frequency: number, reference: number) {
  return 1200 * Math.log2(frequency / reference);
}

export function midiToName(midi: number) {
  const rounded = Math.round(midi);
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}

/** The nearest note to a frequency and how far off it is. */
export function nearestNote(frequency: number, a4 = 440) {
  const midi = Math.round(69 + 12 * Math.log2(frequency / a4));
  return { midi, name: midiToName(midi), cents: centsBetween(frequency, midiToFrequency(midi, a4)) };
}

export interface StringTarget {
  /** 1 is the lowest string, as in the song model. */
  stringNumber: number;
  midi: number;
  name: string;
  cents: number;
}

/**
 * The open string a frequency is closest to, for a tuning given low to high as MIDI notes, and
 * how far off it is. Used while tuning, so the nearest string wins even if it is a few
 * semitones away.
 */
export function nearestString(frequency: number, tuningMidi: number[], a4 = 440): StringTarget | null {
  let best: StringTarget | null = null;
  tuningMidi.forEach((midi, index) => {
    const cents = centsBetween(frequency, midiToFrequency(midi, a4));
    if (!best || Math.abs(cents) < Math.abs(best.cents)) {
      best = { stringNumber: index + 1, midi, name: midiToName(midi), cents };
    }
  });
  return best;
}

/** Median of the last few readings, so a single wrong frame does not move the needle. */
export function median(values: number[]) {
  if (values.length === 0) {
    return Number.NaN;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
