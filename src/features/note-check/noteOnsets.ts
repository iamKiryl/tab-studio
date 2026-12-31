import { spectrumOf } from "./spectrum";
import { hearStrike, type StruckSound } from "./struckSound";

/** A strike of one string or more: where it starts on the context's frames, and its sound. */
export interface Strike {
  frame: number;
  sound: StruckSound;
}

/** Quieter than this (about −40 dBFS) is not a note. */
const FLOOR = 0.01;
/** The sound is followed in windows of about this long, a quarter of one apart. */
const FOLLOW_SECONDS = 0.023;
const HOPS_PER_WINDOW = 4;
/** Partials up to here tell a strike; fainter than −66 dBFS they do not count. */
const FOLLOW_HZ = 5000;
const FAINT = 0.0005;
/** The sound is compared with what it was this many hops ago. */
const COMPARE_HOPS = 2;
/** A strike stands out from the change of the last 20 hops or so (about 0.1 s). */
const MEMORY_HOPS = 20;
/** by this much over their median, which the strike before does not raise: it may be as near, */
const STANDS_OUT = 1.3;
/** and this much more: what changes in a ringing string is less. */
const MIN_GROWTH = 0.06;
/** The top of a rise is known once this many hops have come after it. */
const AHEAD_HOPS = 2;
/** The strings of a chord are struck within this many hops (about 50 ms), one strike. */
const STRUM_HOPS = 8;
/** A rise this much greater so soon after another is the strike itself. */
const MUCH_MORE = 1.5;
/**
 * An attack is timed in steps of under a millisecond, each compared with this many before it:
 * more than a period of a low string, whose every swing would look like an attack.
 */
const EDGE_MEMORY = 20;
/** Steps fainter than this (−80 dBFS) are silence. */
const EDGE_FLOOR = 1e-4;
/** The sound is read past the pick's click, */
const SKIP_SECONDS = 0.01;
/** for this long: shorter, the strings of a chord run into one; longer, the next note comes in. */
const SOUND_SECONDS = 0.085;
/** The sound before the strike is read up to this long ahead of it. */
const GUARD_SECONDS = 0.005;
/** Samples kept behind the scan for the sound before a strike and the attack's refinement. */
const KEEP_SECONDS = 1;

/**
 * Finds strikes in a stream of input chunks. A strike brings new partials at once, all over the
 * spectrum, also when it is quieter than the strings still ringing; so it is looked for where
 * the spectrum grows, not where the level does. Then its start is timed to the sample, and its
 * sound read a moment after it. Chunks come with the frame of their first sample; a gap between
 * chunks starts afresh.
 */
export class OnsetDetector {
  private buffer = new Float32Array(0);
  /** Frame of `buffer[0]`. */
  private bufferFrame = 0;
  /** Frame of the next window to look at. */
  private scanFrame = 0;
  /** How much the spectrum grew at the last windows, and their logarithmic spectra. */
  private growth: number[] = [];
  private spectra: Float32Array[] = [];
  private hopsSinceStrike = Infinity;
  /** How much the spectrum grew at the last strike. */
  private strikeGrowth = 0;
  /** Strikes whose sound has yet to come in: where they start, and from where they are read. */
  private readonly waiting: Array<{ frame: number; soundFrame: number }> = [];
  private lastRead = -Infinity;
  private readonly window: number;
  private readonly hop: number;
  private readonly skipFrames: number;
  private readonly guardFrames: number;
  private readonly soundFrames: number;

  constructor(private readonly sampleRate: number) {
    this.window = 2 ** Math.round(Math.log2(FOLLOW_SECONDS * sampleRate));
    this.hop = this.window / HOPS_PER_WINDOW;
    this.skipFrames = Math.round(SKIP_SECONDS * sampleRate);
    this.guardFrames = Math.round(GUARD_SECONDS * sampleRate);
    this.soundFrames = Math.round(SOUND_SECONDS * sampleRate);
  }

  /** Takes the next chunk and returns the strikes whose sound could now be read. */
  push(frame: number, samples: Float32Array): Strike[] {
    const end = this.bufferFrame + this.buffer.length;
    if (this.buffer.length === 0 || frame !== end) {
      // The first chunk, or samples went missing: nothing before this can be trusted.
      this.buffer = samples.slice();
      this.bufferFrame = frame;
      this.scanFrame = frame;
      this.growth = [];
      this.spectra = [];
      this.waiting.length = 0;
    } else {
      const joined = new Float32Array(this.buffer.length + samples.length);
      joined.set(this.buffer);
      joined.set(samples, this.buffer.length);
      this.buffer = joined;
    }
    this.scan();
    const strikes = this.readSounds();
    this.trim();
    return strikes;
  }

  /** Every strike before this frame has been returned: none is still to come. */
  get settledFrame() {
    return this.waiting[0]?.frame ?? Math.max(this.lastRead, this.scanFrame - (AHEAD_HOPS + STRUM_HOPS) * this.hop);
  }

  private scan() {
    const end = this.bufferFrame + this.buffer.length;
    while (this.scanFrame + this.window <= end) {
      this.follow();
      this.scanFrame += this.hop;
      this.findStrike();
    }
  }

  /** Notes how much the spectrum grew since a moment ago. */
  private follow() {
    const from = this.scanFrame - this.bufferFrame;
    const { levels, binHz } = spectrumOf(this.buffer.subarray(from, from + this.window), this.sampleRate, 1);
    const bins = Math.min(levels.length, Math.floor(FOLLOW_HZ / binHz));
    const spectrum = new Float32Array(bins);
    const before = this.spectra.at(-COMPARE_HOPS);
    let grown = 0;
    for (let bin = 1; bin < bins; bin += 1) {
      spectrum[bin] = Math.log1p((2 * levels[bin]) / FAINT);
      if (before) {
        grown += Math.max(0, spectrum[bin] - before[bin]);
      }
    }
    this.spectra.push(spectrum);
    this.growth.push(grown / bins);
    if (this.growth.length > 2 * MEMORY_HOPS) {
      this.growth.shift();
      this.spectra.shift();
    }
  }

  /** Whether the newest window but two is the top of a rise that stands out. */
  private findStrike() {
    const { growth } = this;
    this.hopsSinceStrike += 1;
    const top = growth.length - 1 - AHEAD_HOPS;
    if (top < COMPARE_HOPS + 1) {
      return;
    }
    const earlier = growth.slice(Math.max(0, top - MEMORY_HOPS), top - COMPARE_HOPS);
    const usual = earlier.sort((a, b) => a - b)[Math.floor(earlier.length / 2)] ?? 0;
    const threshold = usual * STANDS_OUT + MIN_GROWTH;
    const neighbours = growth.slice(top - AHEAD_HOPS, top + AHEAD_HOPS + 1);
    if (growth[top] <= threshold || growth[top] < Math.max(...neighbours)) {
      return;
    }
    const sameStrike = this.hopsSinceStrike <= STRUM_HOPS;
    if (sameStrike && growth[top] < this.strikeGrowth * MUCH_MORE) {
      return;
    }
    // A chord's strings are struck one after another: the strike is where the first one was.
    let first = top;
    const furthest = sameStrike ? top - AHEAD_HOPS : top - Math.min(STRUM_HOPS, this.hopsSinceStrike - HOPS_PER_WINDOW);
    while (first > Math.max(0, furthest) && growth[first - 1] > threshold) {
      first -= 1;
    }
    if (sameStrike) {
      // What came just before was no strike but the click of a string let go for this one.
      this.waiting.pop();
    }
    this.hopsSinceStrike = 0;
    this.strikeGrowth = growth[top];
    const frameOf = (index: number) => this.scanFrame - (growth.length - index) * this.hop;
    const frame = this.attackStart(frameOf(first));
    // The sound is all there from about the middle of the window where the spectrum grew most.
    this.waiting.push({ frame, soundFrame: Math.max(frame, frameOf(top) + this.window / 2) + this.skipFrames });
  }

  /**
   * Where the attack starts, in the window or just before it: where the sound's edges (its
   * first difference, in which a pick stands out from ringing strings) grow the most times over.
   */
  private attackStart(windowFrame: number) {
    const step = this.window / 32;
    const from = Math.max(1, windowFrame - this.window / 4 - EDGE_MEMORY * step - this.bufferFrame);
    const to = Math.min(this.buffer.length, windowFrame + this.window - this.bufferFrame);
    const edges: number[] = [];
    for (let at = from; at + step <= to; at += step) {
      let peak = 0;
      for (let index = at; index < at + step; index += 1) {
        peak = Math.max(peak, Math.abs(this.buffer[index] - this.buffer[index - 1]));
      }
      edges.push(peak);
    }
    let start = 0;
    let mostGrown = 0;
    for (let index = EDGE_MEMORY; index < edges.length; index += 1) {
      const before = Math.max(...edges.slice(index - EDGE_MEMORY, index)) + EDGE_FLOOR;
      // Weighed by its size too, so that the pick wins over a finger set down just before it.
      const grown = (edges[index] / before) * Math.sqrt(edges[index]);
      if (grown > mostGrown) {
        mostGrown = grown;
        start = index;
      }
    }
    return this.bufferFrame + from + start * step;
  }

  private readSounds() {
    const end = this.bufferFrame + this.buffer.length;
    const strikes: Strike[] = [];
    while (this.waiting.length > 0 && this.waiting[0].soundFrame + this.soundFrames <= end) {
      const { frame, soundFrame } = this.waiting.shift()!;
      this.lastRead = frame;
      const before = this.stretch(frame - this.guardFrames - this.soundFrames);
      const after = this.stretch(soundFrame);
      if (after.some((sample) => Math.abs(sample) > FLOOR)) {
        strikes.push({ frame, sound: hearStrike(before, after, this.sampleRate) });
      }
    }
    return strikes;
  }

  /** A window of the input from a frame on; silence where the input had not begun yet. */
  private stretch(frame: number) {
    const from = frame - this.bufferFrame;
    if (from >= 0) {
      return this.buffer.subarray(from, from + this.soundFrames);
    }
    const samples = new Float32Array(this.soundFrames);
    samples.set(this.buffer.subarray(0, Math.max(0, from + this.soundFrames)), Math.min(this.soundFrames, -from));
    return samples;
  }

  private trim() {
    const keepFrom = Math.min(
      this.waiting[0]?.frame ?? Infinity,
      this.bufferFrame + this.buffer.length - Math.round(KEEP_SECONDS * this.sampleRate),
    );
    const drop = Math.max(0, Math.floor(keepFrom - this.bufferFrame));
    if (drop > 0) {
      this.buffer = this.buffer.slice(drop);
      this.bufferFrame += drop;
    }
  }
}
