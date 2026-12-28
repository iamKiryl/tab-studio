import type { Song, Track } from "../../types/song";
import type { SongHold } from "../playback/songRuns";
import { sounds, tabAttacks, type Attempt, type ExpectedStrike, type TabAttack } from "./noteCheck";
import { RunWay, type PlayedAttack, type RunStart } from "./runWay";

/** A run of the song (see songRuns.ts), from a frame of the audio context on. */
export interface WaitedRun extends RunStart {
  frame: number;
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
/** A hold is asked for at least this long ahead: the audio thread must hear of it in time. */
const HOLD_MARGIN_MS = 20;

/** An attack of the tab along the way of a run, where it sounds if nothing held the run up. */
interface Attack extends PlayedAttack {
  frame: number;
  /** Null when it is not picked: the song does not wait for it. */
  strike: ExpectedStrike | null;
}

/**
 * Holds the song at each note or chord of the tab until it is played. Times are frames of the
 * audio context as the song leaves the app. The song stops a little after the note's beat, and
 * goes on as much later as the note was played late: from there on it is in time with the player.
 */
export class NoteWaiter {
  private readonly tab: readonly TabAttack[];
  private run: WaitedRun | null = null;
  private way: RunWay | null = null;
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
    this.tab = tabAttacks(options.song, options.track);
  }

  /** A run starts: from the first note on, or after the song was moved. */
  start(run: WaitedRun) {
    this.run = run;
    this.delay = 0;
    this.way = new RunWay(this.options.song, this.tab, run);
    this.attacks = this.way.attacks.map((attack) => ({
      ...attack,
      frame: this.frameAt(attack.at),
      strike: attack.strikes[0] ?? null,
    }));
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
    if (late < -early || !sounds(target.strike, attempt, target.before)) {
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

  /** Where the run ends: at the end of the loop, or of the song. */
  private endFrame() {
    const loopEnd = this.options.readLoopEnd();
    return this.frameAt((loopEnd === null ? null : this.way!.secondsToEnd(loopEnd)) ?? this.way!.seconds);
  }

  /** The frame so many seconds into the run, if nothing held it up. */
  private frameAt(seconds: number) {
    return this.run!.frame + seconds * this.options.sampleRate;
  }

  private stand(standing: boolean) {
    this.standing = standing;
    this.options.onWaiting(standing ? (this.attacks[this.next]?.strike ?? null) : null);
  }

  private frames(ms: number) {
    return (ms / 1000) * this.options.sampleRate;
  }
}
