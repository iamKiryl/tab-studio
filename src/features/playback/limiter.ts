/**
 * The song's peak limiter: a look-ahead limiter that never lets a sample past the ceiling.
 *
 * Each frame needs a gain of at most ceiling / peak. The gain applied to a frame is the
 * average, over the look-ahead window, of the smallest needed gain in a window of the same
 * length; every one of those minimums covers the frame, so the average is never above what the
 * frame needs, and the gain slides down in a straight line over the look-ahead instead of
 * jumping (a click). It comes back up with the release time. The sound is delayed by the
 * look-ahead.
 *
 * `limiterState` and `stepLimiter` are written without outside references: their source is
 * also used, as text, in the limiter's audio worklet.
 */

export interface LimiterState {
  /** Look-ahead in frames; the sound comes out this many frames late. */
  lookahead: number;
  /** Delay lines, one per channel. */
  delay: Float32Array[];
  delayIndex: number;
  /** Rising queue of (frame, needed gain) for the running minimum. */
  queueFrame: Float64Array;
  queueGain: Float32Array;
  queueStart: number;
  queueLength: number;
  /** The last `lookahead + 1` minimums and their sum, for the running average. */
  minimums: Float32Array;
  minimumSum: number;
  frame: number;
  gain: number;
  release: number;
}

export function limiterState(
  sampleRate: number,
  channels: number,
  lookaheadSeconds: number,
  releaseSeconds: number,
): LimiterState {
  const lookahead = Math.max(1, Math.round(sampleRate * lookaheadSeconds));
  const window = lookahead + 1;
  const delay = [];
  for (let channel = 0; channel < channels; channel += 1) {
    delay.push(new Float32Array(lookahead));
  }
  return {
    lookahead,
    delay,
    delayIndex: 0,
    queueFrame: new Float64Array(window),
    queueGain: new Float32Array(window),
    queueStart: 0,
    queueLength: 0,
    minimums: new Float32Array(window).fill(1),
    minimumSum: window,
    frame: 0,
    gain: 1,
    release: 1 - Math.exp(-1 / Math.max(1, sampleRate * releaseSeconds)),
  };
}

/**
 * One frame: `samples` holds the frame's samples, one per channel, and gets the limited
 * frame from `lookahead` frames ago in their place. Returns the gain applied.
 */
export function stepLimiter(state: LimiterState, samples: Float32Array, ceiling: number) {
  const window = state.lookahead + 1;
  let peak = 0;
  for (let channel = 0; channel < samples.length; channel += 1) {
    const level = Math.abs(samples[channel]);
    if (level > peak) {
      peak = level;
    }
  }
  const needed = peak > ceiling ? ceiling / peak : 1;

  // Running minimum of the needed gain over the last `window` frames.
  const frame = state.frame;
  while (state.queueLength > 0) {
    const last = (state.queueStart + state.queueLength - 1) % window;
    if (state.queueGain[last] < needed) {
      break;
    }
    state.queueLength -= 1;
  }
  const slot = (state.queueStart + state.queueLength) % window;
  state.queueFrame[slot] = frame;
  state.queueGain[slot] = needed;
  state.queueLength += 1;
  if (state.queueFrame[state.queueStart] <= frame - window) {
    state.queueStart = (state.queueStart + 1) % window;
    state.queueLength -= 1;
  }
  const minimum = state.queueGain[state.queueStart];

  // Running average of those minimums over the same length.
  const averageSlot = frame % window;
  state.minimumSum += minimum - state.minimums[averageSlot];
  state.minimums[averageSlot] = minimum;
  // Rounding in the running sum must not lift the gain above a minimum it covers.
  const average = Math.min(1, state.minimumSum / window);

  state.gain = average < state.gain ? average : state.gain + (average - state.gain) * state.release;
  state.frame = frame + 1;

  for (let channel = 0; channel < samples.length; channel += 1) {
    const line = state.delay[channel];
    if (!line) {
      samples[channel] = 0;
      continue;
    }
    const delayed = line[state.delayIndex];
    line[state.delayIndex] = samples[channel];
    samples[channel] = delayed * state.gain;
  }
  state.delayIndex = (state.delayIndex + 1) % state.lookahead;
  return state.gain;
}
