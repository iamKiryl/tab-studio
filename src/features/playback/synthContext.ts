/**
 * The lowest output rate alphaSynth can work at. It sets its filters as high as 19.9 kHz whatever
 * the rate; below twice that they are unstable, and the song turns into samples that are not
 * numbers.
 */
export const LOWEST_SYNTH_RATE = 44_100;
/**
 * The highest rate the player's amps sound right at. Each is made for 48 kHz and plays whatever it
 * is given sample by sample: at 96 kHz its whole sound would be an octave higher, for twice the work.
 */
const HIGHEST_AMP_RATE = 48_000;
/** A whole multiple of the low rates there are (8, 16, 24 kHz), so resampling is simple. */
const ASKED_RATE = 48_000;

/**
 * The audio context the song and the guitar play in: at the sound device's rate, or at 48 kHz where
 * that is too low (a Bluetooth headset with its microphone on runs at 16 or 24 kHz) or too high (an
 * audio interface set to 96 kHz). The browser then resamples for the device.
 */
export function createSynthContext(): AudioContext {
  const context = new AudioContext();
  if (context.sampleRate >= LOWEST_SYNTH_RATE && context.sampleRate <= HIGHEST_AMP_RATE) {
    return context;
  }
  void context.close();
  return new AudioContext({ sampleRate: ASKED_RATE });
}

/** How long after it is made the sound of a context is heard, in seconds. */
export function outputLatencySeconds(context: AudioContext | null) {
  return context ? (context.baseLatency || 0) + (context.outputLatency || 0) : 0;
}
