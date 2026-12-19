/**
 * Mixer levels in decibels and pan positions, as the sliders show them.
 *
 * A track's volume is a gain on top of the file's own mix: 0 dB plays the track as written.
 * The track slider's lowest position is silence.
 */

export const TRACK_DB = { min: -40, max: 6, step: 0.5, default: 0 } as const;
/** The loudest a track can be made: +6 dB. */
export const MAX_TRACK_GAIN = 10 ** (TRACK_DB.max / 20);
export const MASTER_DB = { min: -30, max: 6, step: 0.5, default: 0 } as const;
/** The song's room, in percent. Light by default: the bank's instruments are very dry. */
export const MASTER_ROOM = { min: 0, max: 100, default: 20 } as const;

export function dbToGain(db: number) {
  return 10 ** (db / 20);
}

/** A track slider position (dB) as a gain; the bottom of the slider is silence. */
export function trackGainFromDb(db: number) {
  if (!Number.isFinite(db) || db <= TRACK_DB.min) {
    return 0;
  }
  return dbToGain(Math.min(TRACK_DB.max, db));
}

/** A track's gain as a slider position: in dB, on the slider's steps and inside its range. */
export function trackDbFromGain(gain: number) {
  if (!(gain > 0)) {
    return TRACK_DB.min;
  }
  const db = 20 * Math.log10(gain);
  const stepped = Math.round(db / TRACK_DB.step) * TRACK_DB.step;
  return Math.min(TRACK_DB.max, Math.max(TRACK_DB.min, stepped));
}

/** "+3.0 dB", "−6.5 dB", "0.0 dB"; at or below `floor`, "−∞" (silence). */
export function formatLevelDb(db: number, floor: number = -Infinity) {
  if (db <= floor) {
    return "−∞";
  }
  const rounded = Math.round(db * 10) / 10;
  if (rounded === 0) {
    return "0.0 dB";
  }
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(1)} dB`;
}

/** Pan from −1 (left) to 1 (right), as the slider's −100…100. */
export function panToSlider(pan: number) {
  return Math.round(Math.max(-1, Math.min(1, pan)) * 100);
}

export function panFromSlider(value: number) {
  return Math.max(-1, Math.min(1, value / 100));
}

/** "C", "L40", "R100". */
export function formatPan(pan: number) {
  const amount = panToSlider(pan);
  if (amount === 0) {
    return "C";
  }
  return `${amount < 0 ? "L" : "R"}${Math.abs(amount)}`;
}

/** A pan as a MIDI pan controller value: 0 hard left, 64 centre, 127 hard right. */
export function panToMidi(pan: number) {
  const clamped = Math.max(-1, Math.min(1, pan));
  return clamped <= 0 ? Math.round(64 + clamped * 64) : Math.round(64 + clamped * 63);
}

/** A MIDI pan controller value as a pan. */
export function panFromMidi(value: number) {
  const clamped = Math.max(0, Math.min(127, value));
  return clamped <= 64 ? (clamped - 64) / 64 : (clamped - 64) / 63;
}
