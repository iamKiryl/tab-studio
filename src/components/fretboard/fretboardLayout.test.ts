import { describe, expect, it } from "vitest";
import { fretCenter, FRETS, fretMarkerPositions } from "./fretboardLayout";

const fretsWith = (dots: number) => FRETS.filter((fret) => fretMarkerPositions(fret, 6).length === dots);

describe("fret markers", () => {
  it("are on the usual frets: one dot, and two at the octaves", () => {
    expect(fretsWith(1)).toEqual([3, 5, 7, 9, 15, 17, 19, 21]);
    expect(fretsWith(2)).toEqual([12, 24]);
  });

  it("sit between the strings of a guitar and a bass", () => {
    expect(fretMarkerPositions(5, 6)).toEqual([2.5]);
    expect(fretMarkerPositions(12, 6)).toEqual([1.5, 3.5]);
    expect(fretMarkerPositions(5, 4)).toEqual([1.5]);
    expect(fretMarkerPositions(12, 4)).toEqual([0.5, 2.5]);
    expect(fretMarkerPositions(12, 8)).toEqual([1.5, 5.5]);
  });

  it("stay in the middle of a neck with an odd number of strings", () => {
    expect(fretMarkerPositions(5, 5)).toEqual([2]);
    expect(fretMarkerPositions(12, 5)).toEqual([0.5, 3.5]);
    expect(fretMarkerPositions(12, 7)).toEqual([1.5, 4.5]);
  });

  it("never leave the neck", () => {
    expect(fretMarkerPositions(12, 0)).toEqual([]);
    for (let strings = 1; strings <= 10; strings += 1) {
      for (const position of fretMarkerPositions(12, strings)) {
        expect(position).toBeGreaterThanOrEqual(0);
        expect(position).toBeLessThanOrEqual(strings - 1);
      }
    }
  });
});

describe("fret positions", () => {
  it("share the width left after the string names", () => {
    expect(fretCenter(0, 1044, 44)).toBe(64);
    expect(fretCenter(24, 1044, 44)).toBe(1024);
  });
});
