/** Pure helpers for the guitar input: levels, channels, constraints and latency. */

/** Levels at or above this (dBFS) are shown as clipping: turn the gain down on the interface. */
export const CLIP_DB = -1;
/** The quietest level the meter shows; anything below reads as silence. */
export const METER_FLOOR_DB = -60;

/** Peak sample magnitude (0…1) as dBFS, floored so silence is a finite number. */
export function peakToDb(peak: number) {
  if (!(peak > 0)) {
    return METER_FLOOR_DB;
  }
  return Math.max(METER_FLOOR_DB, 20 * Math.log10(peak));
}

/** Meter fill 0…1 for a level in dBFS. */
export function meterFill(db: number) {
  return Math.min(1, Math.max(0, (db - METER_FLOOR_DB) / -METER_FLOOR_DB));
}

/**
 * Guitar volume in dB. A guitar straight from an interface is much quieter than a mixed song,
 * so the default boosts it; the limiter after it keeps the boost from clipping.
 */
export const GUITAR_GAIN_DB = { min: -24, max: 24, default: 12 } as const;
/** The song against the guitar while it is connected: quieter by default, so you hear yourself. */
export const SONG_LEVEL_DB = { min: -30, max: 0, default: -6 } as const;

export function dbToGain(db: number) {
  return 10 ** (db / 20);
}

export function formatDb(db: number) {
  const rounded = Math.round(db);
  return `${rounded > 0 ? "+" : ""}${rounded} dB`;
}

export function isClipping(db: number) {
  return db >= CLIP_DB;
}

export function peakOf(samples: Float32Array) {
  let peak = 0;
  for (const sample of samples) {
    const magnitude = Math.abs(sample);
    if (magnitude > peak) {
      peak = magnitude;
    }
  }
  return peak;
}

/**
 * What to ask the browser for: the raw instrument signal. Voice processing (echo cancellation,
 * noise suppression, automatic gain) would gate and pump a guitar. Two channels, so both inputs
 * of an interface such as a Scarlett 2i2 arrive and one can be chosen.
 */
export function inputConstraints(deviceId: string | null): MediaStreamConstraints {
  return {
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
      latency: { ideal: 0 },
    } as MediaTrackConstraints,
    video: false,
  };
}

/** Interfaces made for instruments: preferred over a built-in microphone when connecting. */
const INTERFACE_LABEL = /scarlett|focusrite|audio interface|usb audio/i;

/** The device to use: the one asked for if it exists, else an audio interface, else the first. */
export function pickInputDevice(devices: Array<{ deviceId: string; label: string }>, wanted: string | null) {
  if (wanted && devices.some((device) => device.deviceId === wanted)) {
    return wanted;
  }
  return (devices.find((device) => INTERFACE_LABEL.test(device.label)) ?? devices[0])?.deviceId ?? null;
}

export interface LatencyReport {
  sampleRate: number;
  inputSampleRate: number | null;
  /** What the browser reports for the input, in seconds (Chrome); null if unknown. */
  inputLatency: number | null;
  /** The context's processing and output latency, in seconds. */
  outputLatency: number;
}

/** The output's latency is reported in steps of 8 ms, and wobbles: up to this it has not changed. */
const LATENCY_WOBBLE_SECONDS = 0.02;
/** Changed by this much, it is another output's: a Bluetooth speaker's after wired headphones'. */
const OTHER_OUTPUT_SECONDS = 0.05;

export function hasLatencyChanged(knownSeconds: number, seconds: number) {
  return Math.abs(seconds - knownSeconds) > LATENCY_WOBBLE_SECONDS;
}

/** Whether what was measured through an output of this latency still holds. */
export function isSameOutput(measuredSeconds: number, seconds: number) {
  return Math.abs(seconds - measuredSeconds) < OTHER_OUTPUT_SECONDS;
}

/** Round trip from the string to the ear as reported by the browser, in milliseconds. */
export function reportedRoundTripMs(report: LatencyReport) {
  return Math.round(((report.inputLatency ?? 0) + report.outputLatency) * 1000);
}
