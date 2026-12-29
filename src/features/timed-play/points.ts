import { emptyCounts, type CheckCounts, type PassJudge } from "../note-check/noteCheck";

/** A note or chord in time; the right one off the beat; anything else is worth nothing. */
export const IN_TIME_POINTS = 100;
export const OFF_BEAT_POINTS = 50;
/** Each one in time is worth this much more for every one in time right before it, */
export const STREAK_STEP = 5;
/** up to this much more. */
export const MAX_STREAK_BONUS = 100;

export interface RunScore {
  points: number;
  /** Notes and chords in time in a row, up to the last one judged. */
  streak: number;
  bestStreak: number;
  /** As the note check counts them; a measure that is repeated counts each time. */
  counts: CheckCounts;
}

export const NO_SCORE: RunScore = { points: 0, streak: 0, bestStreak: 0, counts: emptyCounts() };

/**
 * The points of a run so far, out of what the note check gave each note on its way. A wrong note
 * counts once its time is over: until then the right one may still come.
 */
export function scoreRun({ way, kinds, settled }: Pick<PassJudge, "way" | "kinds" | "settled">): RunScore {
  const counts = emptyCounts();
  let [points, streak, bestStreak] = [0, 0, 0];
  kinds.forEach((kind, index) => {
    if (kind === undefined || (kind === "wrong" && index >= settled)) {
      return;
    }
    // Two voices on one beat are one strike, though the note check counts each.
    const strikes = way.attacks[index].strikes.length;
    counts.total += strikes;
    counts[kind] += strikes;
    if (kind === "hit") {
      points += IN_TIME_POINTS + Math.min(MAX_STREAK_BONUS, streak * STREAK_STEP);
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
    } else {
      points += kind === "early" || kind === "late" ? OFF_BEAT_POINTS : 0;
      streak = 0;
    }
  });
  return { points, streak, bestStreak, counts };
}
