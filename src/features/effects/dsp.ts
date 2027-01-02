/**
 * The arithmetic behind the effects, kept free of Web Audio so it can be unit-tested: shaping
 * curves, tempo-synced times, generated reverb, and the noise gate's per-sample step.
 */

export function dbToGain(db: number) {
  return 10 ** (db / 20);
}

export function gainToDb(gain: number) {
  return 20 * Math.log10(Math.max(gain, 1e-12));
}

export type DriveCurve = "overdrive" | "distortion" | "fuzz";
export const DRIVE_CURVES: DriveCurve[] = ["overdrive", "distortion", "fuzz"];

/**
 * A wave-shaping curve over input −1…1. Overdrive rounds off softly (tanh); distortion clips
 * harder and a little unevenly, which adds even harmonics like a pushed valve; fuzz is almost a
 * square. Every curve keeps 0 at 0 (no offset) and stays within −1…1.
 */
export function driveCurve(curve: DriveCurve, samples = 4096): Float32Array<ArrayBuffer> {
  const shape = new Float32Array(samples);
  const shaper =
    curve === "overdrive"
      ? (x: number) => Math.tanh(1.5 * x) / Math.tanh(1.5)
      : curve === "distortion"
        ? (x: number) =>
            // The negative half flattens out lower than the positive one, like a pushed valve
            // stage: uneven clipping, so even harmonics (the offset it makes is filtered out).
            x >= 0 ? Math.atan(3.2 * x) / Math.atan(3.2) : (0.7 * Math.atan(4 * x)) / Math.atan(4)
        : (x: number) => Math.sign(x) * (1 - Math.exp(-8 * Math.abs(x))) / (1 - Math.exp(-8));
  for (let index = 0; index < samples; index += 1) {
    const x = (index / (samples - 1)) * 2 - 1;
    shape[index] = Math.max(-1, Math.min(1, shaper(x)));
  }
  // The middle sample sits at x = 0 only for an odd count; pin it so silence stays silent.
  if (samples % 2 === 1) {
    shape[(samples - 1) / 2] = 0;
  }
  return shape;
}

/** Note lengths a delay can follow, in quarter notes. 0 means the time is set in ms. */
export const DELAY_DIVISIONS = [
  { id: 0, label: "Free", quarters: 0 },
  { id: 1, label: "1/4", quarters: 1 },
  { id: 2, label: "1/8 dotted", quarters: 0.75 },
  { id: 3, label: "1/8", quarters: 0.5 },
  { id: 4, label: "1/4 triplet", quarters: 2 / 3 },
  { id: 5, label: "1/16", quarters: 0.25 },
] as const;

/** Longest echo a delay can make. */
export const MAX_DELAY_SECONDS = 2;

/** The echo time: free in ms, or a note length at the song's tempo (quarter-note BPM). */
export function delaySeconds(timeMs: number, division: number, bpm: number) {
  const note = DELAY_DIVISIONS.find((candidate) => candidate.id === Math.round(division));
  const seconds = note && note.quarters > 0 && bpm > 0 ? (60 / bpm) * note.quarters : timeMs / 1000;
  return Math.max(0.001, Math.min(MAX_DELAY_SECONDS, seconds));
}

/**
 * A room's response made from noise: a short pre-delay, then stereo noise that dies away
 * exponentially (−60 dB at `seconds`) and loses its highs as it goes, as air and walls absorb
 * them. Seeded, so the same settings give the same room.
 */
export function reverbImpulse(sampleRate: number, seconds: number, damping = 0.5, seed = 1) {
  const length = Math.max(1, Math.round(sampleRate * seconds));
  const preDelay = Math.round(sampleRate * 0.01);
  const channels = [new Float32Array(length), new Float32Array(length)];
  let random = seed >>> 0 || 1;
  const next = () => {
    random = (random * 1664525 + 1013904223) >>> 0;
    return random / 4294967296 - 0.5;
  };
  // −60 dB (×0.001) at the end.
  const decayPerSample = Math.log(0.001) / length;
  channels.forEach((channel) => {
    let smoothed = 0;
    for (let index = preDelay; index < length; index += 1) {
      const progress = index / length;
      // More smoothing (fewer highs) further into the tail.
      const smoothing = Math.min(0.95, damping * progress * 1.6);
      smoothed = smoothed * smoothing + next() * (1 - smoothing);
      channel[index] = smoothed * Math.exp(decayPerSample * index);
    }
  });
  // Equal energy whatever the length, so a bigger room is not much louder.
  let energy = 0;
  channels.forEach((channel) => channel.forEach((sample) => (energy += sample * sample)));
  const scale = energy > 0 ? 1 / Math.sqrt(energy / 2) : 0;
  channels.forEach((channel) => channel.forEach((sample, index) => (channel[index] = sample * scale * 0.5)));
  return channels;
}

export interface GateState {
  envelope: number;
  gain: number;
  open: boolean;
  holdLeft: number;
}

export interface GateSettings {
  /** The level (linear) above which the gate opens. */
  openLevel: number;
  /** It closes below this, a little lower than openLevel so it does not chatter. */
  closeLevel: number;
  /** Per-sample smoothing of the gain while opening and closing (0…1, higher is faster). */
  attack: number;
  release: number;
  /** How fast the level follower falls (per sample, 0…1). */
  envelopeFall: number;
  /** Samples the gate stays open after the level drops. */
  holdSamples: number;
}

/** Self-contained like stepGate: the worklet uses its source too. */
export function gateSettings(thresholdDb: number, releaseMs: number, sampleRate: number): GateSettings {
  const perSample = (ms: number) => 1 - Math.exp(-1 / ((ms / 1000) * sampleRate));
  return {
    openLevel: 10 ** (thresholdDb / 20),
    closeLevel: 10 ** ((thresholdDb - 6) / 20),
    attack: perSample(1),
    release: perSample(Math.max(1, releaseMs)),
    envelopeFall: perSample(10),
    holdSamples: Math.round(0.05 * sampleRate),
  };
}

/**
 * One sample of the gate: follows the level, opens above the threshold, holds, closes below it
 * with hysteresis, and returns the gain to apply. Written without outside references: its
 * source is also used, as text, in the gate's audio worklet.
 */
export function stepGate(state: GateState, sample: number, settings: GateSettings) {
  const level = Math.abs(sample);
  state.envelope = level > state.envelope ? level : state.envelope - (state.envelope - level) * settings.envelopeFall;
  if (state.envelope >= settings.openLevel) {
    state.open = true;
    state.holdLeft = settings.holdSamples;
  } else if (state.envelope < settings.closeLevel) {
    if (state.holdLeft > 0) {
      state.holdLeft -= 1;
    } else {
      state.open = false;
    }
  }
  const target = state.open ? 1 : 0;
  state.gain += (target - state.gain) * (state.open ? settings.attack : settings.release);
  return state.gain;
}

/**
 * How loud a speaker's impulse response makes a guitar, in dB: its mean power gain from 100 Hz
 * to 5 kHz, at frequencies as far apart as notes are.
 */
export function inBandGainDb(impulse: Float32Array, sampleRate: number) {
  const points = 64;
  let power = 0;
  for (let point = 0; point < points; point += 1) {
    const step = (2 * Math.PI * 100 * 50 ** (point / (points - 1))) / sampleRate;
    let real = 0;
    let imaginary = 0;
    for (let index = 0; index < impulse.length; index += 1) {
      real += impulse[index] * Math.cos(step * index);
      imaginary += impulse[index] * Math.sin(step * index);
    }
    power += (real * real + imaginary * imaginary) / points;
  }
  return 10 * Math.log10(Math.max(power, 1e-12));
}

/** The level of a sound from a given sample on, in dB (RMS). */
export function levelDb(samples: Float32Array, from = 0) {
  let sum = 0;
  for (let index = from; index < samples.length; index += 1) {
    sum += samples[index] * samples[index];
  }
  return 10 * Math.log10(Math.max(sum / Math.max(1, samples.length - from), 1e-24));
}

/**
 * The synthesizer pans with square roots (half the power each in the centre); −1 is left, 1 is
 * right. Mixed to one channel, a panned track is up to 3 dB quieter: this gain undoes it.
 */
export function unpannedGain(pan: number) {
  return Math.SQRT2 / (Math.sqrt((1 - pan) / 2) + Math.sqrt((1 + pan) / 2));
}

/** How loud the synthesizer plays the left and the right of a track at `pan`, against the centre. */
export function sideGains(pan: number) {
  return [Math.sqrt(1 - pan), Math.sqrt(1 + pan)];
}

/** Where a browser's panner, which pans with sines, has to stand for the synthesizer's `pan`. */
export function placeOnPanner(pan: number) {
  return (Math.acos(Math.sqrt((1 - pan) / 2)) * 4) / Math.PI - 1;
}
