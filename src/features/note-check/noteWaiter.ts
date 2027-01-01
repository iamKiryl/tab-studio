import type { Song, Track } from "../../types/song";
import type { SongHold } from "../playback/songRuns";
import { sounds, tabAttacks, type ExpectedStrike, type TabAttack } from "./noteCheck";
import { RunWay, type PlayedAttack, type RunStart } from "./runWay";
import type { HeardStrike } from "./strikeListener";

/** A run of the song (see songRuns.ts), from a frame of the audio context on. */
export interface WaitedRun extends RunStart {
  frame: number;
}

/** What became of a note of the tab: played, played as another one, or not played. */
export type WaitVerdict = "hit" | "wrong" | "missed";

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
  /** A note of the run is behind; `index`: which of the attacks on its way (RunWay). */
  onVerdict: (index: number, verdict: WaitVerdict) => void;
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
/**
 * if that is this long after the note. A strike is made out only so late: stopped sooner, the
 * song would go on behind the player.
 */
const LISTEN_MS = 150;
/** It stops at least this long after the note it waits for, so that it is heard. */
const SHORTEST_MS = 40;
/** A strike this far ahead of its note counts for it, and at most halfway from the one before. */
const EARLY_MS = 400;
/** A hold is asked for at least this long ahead: the audio thread must hear of it in time. */
const HOLD_MARGIN_MS = 20;
/** Notes this close are one passage: nobody can stop at each. The song stops for the passage, */
const PASSAGE_MS = 350;
/** once so many of its notes in a row, and one more, were not played by who plays along. */
const LEEWAY = 2;
/** A strike that is not clear is taken for the note when it comes again; */
const UNCLEAR_TRIES = 2;
/** a wrong one, struck so many times over, is what the player means: nobody is stuck at a note. */
const SAME_TRIES = 4;
/** Who starts again before the note waited for plays up to so many notes to lead into it. */
const LEAD_IN = 8;

/** A note or chord of the tab that is picked, along the way of a run. */
interface Picked extends PlayedAttack {
  strike: ExpectedStrike;
  /** Which attack of the way it is. */
  index: number;
  /** Where it sounds if nothing held the run up, and what the tab has next, picked or not. */
  frame: number;
  nextFrame: number;
}

/**
 * Holds the song until the player has played what the tab has. Where notes are far apart, that
 * is each note or chord; in a quick passage a note missed or not made out does not stop the song,
 * only silence and losing the way do. Times are frames of the audio context as the song leaves
 * the app. The song stops a little after the note's beat, and goes on as much later as the note
 * was played late: from there on it is in time with the player.
 */
export class NoteWaiter {
  private readonly tab: readonly TabAttack[];
  private run: WaitedRun | null = null;
  private way: RunWay | null = null;
  private picks: Picked[] = [];
  /** How many frames the run has stood still for so far. */
  private delay = 0;
  /** The pick waited for next, and where the song stops for it. */
  private next = 0;
  private holdFrame = Infinity;
  /** The song stands still. */
  private standing = false;
  /** The last note was struck along with the song. */
  private inTime = false;
  /** Notes in a row that were not played right. */
  private astray = 0;
  /** How far behind the song the player is, or ahead of it (less than 0). */
  private behind = 0;
  /** What was struck last while the song stood still, and how many times over. */
  private tried: { midi: number | null; clear: boolean; times: number } | null = null;

  constructor(private readonly options: NoteWaiterOptions) {
    this.tab = tabAttacks(options.song, options.track);
  }

  /** A run starts: from the first note on, or after the song was moved. */
  start(run: WaitedRun) {
    this.run = run;
    this.delay = 0;
    this.way = new RunWay(this.options.song, this.tab, run);
    const { attacks } = this.way;
    this.picks = attacks.flatMap((attack, index) => {
      const [strike] = attack.strikes;
      const nextFrame = attacks[index + 1] ? this.frameAt(attacks[index + 1].at) : Infinity;
      return strike ? [{ ...attack, strike, index, frame: this.frameAt(attack.at), nextFrame }] : [];
    });
    this.next = 0;
    this.astray = 0;
    this.behind = 0;
    this.stand(false);
    this.plan(run.frame);
  }

  /** The run stopped: it stands still as asked (`held`), or was paused or moved. */
  stop(held: boolean) {
    if (held) {
      this.stand(true);
    } else {
      this.picks = [];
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

  /** The note or chord of the tab a strike was meant for. */
  aimedAt(strike: HeardStrike): ExpectedStrike | null {
    const pick = this.standing ? this.next : this.nearest(strike.frame - this.options.readRoundTrip() - this.delay - this.behind);
    return pick === null ? null : (this.picks[pick]?.strike ?? null);
  }

  /** Takes a strike of the player's. Returns whether it moved the song on, or let it go on. */
  hear(strike: HeardStrike, nowFrame: number) {
    if (!this.picks[this.next]) {
      return false;
    }
    const at = strike.frame - this.options.readRoundTrip() - this.delay;
    const taken = this.standing ? this.matchStanding(strike) : this.matchPlaying(strike, at);
    if (!taken) {
      return false;
    }
    this.pass(taken.pick, taken.verdict, at, nowFrame);
    return true;
  }

  /**
   * The note waited for, in seconds from the start of the run, and from which frame on it is
   * shown as waited for: the sound goes on a little past it. Null when there is none left.
   */
  get stopAt() {
    const target = this.picks[this.next];
    if (!target) {
      return null;
    }
    // Someone who plays along sees the song move on; anyone else sees it stop on the note.
    const soundsAt = this.inTime ? Infinity : target.frame + this.delay;
    return { seconds: target.at, fromFrame: this.standing ? -Infinity : soundsAt };
  }

  /** Lets the note waited for go by, and what the song has already played after it. */
  skip(nowFrame: number) {
    if (this.picks[this.next]) {
      this.pass(this.standing ? this.lastSounded() : this.next, "missed", null, nowFrame);
    }
  }

  /** The song stands still: the note waited for, or one the song played before it stopped. */
  private matchStanding(strike: HeardStrike): Taken | null {
    const last = this.lastSounded();
    for (let pick = this.next; pick <= last; pick += 1) {
      if (this.isRight(pick, strike)) {
        return { pick, verdict: "hit" };
      }
    }
    if (this.isLeadIn(strike)) {
      return null;
    }
    const { tried } = this;
    const midi = strike.midi === null ? null : Math.round(strike.midi);
    const clear = this.isAnother(this.next, strike);
    const times = tried && tried.clear === clear && tried.midi === midi ? tried.times + 1 : 1;
    this.tried = { midi, clear, times };
    if (clear) {
      // With no pitch it may be a hand laid on the strings.
      return midi !== null && times >= SAME_TRIES ? { pick: this.next, verdict: "wrong" } : null;
    }
    return times >= UNCLEAR_TRIES ? { pick: this.next, verdict: null } : null;
  }

  /** The song plays: the note of the tab nearest in time, or one before it that is still due. */
  private matchPlaying(strike: HeardStrike, at: number): Taken | null {
    const near = this.nearest(at - this.behind);
    if (near === null) {
      return null;
    }
    if (this.isRight(near, strike)) {
      return { pick: near, verdict: "hit" };
    }
    for (let pick = this.next; pick < near; pick += 1) {
      if (this.isRight(pick, strike)) {
        return { pick, verdict: "hit" };
      }
    }
    if (!this.isAnother(near, strike)) {
      return { pick: near, verdict: null };
    }
    return near < this.furthest() ? { pick: near, verdict: "wrong" } : null;
  }

  /** The pick still due that a strike belongs to by its time; null: it is none's. */
  private nearest(at: number) {
    for (let pick = this.next; pick < this.picks.length; pick += 1) {
      const { frame } = this.picks[pick];
      const gap = pick > 0 ? frame - this.picks[pick - 1].frame : Infinity;
      if (at < frame - Math.min(this.frames(EARLY_MS), gap / 2)) {
        return pick > this.next ? pick - 1 : null;
      }
    }
    return this.picks.length - 1;
  }

  private isRight(pick: number, strike: HeardStrike) {
    return sounds(this.picks[pick].strike, strike, this.picks[pick].before);
  }

  /** Whether it is clearly another note or chord, not one that could not be made out. */
  private isAnother(pick: number, strike: HeardStrike) {
    const { midis, glide } = this.picks[pick].strike;
    return glide.every((shift) => strike.isClearlyNot(midis.map((midi) => midi + shift)));
  }

  /** Whether it is one of the notes just before the one waited for. */
  private isLeadIn(strike: HeardStrike) {
    for (let pick = this.next - 1; pick >= Math.max(0, this.next - LEAD_IN); pick -= 1) {
      if (this.isRight(pick, strike)) {
        return true;
      }
    }
    return false;
  }

  /** The last pick the song played before it stopped. */
  private lastSounded() {
    let last = this.next;
    while (last + 1 < this.picks.length && this.picks[last + 1].frame + this.delay < this.holdFrame) {
      last += 1;
    }
    return last;
  }

  /** Whether a pick and the one before it are in one quick passage. */
  private isInPassage(pick: number) {
    return pick > 0 && pick < this.picks.length && this.picks[pick].frame - this.picks[pick - 1].frame <= this.frames(PASSAGE_MS);
  }

  /** The pick the song stops at if nothing more is played: for who is in a passage, a later one. */
  private furthest() {
    let last = this.next;
    while (this.inTime && this.astray + last - this.next < LEEWAY && this.isInPassage(last) && this.isInPassage(last + 1)) {
      last += 1;
    }
    return last;
  }

  /** A pick is behind, and all before it; the song goes on if it stopped. `at`: when struck. */
  private pass(pick: number, verdict: WaitVerdict | null, at: number | null, nowFrame: number) {
    const { holdFrame, run } = this;
    for (let missed = this.next; missed < pick; missed += 1) {
      this.options.onVerdict(this.picks[missed].index, "missed");
      this.astray += 1;
    }
    if (verdict) {
      this.options.onVerdict(this.picks[pick].index, verdict);
      this.astray = verdict === "hit" ? 0 : this.astray + 1;
    }
    const late = at === null ? 0 : at - this.picks[pick].frame;
    this.inTime = at !== null && late <= this.frames(IN_TIME_MS);
    const stoodFor = this.options.hold.release(at === null ? nowFrame : holdFrame + Math.max(0, late));
    if (this.run !== run) {
      // It had to start anew, and has: the next note is known.
      return;
    }
    this.delay += stoodFor;
    // A player is a little early or late at each note: what counts is where they are for a while.
    this.behind = stoodFor > 0 ? Math.min(0, late - stoodFor) : (this.behind + late) / 2;
    this.next = pick + 1;
    this.stand(false);
    this.plan(stoodFor > 0 ? holdFrame + stoodFor : nowFrame);
  }

  /** Asks for the stop at the next note; the song is at `fromFrame` now, or starts there. */
  private plan(fromFrame: number) {
    const target = this.picks[this.next];
    // A loop goes back to its start before the song could stop for a note it ends at.
    if (!target || target.frame + this.frames(SHORTEST_MS) > this.endFrame()) {
      this.holdFrame = Infinity;
      return;
    }
    const roundTrip = this.options.readRoundTrip();
    const last = this.picks[this.furthest()];
    const beforeNext = target.nextFrame - this.frames(BEFORE_NEXT_MS);
    const isHeardBeforeNext = beforeNext >= target.frame + roundTrip + this.frames(LISTEN_MS);
    const wanted = Math.min(
      last.frame + roundTrip + this.frames(GRACE_MS),
      this.inTime || !isHeardBeforeNext ? Infinity : beforeNext,
      this.endFrame() - this.frames(BEFORE_NEXT_MS),
    );
    const soonest = target.frame + this.frames(SHORTEST_MS);
    this.holdFrame = Math.round(Math.max(Math.max(wanted, soonest) + this.delay, fromFrame + this.frames(HOLD_MARGIN_MS)));
    this.options.hold.hold(this.holdFrame, target.beat, this.stopAt!.fromFrame);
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
    this.tried = null;
    this.options.onWaiting(standing ? (this.picks[this.next]?.strike ?? null) : null);
  }

  private frames(ms: number) {
    return (ms / 1000) * this.options.sampleRate;
  }
}

/** A strike taken for a pick; the verdict is null where it is not clear what was struck. */
interface Taken {
  pick: number;
  verdict: WaitVerdict | null;
}
