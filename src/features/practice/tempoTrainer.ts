/** Playback speeds: from half the song's tempo to a quarter over it, in steps of 5 %. */
export const SPEEDS: readonly number[] = Array.from({ length: 16 }, (_, index) => (50 + index * 5) / 100);
/** A round is clean when at least this share of its notes was in time and at pitch. */
export const CLEAN_SHARE = 0.9;

const SPEED_EPSILON = 1e-6;

/** One step faster, up to the top speed; from there on the speed stays. */
export function nextSpeed(speed: number, top: number) {
  const next = SPEEDS.find((candidate) => candidate > speed + SPEED_EPSILON);
  return next !== undefined && next <= top + SPEED_EPSILON ? next : speed;
}

export interface NoteCount {
  /** Notes struck in time and at pitch. */
  hits: number;
  /** All notes of the round that can be checked. */
  total: number;
}

export function isClean({ hits, total }: NoteCount) {
  return total > 0 && hits >= total * CLEAN_SHARE - SPEED_EPSILON;
}

/** What the note check knows of a round so far. */
export interface RoundCheck extends NoteCount {
  /** The number of the pass (see useNoteCheck.ts). */
  pass: number;
  /** Heard to its end: the count is final. */
  ended: boolean;
}

/**
 * Raises the speed as a loop goes round: after every round, or, with the note check on, after
 * a clean one. The guitar is heard a moment late, so the last notes of a round may be judged
 * only when the next one plays already: then the speed goes up a round later.
 */
export class TempoTrainer {
  private playing: RoundCheck | null = null;
  private waitingFor: number | null = null;
  private raiseNext = false;
  /** The last whole round the note check has judged; null before one. */
  lastRound: NoteCount | null = null;

  /** Clean after all: the speed goes up when this round ends. */
  get raisesNext() {
    return this.raiseNext;
  }

  reset() {
    this.playing = null;
    this.waitingFor = null;
    this.raiseNext = false;
    this.lastRound = null;
  }

  /**
   * A round has ended: the speed of the one that starts now. `whole`: it was played from the
   * start of the loop. `checked`: its notes are checked, so it has to be clean.
   */
  endRound({ whole, checked, speed, top }: { whole: boolean; checked: boolean; speed: number; top: number }) {
    const round = this.playing;
    this.playing = null;
    this.waitingFor = null;
    if (this.raiseNext) {
      this.raiseNext = false;
      return nextSpeed(speed, top);
    }
    if (!whole) {
      return speed;
    }
    if (!checked) {
      return nextSpeed(speed, top);
    }
    if (round && isClean(round)) {
      this.lastRound = round;
      return nextSpeed(speed, top);
    }
    this.waitingFor = round?.pass ?? null;
    return speed;
  }

  /** News of a round from the note check: of the one that plays, or of one that ended just before. */
  checkRound(round: RoundCheck) {
    if (round.pass === this.waitingFor) {
      if (round.ended) {
        this.waitingFor = null;
        this.lastRound = round;
        this.raiseNext = isClean(round);
      }
    } else if (!round.ended && round.pass >= (this.playing?.pass ?? 0)) {
      this.playing = round;
    }
  }
}
