import { describe, expect, it } from "vitest";
import { demoSong } from "../../data/demoSong";
import { songTotalBeats } from "../../utils/musicTime";
import { canMarkLoopEnd, markLoopEnd, markLoopStart, marksInMeasure, NO_MARKS } from "./loopMarks";

// The demo is in 4/4 throughout.
const start = (beat: number, marks = NO_MARKS, playing = false) => markLoopStart(demoSong, marks, beat, playing);
const end = (marks: { a: number | null; b: number | null }, beat: number, playing = false) =>
  markLoopEnd(demoSong, marks, beat, playing);

describe("the marks of a loop", () => {
  it("take the whole beat the cursor stands on, the first and the last", () => {
    expect(start(5)).toEqual({ a: 5, b: null });
    expect(start(5.5)).toEqual({ a: 5, b: null });
    expect(end(start(5), 6)).toEqual({ a: 5, b: 7 });
    expect(end(start(5), 6.5)).toEqual({ a: 5, b: 7 });
    expect(end(start(5), 5)).toEqual({ a: 5, b: 6 });
  });

  it("go to the nearest beat while the song plays", () => {
    expect(start(4.9, NO_MARKS, true)).toEqual({ a: 5, b: null });
    expect(start(5.2, NO_MARKS, true)).toEqual({ a: 5, b: null });
    expect(end(start(5), 7.9, true)).toEqual({ a: 5, b: 8 });
    expect(end(start(5), 8.2, true)).toEqual({ a: 5, b: 8 });
    // Pressed right after A: a beat at least.
    expect(end(start(5), 5.1, true)).toEqual({ a: 5, b: 6 });
  });

  it("keep B after A", () => {
    const loop = end(start(5), 9);
    expect(start(7, loop)).toEqual({ a: 7, b: 10 });
    expect(start(12, loop)).toEqual({ a: 12, b: null });
    expect(end(loop, 3)).toBe(loop);
    expect(end(NO_MARKS, 3)).toBe(NO_MARKS);
    expect(canMarkLoopEnd(NO_MARKS, 3)).toBe(false);
    expect(canMarkLoopEnd(loop, 5)).toBe(true);
  });

  it("stay in the song at its very end", () => {
    const total = songTotalBeats(demoSong);
    expect(start(total)).toEqual({ a: total - 1, b: null });
    expect(start(total - 0.1, NO_MARKS, true)).toEqual({ a: total - 1, b: null });
    expect(end(start(total - 2), total)).toEqual({ a: total - 2, b: total });
  });

  it("are placed in the measures they are in", () => {
    const loop = { a: 5, b: 12 };
    expect(marksInMeasure(loop, 0, 4)).toBeNull();
    expect(marksInMeasure(loop, 4, 4)).toEqual({ a: 0.25, b: null, loop: { from: 0.25, to: 1 } });
    // B on a bar line belongs to the measure before it.
    expect(marksInMeasure(loop, 8, 4)).toEqual({ a: null, b: 1, loop: { from: 0, to: 1 } });
    expect(marksInMeasure(loop, 12, 4)).toBeNull();
    expect(marksInMeasure({ a: 4, b: null }, 4, 4)).toEqual({ a: 0, b: null, loop: null });
    expect(marksInMeasure({ a: 4, b: null }, 0, 4)).toBeNull();
  });
});
