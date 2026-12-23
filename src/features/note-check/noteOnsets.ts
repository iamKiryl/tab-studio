import { detectPitch } from "../guitar-input/pitch";

/** A note the player struck: where it starts on the context's frames, and its pitch. */
export interface PlayedNote {
  frame: number;
  /** Null when no clear pitch was found (a chord, a muted string, noise). */
  frequency: number | null;
}

/** Samples per level step: about 3 ms at 44.1 kHz. */
const HOP = 128;
/** Quieter than this (about −40 dBFS) is not a note. */
const FLOOR = 0.01;
/** An attack rises this many times above the level just before it (about +4 dB). */
const RISE = 1.6;
/** The level before an attack is averaged over this long. */
const REFERENCE_SECONDS = 0.04;
/** After a note, none other is looked for this long: an attack is not one note per wobble. */
const REFRACTORY_SECONDS = 0.06;
/** The pitch is read past the pick's click, */
const PITCH_SKIP_SECONDS = 0.01;
/** over this many samples: two periods of 29 Hz at 44.1 kHz, as the tuner needs. */
const PITCH_WINDOW = 3072;
/** Samples kept behind the scan for the pitch window and the attack's refinement. */
const KEEP_SECONDS = 1;

/**
 * Finds struck notes in a stream of input chunks: an onset where the level jumps above what it
 * just was, timed to the sample where the attack starts, and the pitch a moment after it.
 * Chunks come with the frame of their first sample; a gap between chunks starts afresh.
 */
export class OnsetDetector {
  /** How far behind the newest sample a note may still be found: its pitch is read after it. */
  static lagFrames(sampleRate: number) {
    return Math.round(PITCH_SKIP_SECONDS * sampleRate) + PITCH_WINDOW + 2 * HOP;
  }

  private buffer = new Float32Array(0);
  /** Frame of `buffer[0]`. */
  private bufferFrame = 0;
  /** Frame of the next hop to look at. */
  private scanFrame = 0;
  private reference = 0;
  private lastOnset = -Infinity;
  private readonly waiting: number[] = [];
  private readonly referenceHops: number;
  private readonly refractoryFrames: number;
  private readonly skipFrames: number;

  constructor(private readonly sampleRate: number) {
    this.referenceHops = Math.max(1, Math.round((REFERENCE_SECONDS * sampleRate) / HOP));
    this.refractoryFrames = Math.round(REFRACTORY_SECONDS * sampleRate);
    this.skipFrames = Math.round(PITCH_SKIP_SECONDS * sampleRate);
  }

  /** Takes the next chunk and returns the notes whose pitch could now be read. */
  push(frame: number, samples: Float32Array): PlayedNote[] {
    const end = this.bufferFrame + this.buffer.length;
    if (this.buffer.length === 0 || frame !== end) {
      // The first chunk, or samples went missing: nothing before this can be trusted.
      this.buffer = samples.slice();
      this.bufferFrame = frame;
      this.scanFrame = frame;
      this.reference = 0;
      this.waiting.length = 0;
    } else {
      const joined = new Float32Array(this.buffer.length + samples.length);
      joined.set(this.buffer);
      joined.set(samples, this.buffer.length);
      this.buffer = joined;
    }
    this.scan();
    const notes = this.readPitches();
    this.trim();
    return notes;
  }

  private level(at: number) {
    let peak = 0;
    const from = at - this.bufferFrame;
    for (let index = from; index < from + HOP; index += 1) {
      peak = Math.max(peak, Math.abs(this.buffer[index]));
    }
    return peak;
  }

  private scan() {
    const end = this.bufferFrame + this.buffer.length;
    const smoothing = 1 / this.referenceHops;
    while (this.scanFrame + HOP <= end) {
      const level = this.level(this.scanFrame);
      if (level > FLOOR && level > this.reference * RISE && this.scanFrame - this.lastOnset >= this.refractoryFrames) {
        const onset = this.attackStart(this.scanFrame, level, this.reference);
        this.lastOnset = onset;
        this.waiting.push(onset);
        // The note's own level is the new reference: its decay is no new attack.
        this.reference = level;
      } else {
        this.reference += (level - this.reference) * smoothing;
      }
      this.scanFrame += HOP;
    }
  }

  /**
   * The first sample, from the hop before, a third of the way from the level before the attack
   * (a string still ringing) to the attack's.
   */
  private attackStart(hopFrame: number, level: number, before: number) {
    const from = Math.max(this.bufferFrame, hopFrame - HOP);
    const threshold = Math.max(FLOOR, before + (level - before) / 3);
    for (let at = from; at < hopFrame + HOP; at += 1) {
      if (Math.abs(this.buffer[at - this.bufferFrame]) >= threshold) {
        return at;
      }
    }
    return hopFrame;
  }

  private readPitches() {
    const end = this.bufferFrame + this.buffer.length;
    const notes: PlayedNote[] = [];
    while (this.waiting.length > 0 && this.waiting[0] + this.skipFrames + PITCH_WINDOW <= end) {
      const frame = this.waiting.shift()!;
      const from = frame + this.skipFrames - this.bufferFrame;
      const reading = detectPitch(this.buffer.subarray(from, from + PITCH_WINDOW), this.sampleRate);
      notes.push({ frame, frequency: reading?.frequency ?? null });
    }
    return notes;
  }

  private trim() {
    const keepFrom = Math.min(
      this.scanFrame - HOP,
      this.waiting[0] ?? Infinity,
      this.bufferFrame + this.buffer.length - Math.round(KEEP_SECONDS * this.sampleRate),
    );
    const drop = Math.max(0, Math.floor(keepFrom - this.bufferFrame));
    if (drop > 0) {
      this.buffer = this.buffer.slice(drop);
      this.bufferFrame += drop;
    }
  }
}
