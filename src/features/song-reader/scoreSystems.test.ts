import { describe, expect, it } from "vitest";
import type { Measure } from "../../types/song";
import {
  chunkMeasureSystems,
  getSystemIndexForMeasure,
  measureColumnGridTrack,
  measureColumnMinWidth,
  scoreSystemMinWidth,
} from "./scoreSystems";

const measures: Measure[] = Array.from({ length: 129 }, (_, index) => ({
  number: index + 1,
  events: [],
}));

describe("score systems", () => {
  it("chunks the full song without dropping its final partial system", () => {
    const systems = chunkMeasureSystems(measures);

    expect(systems).toHaveLength(33);
    expect(systems[0].map((measure) => measure.number)).toEqual([1, 2, 3, 4]);
    expect(systems.at(-1)?.map((measure) => measure.number)).toEqual([129]);
  });

  it("finds the system that owns a measure", () => {
    const systems = chunkMeasureSystems(measures);
    expect(getSystemIndexForMeasure(systems, 1)).toBe(0);
    expect(getSystemIndexForMeasure(systems, 4)).toBe(0);
    expect(getSystemIndexForMeasure(systems, 65)).toBe(16);
    expect(getSystemIndexForMeasure(systems, 129)).toBe(32);
    expect(getSystemIndexForMeasure(systems, 500)).toBe(32);
    expect(getSystemIndexForMeasure([], 1)).toBe(0);
  });

  it("puts in a system only the measures that fit", () => {
    const withBeats = (number: number, count: number): Measure => ({
      number,
      events: [],
      rhythm: Array.from({ length: count }, (_, index) => ({ startBeat: index / 8, writtenBeat: index / 8, value: 32, dots: 0, rest: true })),
    });
    // 116, 116, 248, 116, 360 and 116 px wide; 38 px of string names.
    const song = [withBeats(1, 1), withBeats(2, 1), withBeats(3, 16), withBeats(4, 1), withBeats(5, 32), withBeats(6, 1)];
    const numbers = (width: number) =>
      chunkMeasureSystems(song, 4, width).map((system) => system.map((measure) => measure.number));

    expect(numbers(634)).toEqual([[1, 2, 3, 4], [5, 6]]);
    expect(numbers(633)).toEqual([[1, 2, 3], [4, 5, 6]]);
    // A phone; the 398 px of measure 5 do not fit, so it is alone.
    expect(numbers(320)).toEqual([[1, 2], [3], [4], [5], [6]]);
    for (const system of chunkMeasureSystems(song, 4, 420)) {
      expect(scoreSystemMinWidth(system)).toBeLessThanOrEqual(420);
    }
  });

  it("widens rhythmically dense measures while keeping sparse systems compact", () => {
    const denseMeasure: Measure = {
      number: 1,
      events: Array.from({ length: 16 }, (_, index) => ({
        id: `event-${index}`,
        type: "fretted" as const,
        startBeat: index / 4,
        durationBeats: 0.25,
        velocity: 0.8,
        notes: [{ stringNumber: 1, fret: 0 }],
      })),
    };

    expect(measureColumnMinWidth(measures[0])).toBe(116);
    expect(measureColumnMinWidth(denseMeasure)).toBe(248);
    expect(measureColumnGridTrack(measures[0])).toBe("minmax(116px, 1.00fr)");
    expect(measureColumnGridTrack(denseMeasure)).toBe("minmax(248px, 2.14fr)");
    expect(scoreSystemMinWidth([denseMeasure, ...measures.slice(0, 3)])).toBe(634);
  });

  it("leaves room for rests", () => {
    const rests: Measure = {
      number: 1,
      events: [],
      rhythm: Array.from({ length: 16 }, (_, index) => ({
        startBeat: index / 4,
        writtenBeat: index / 4,
        value: 16,
        dots: 0,
        rest: true,
      })),
    };
    expect(measureColumnMinWidth(rests)).toBe(248);
  });
});
