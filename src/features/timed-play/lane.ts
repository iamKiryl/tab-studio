import type { GuitarNote } from "../../types/song";
import type { VerdictKind } from "../note-check/noteCheck";
import type { RunWay } from "../note-check/runWay";

/** The notes of one beat on the lane. */
export interface LaneNote {
  key: string;
  /** When they reach the strike line, in seconds from the start of the run. */
  at: number;
  /** Which attack on the run's way they are; null in the next round of a loop. */
  index: number | null;
  /** They were in the last round of a loop: `index` is on its way. */
  previous?: true;
  notes: readonly GuitarNote[];
}

export interface LaneBar {
  key: string;
  at: number;
  measureNumber: number;
}

/** What comes to the strike line in a run, in time order. */
export interface Lane {
  notes: LaneNote[];
  bars: LaneBar[];
}

/** So far ahead a loop's next rounds are shown, in seconds: more than the widest lane holds. */
export const LANE_AHEAD_SECONDS = 18;

export interface LaneLoop {
  /** Where the run comes to the loop's end. */
  endSeconds: number;
  /** The way from the loop's start, which comes again and again after it, and how long it is. */
  round: RunWay;
  roundSeconds: number;
  /** The round before this run, which took so long: its last notes are still in sight. */
  previous: { way: RunWay; seconds: number } | null;
}

/** The lane of a run, in a loop or straight on. */
export function buildLane(way: RunWay, loop: LaneLoop | null = null): Lane {
  const lane: Lane = { notes: [], bars: [] };
  const add = (part: RunWay, from: number, seconds: number, name: string) => {
    part.attacks.forEach(({ at, notes }, index) => {
      if (at < seconds - 1e-6 && notes.length > 0) {
        lane.notes.push({ key: `${name}${index}`, at: from + at, index: part === way && from === 0 ? index : null, notes });
      }
    });
    part.measures.forEach(({ measureNumber, at }, index) => {
      if (at > -1e-6 && at < seconds - 1e-6) {
        lane.bars.push({ key: `${name}${index}`, at: from + at, measureNumber });
      }
    });
  };
  if (loop?.previous) {
    const { way: last, seconds } = loop.previous;
    last.attacks.forEach(({ at, notes }, index) => {
      if (at < seconds - 1e-6 && notes.length > 0) {
        lane.notes.push({ key: `-1:${index}`, at: at - seconds, index, previous: true, notes });
      }
    });
  }
  add(way, 0, loop?.endSeconds ?? Infinity, "");
  if (loop && loop.roundSeconds > 0) {
    for (let round = 1, from = loop.endSeconds; from < loop.endSeconds + LANE_AHEAD_SECONDS; round += 1, from += loop.roundSeconds) {
      add(loop.round, from, loop.roundSeconds, `${round}:`);
    }
  }
  return lane;
}

/** Pixels a second: enough for fast notes to stand apart, and no more. */
const MIN_PIXELS_PER_SECOND = 150;
const MAX_PIXELS_PER_SECOND = 340;
/** A fret number and a little air. */
const NOTE_PIXELS = 26;
/** Of all the gaps between notes, the shortest twentieth may be tighter than that. */
const TIGHT_SHARE = 0.05;

/** How fast the lane moves: by the shortest gaps between the notes that come. */
export function laneSpeed(way: RunWay) {
  const gaps = way.attacks
    .slice(1)
    .map(({ at }, index) => at - way.attacks[index].at)
    .sort((a, b) => a - b);
  if (gaps.length === 0) {
    return MIN_PIXELS_PER_SECOND;
  }
  const tight = Math.max(gaps[Math.floor(gaps.length * TIGHT_SHARE)], 1e-3);
  return Math.round(Math.min(MAX_PIXELS_PER_SECOND, Math.max(MIN_PIXELS_PER_SECOND, NOTE_PIXELS / tight)));
}

/** A clock further off than this has jumped: a new output latency, or a stalled page. */
const JUMP_SECONDS = 0.08;
/** The share of the difference that is made up at each frame. */
const FOLLOW_SHARE = 0.1;

/**
 * Follows the audio clock frame by frame. It moves on in steps of its own, some of them longer
 * than others; shown as they come, they would make the lane shake.
 */
export class SmoothClock {
  private shown: { seconds: number; readAt: number } | null = null;

  /** `clockSeconds` as read at `now`, both in seconds. Never goes back but in a jump. */
  read(clockSeconds: number, now: number) {
    const { shown } = this;
    let seconds = clockSeconds;
    if (shown) {
      const guess = shown.seconds + (now - shown.readAt);
      const off = clockSeconds - guess;
      if (Math.abs(off) <= JUMP_SECONDS) {
        seconds = Math.max(shown.seconds, guess + off * FOLLOW_SHARE);
      }
    }
    this.shown = { seconds, readAt: now };
    return seconds;
  }

  reset() {
    this.shown = null;
  }
}

/** What became of the attacks on the way of a run; `startFrame` tells the runs apart. */
export interface JudgedRun {
  startFrame: number;
  kinds: ReadonlyArray<VerdictKind | undefined>;
}

export const NOTHING_JUDGED: JudgedRun = { startFrame: -1, kinds: [] };

/** The lane stops with this place at the strike line, from a frame of the audio context on. */
export interface LaneStop {
  /** Seconds from the start of the run. */
  seconds: number;
  fromFrame: number;
}

/** A place this far from where the lane would move by itself is slid to, */
const LEAP_SECONDS = 0.03;
/** and what is left of the way shrinks to a third in this long. */
const SLIDE_SECONDS = 0.06;

/**
 * Where the lane stands, frame by frame. The song waits for the player a little past the note it
 * stopped at, and goes on from there: the lane slides from one to the other instead of leaping.
 */
export class LaneSlide {
  private last: { target: number; now: number } | null = null;
  private left = 0;

  /** `target`: the place to be shown at `now`, both in seconds. */
  read(target: number, now: number) {
    if (this.last) {
      const passed = now - this.last.now;
      this.left *= Math.exp(-passed / SLIDE_SECONDS);
      const step = target - this.last.target;
      // It stands, or it moves with the sound: all else is a leap.
      if (Math.abs(step) > LEAP_SECONDS && Math.abs(step - passed) > LEAP_SECONDS) {
        this.left += this.last.target - target;
      }
    }
    this.last = { target, now };
    return target + this.left;
  }
}
