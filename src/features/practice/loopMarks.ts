import type { Song } from "../../types/song";
import { beatSpanAt } from "../../utils/musicTime";

/** The ends of the practice loop, in beats of the score. The loop plays once both are set. */
export interface LoopMarks {
  a: number | null;
  b: number | null;
}

export const NO_MARKS: LoopMarks = { a: null, b: null };

const BEAT_EPSILON = 1e-6;

/**
 * Sets A at the cursor. The loop is made of whole beats: with the song stopped, the beat the
 * cursor stands on is the first of it. While the song plays the key is pressed a little early
 * or late, so A goes to the nearest beat. A B that is not after the new A is dropped.
 */
export function markLoopStart(song: Song, marks: LoopMarks, beat: number, playing: boolean): LoopMarks {
  const span = beatSpanAt(song, beat);
  let a = span.startBeat;
  // Not past the last beat of the song: there would be nothing to loop.
  if (playing && nearerToEnd(span, beat) && beatSpanAt(song, span.endBeat).startBeat >= span.endBeat - BEAT_EPSILON) {
    a = span.endBeat;
  }
  return { a, b: marks.b !== null && marks.b > a + BEAT_EPSILON ? marks.b : null };
}

/**
 * Sets B at the cursor: the beat it stands on is the last of the loop, or, while the song
 * plays, the loop ends at the nearest beat. The loop is a beat long at least; before A there
 * is no B, and the marks stay as they are.
 */
export function markLoopEnd(song: Song, marks: LoopMarks, beat: number, playing: boolean): LoopMarks {
  if (!canMarkLoopEnd(marks, beat)) {
    return marks;
  }
  const a = marks.a!;
  const span = beatSpanAt(song, beat);
  const b = playing && !nearerToEnd(span, beat) ? span.startBeat : span.endBeat;
  return { a, b: b > a + BEAT_EPSILON ? b : beatSpanAt(song, a).endBeat };
}

export function canMarkLoopEnd(marks: LoopMarks, beat: number) {
  return marks.a !== null && beat >= marks.a - BEAT_EPSILON;
}

/** Where a measure has the marks, and the part of it in the loop, as shares of its length. */
export interface MeasureMarks {
  a: number | null;
  b: number | null;
  loop: { from: number; to: number } | null;
}

/** The marks in a measure; null when it has nothing of the loop. */
export function marksInMeasure({ a, b }: LoopMarks, measureStart: number, duration: number): MeasureMarks | null {
  const share = (beat: number) => (beat - measureStart) / duration;
  const from = a === null ? null : share(a);
  const to = b === null ? null : share(b);
  const hasA = from !== null && from > -BEAT_EPSILON && from < 1 - BEAT_EPSILON;
  // B on a bar line is the end of the measure before it.
  const hasB = to !== null && to > BEAT_EPSILON && to < 1 + BEAT_EPSILON;
  const loops = from !== null && to !== null && from < 1 - BEAT_EPSILON && to > BEAT_EPSILON;
  return hasA || loops
    ? {
        a: hasA ? Math.max(0, from) : null,
        b: hasB ? Math.min(1, to) : null,
        loop: loops ? { from: Math.max(0, from), to: Math.min(1, to) } : null,
      }
    : null;
}

function nearerToEnd(span: { startBeat: number; endBeat: number }, beat: number) {
  return span.endBeat - beat < beat - span.startBeat;
}
