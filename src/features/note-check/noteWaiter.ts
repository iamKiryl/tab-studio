import type { Song, Track } from "../../types/song";
import {
  beatSpanToSeconds,
  beatToMeasureNumber,
  measureEndBeat,
  measureStartBeat,
  songTotalMeasures,
} from "../../utils/musicTime";
import type { SongHold } from "../playback/songRuns";
import { attackBeats, expectedStrikes, sounds, type Attempt, type ExpectedStrike } from "./noteCheck";

/** A run of the song (see songRuns.ts): where and when it starts, and the way it goes. */
export interface WaitedRun {
  frame: number;
  scoreBeat: number;
  speed: number;
  measuresAhead: readonly number[] | null;
}

export interface NoteWaiterOptions {
  song: Song;
  track: Track;
  sampleRate: number;
  /** From a sound leaving the app to the strike made with it coming back, in frames. */
  readRoundTrip: () => number;
  hold: SongHold;
  /** The end of the loop that plays, as a beat of the song, or null. */
  readLoopEnd: () => number | null;
  /** The song stands still for this strike of the tab, or goes on (null). */
  onWaiting: (strike: ExpectedStrike | null) => void;
}

/**
 * The song goes on this long past a note that has not been heard. A strike made with it is made
 * out some 130 ms later: whoever plays in time does not stop the song at all.
 */
const GRACE_MS = 210;
/** A strike this late still counts as played along with the song, not after it. */
const IN_TIME_MS = 100;
/** Whoever does not play along hears the song stop this long before the tab's next note, */
const BEFORE_NEXT_MS = 15;
/** and at least this long after the one it waits for, so that it is heard. */
const SHORTEST_MS = 40;
/** A strike this far ahead of its note counts for it, and at most halfway from the one before. */
const EARLY_MS = 400;
/** A run starts a MIDI tick or so after the beat it was started at. */
const RUN_START_SLACK_BEATS = 1 / 32;
/** A hold is asked for at least this long ahead: the audio thread must hear of it in time. */
const HOLD_MARGIN_MS = 20;

/** Where the tab has notes to start along the way of a run; `frame`: if nothing held the run up. */
interface Attack {
  frame: number;
  beat: number;
  /** Null when it is not picked: the song does not wait for it. */
  strike: ExpectedStrike | null;
}

/** A piece of the song the run plays in one go. */
interface Stretch {
  frame: number;
  fromBeat: number;
  toBeat: number;
}

/**
 * Holds the song at each note or chord of the tab until it is played. Times are frames of the
 * audio context as the song leaves the app. The song stops a little after the note's beat, and
 * goes on as much later as the note was played late: from there on it is in time with the player.
 */
export class NoteWaiter {
  /** The beats the tab has attacks on, by measure. */
  private readonly beats = new Map<number, number[]>();
  private readonly strikes: ReadonlyMap<number, ExpectedStrike>;
  private run: WaitedRun | null = null;
  private way: Stretch[] = [];
  private attacks: Attack[] = [];
  /** How many frames the run has stood still for so far. */
  private delay = 0;
  /** The attack waited for next, and where the song stops for it. */
  private next = -1;
  private holdFrame = Infinity;
  /** The song stands still. */
  private standing = false;
  /** The last note was played along with the song. */
  private inTime = false;

  constructor(private readonly options: NoteWaiterOptions) {
    const { song, track } = options;
    this.strikes = new Map(expectedStrikes(song, track).map((strike) => [strike.beat, strike]));
    for (const beat of attackBeats(song, track)) {
      const measure = beatToMeasureNumber(song, beat);
      this.beats.set(measure, [...(this.beats.get(measure) ?? []), beat]);
    }
  }

  /** A run starts: from the first note on, or after the song was moved. */
  start(run: WaitedRun) {
    this.run = run;
    this.delay = 0;
    this.way = this.wayOf(run);
    this.attacks = this.attacksAlong(run);
    this.next = this.attacks.findIndex(({ strike }) => strike !== null);
    this.stand(false);
    this.plan(run.frame);
  }

  /** The run stopped: it stands still as asked (`held`), or was paused or moved. */
  stop(held: boolean) {
    if (held) {
      this.stand(true);
    } else {
      this.next = -1;
      this.stand(false);
    }
  }

  /** The loop changed: its end may be where the song has to stop by. */
  replan(nowFrame: number) {
    // A stop that is about to happen cannot be moved any more.
    if (!this.standing && this.holdFrame > nowFrame + this.frames(HOLD_MARGIN_MS)) {
      this.plan(nowFrame);
    }
  }

  /** Takes a strike of the player's, at a frame of the input. Returns whether it was the one. */
  hear(attempt: Pick<Attempt, "soundsLike"> & { frame: number }, nowFrame: number) {
    const target = this.attacks[this.next];
    if (!target?.strike) {
      return false;
    }
    const late = attempt.frame - this.options.readRoundTrip() - (target.frame + this.delay);
    const gap = target.frame - (this.attacks[this.next - 1]?.frame ?? -Infinity);
    const early = Math.min(this.frames(EARLY_MS), gap / 2);
    if (late < -early || !sounds(target.strike, attempt, target.strike.before)) {
      return false;
    }
    this.goOn(this.holdFrame + Math.max(0, late), nowFrame, late <= this.frames(IN_TIME_MS));
    return true;
  }

  /** Lets the note waited for go by. */
  skip(nowFrame: number) {
    if (this.attacks[this.next]) {
      this.goOn(nowFrame, nowFrame, false);
    }
  }

  /** Past the note waited for, to the next one; the song goes on at `frame` if it stopped. */
  private goOn(frame: number, nowFrame: number, inTime: boolean) {
    const { holdFrame, run } = this;
    this.inTime = inTime;
    const stoodFor = this.options.hold.release(frame);
    if (this.run !== run) {
      // It had to start anew, and has: the next note is known.
      return;
    }
    this.delay += stoodFor;
    this.stand(false);
    this.next = this.attacks.findIndex(({ strike }, index) => index > this.next && strike !== null);
    this.plan(stoodFor > 0 ? holdFrame + stoodFor : nowFrame);
  }

  /** Asks for the stop at the next note; the song is at `fromFrame` now, or starts there. */
  private plan(fromFrame: number) {
    const target = this.attacks[this.next];
    if (!target?.strike) {
      return;
    }
    const nextAttack = this.attacks[this.next + 1]?.frame ?? Infinity;
    const wanted = Math.min(
      target.frame + this.options.readRoundTrip() + this.frames(GRACE_MS),
      this.inTime ? Infinity : nextAttack - this.frames(BEFORE_NEXT_MS),
      this.endFrame() - this.frames(BEFORE_NEXT_MS),
    );
    const soonest = target.frame + this.frames(SHORTEST_MS);
    this.holdFrame = Math.round(Math.max(Math.max(wanted, soonest) + this.delay, fromFrame + this.frames(HOLD_MARGIN_MS)));
    // Someone who plays along sees the cursor move on; anyone else sees it stop on the note.
    this.options.hold.hold(this.holdFrame, target.beat, this.inTime ? Infinity : target.frame + this.delay);
  }

  /** The measures of a run from where it starts, one after another as they are played. */
  private wayOf({ frame, scoreBeat, speed, measuresAhead }: WaitedRun): Stretch[] {
    const { song } = this.options;
    const first = beatToMeasureNumber(song, scoreBeat);
    const last = songTotalMeasures(song);
    const ahead = measuresAhead ?? Array.from({ length: last - first }, (_, index) => first + 1 + index);
    let at = frame;
    return [first, ...ahead].map((measure, index) => {
      const fromBeat = index === 0 ? scoreBeat : measureStartBeat(song, measure);
      const toBeat = measureEndBeat(song, measure);
      const stretch = { frame: at, fromBeat, toBeat };
      at += beatSpanToSeconds(song, fromBeat, toBeat, speed) * this.options.sampleRate;
      return stretch;
    });
  }

  private attacksAlong({ speed }: WaitedRun): Attack[] {
    return this.way.flatMap((stretch, index) => {
      const measure = beatToMeasureNumber(this.options.song, stretch.fromBeat);
      const from = stretch.fromBeat - (index === 0 ? RUN_START_SLACK_BEATS : 0);
      return (this.beats.get(measure) ?? [])
        .filter((beat) => beat >= from)
        .map((beat) => ({ frame: this.frameIn(stretch, beat, speed), beat, strike: this.strikes.get(beat) ?? null }));
    });
  }

  /** Where the run ends: at the end of the loop, or of the song. */
  private endFrame() {
    const { speed } = this.run!;
    const loopEnd = this.options.readLoopEnd();
    const lastOfLoop = loopEnd === null ? undefined : this.way.find(({ fromBeat, toBeat }) => loopEnd > fromBeat && loopEnd <= toBeat);
    const last = lastOfLoop ?? this.way[this.way.length - 1];
    return this.frameIn(last, lastOfLoop ? loopEnd! : last.toBeat, speed);
  }

  private frameIn({ frame, fromBeat }: Stretch, beat: number, speed: number) {
    return frame + beatSpanToSeconds(this.options.song, fromBeat, beat, speed) * this.options.sampleRate;
  }

  private stand(standing: boolean) {
    this.standing = standing;
    this.options.onWaiting(standing ? (this.attacks[this.next]?.strike ?? null) : null);
  }

  private frames(ms: number) {
    return (ms / 1000) * this.options.sampleRate;
  }
}
