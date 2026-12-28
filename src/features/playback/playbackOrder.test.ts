import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import repeatsFixture from "../../../test-fixtures/repeats.musicxml?raw";
import { convertAlphaTabScore } from "../song-import/importSongFile";
import {
  measuresFrom,
  performanceToScoreBeat,
  playbackOrderFromTickLookup,
  scoreRangeToPerformance,
  scoreToLoopPerformanceBeat,
  scoreToPerformanceBeat,
} from "./playbackOrder";

function load(tex: string) {
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex);
  const file = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file);
  const generator = new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), handler);
  generator.generate();
  const order = playbackOrderFromTickLookup(generator.tickLookup, file.division);
  if (!order) {
    throw new Error("no playback order");
  }
  return { song: convertAlphaTabScore(score, "test.gp"), order };
}

// Four 4/4 measures; measures 2-3 are repeated once.
const REPEAT = String.raw`. :4 0.6*4 | \ro :4 2.6*4 | \rc 2 :4 3.6*4 | :4 5.6*4`;
// Measure 1 is repeated with a first ending (measure 2) and a second ending (measure 3).
const VOLTAS = String.raw`. \ro :4 0.6*4 | \ae 1 :4 2.6*4 | \ae 2 \rc 2 :4 3.6*4 | :4 5.6*4`;
// Nested repeats: 2 repeats inside 1-3, which is played twice.
const NESTED = String.raw`. \ro :4 0.6*4 | \ro \rc 2 :4 2.6*4 | \rc 2 :4 3.6*4 | :4 5.6*4`;

describe("playback order", () => {
  it("unrolls a simple repeat like the synthesizer", () => {
    const { order } = load(REPEAT);
    expect(order.measures.map((played) => played.measureNumber)).toEqual([1, 2, 3, 2, 3, 4]);
    expect(order.totalBeats).toBe(24);
  });

  it("plays first and second endings in turn", () => {
    const { order } = load(VOLTAS);
    expect(order.measures.map((played) => played.measureNumber)).toEqual([1, 2, 1, 3, 4]);
  });

  it("unrolls nested repeats", () => {
    const { order } = load(NESTED);
    expect(order.measures.map((played) => played.measureNumber)).toEqual([1, 2, 2, 3, 1, 2, 2, 3, 4]);
  });

  it("tells what is played next in each pass of a repeat", () => {
    const { song, order } = load(REPEAT);
    // Measure 3 starts at score beat 8: heard at 8 in the first pass, at 16 in the second.
    const from = (near: number) =>
      measuresFrom(order, scoreToPerformanceBeat(song, order, 11, near)).map((played) => played.measureNumber);
    expect(from(11.1)).toEqual([3, 2, 3, 4]);
    expect(from(19.1)).toEqual([3, 4]);
  });

  it("moves the cursor back to the repeat start on the second pass", () => {
    const { song, order } = load(REPEAT);
    expect(performanceToScoreBeat(song, order, 11.5)).toBe(11.5); // measure 3, first pass
    expect(performanceToScoreBeat(song, order, 12.5)).toBe(4.5); // measure 2, second pass
    expect(performanceToScoreBeat(song, order, 20)).toBe(12); // measure 4
    expect(performanceToScoreBeat(song, order, 24)).toBe(16); // song end
  });

  it("seeks to the pass of a repeated measure closest to the current position", () => {
    const { song, order } = load(REPEAT);
    expect(scoreToPerformanceBeat(song, order, 5, 0)).toBe(5);
    expect(scoreToPerformanceBeat(song, order, 5, 17)).toBe(13);
    expect(scoreToPerformanceBeat(song, order, 12, 2)).toBe(20); // measure 4 is played once
    expect(scoreToPerformanceBeat(song, order, 16, 0)).toBe(24);
  });

  it("starts from the first pass at the song start, wherever playback was", () => {
    const { song, order } = load(VOLTAS);
    expect(scoreToPerformanceBeat(song, order, 0, 18)).toBe(0);
    expect(scoreToPerformanceBeat(song, order, 1, 18)).toBe(9); // measure 1, second pass
  });

  it("skips to the next played measure when a measure is never played", () => {
    const { song } = load(REPEAT);
    const order = {
      measures: [
        { measureNumber: 1, startBeat: 0, endBeat: 4, tempos: [{ beat: 0, bpm: 120 }] },
        { measureNumber: 3, startBeat: 4, endBeat: 8, tempos: [{ beat: 0, bpm: 120 }] },
      ],
      totalBeats: 8,
    };
    expect(scoreToPerformanceBeat(song, order, 5)).toBe(4);
  });

  it("loops a measure inside a repeat on the pass being played", () => {
    const { song, order } = load(REPEAT);
    expect(scoreRangeToPerformance(song, order, { startBeat: 4, endBeat: 8 }, 14)).toEqual({
      startBeat: 12,
      endBeat: 16,
    });
  });

  it("loops in a pass that goes straight on from the start to the end", () => {
    const { song, order } = load(REPEAT);
    // Measures 2-3 from the first pass end after measure 3 of the first pass.
    expect(scoreRangeToPerformance(song, order, { startBeat: 4, endBeat: 12 }, 0)).toEqual({
      startBeat: 4,
      endBeat: 12,
    });
    // Only the second pass goes from measure 3 on to 4: the first goes back to 2.
    expect(scoreRangeToPerformance(song, order, { startBeat: 8, endBeat: 16 }, 0)).toEqual({
      startBeat: 16,
      endBeat: 24,
    });
    // The same inside measures: from beat 2 of measure 3 to beat 3 of measure 4.
    expect(scoreRangeToPerformance(song, order, { startBeat: 9, endBeat: 15 }, 0)).toEqual({
      startBeat: 17,
      endBeat: 23,
    });
  });

  it("skips the first ending, and goes round with the repeat only when there is no other way", () => {
    const { song, order } = load(VOLTAS);
    // Played as 1 2 1 3 4: from 1 to 3 is straight in the second pass.
    expect(scoreRangeToPerformance(song, order, { startBeat: 0, endBeat: 12 }, 0)).toEqual({
      startBeat: 8,
      endBeat: 16,
    });
    // From the first ending to the second there is always measure 1 in between.
    expect(scoreRangeToPerformance(song, order, { startBeat: 4, endBeat: 12 }, 0)).toEqual({
      startBeat: 4,
      endBeat: 16,
    });
  });

  it("in a loop, goes only to what the loop plays", () => {
    const { song, order } = load(VOLTAS);
    // Played as 1 2 1 3 4, the loop from 1 to 3 is the second pass: 1 3.
    const loop = scoreRangeToPerformance(song, order, { startBeat: 0, endBeat: 12 }, 0);
    const go = (scoreBeat: number, near = loop.startBeat) => scoreToLoopPerformanceBeat(song, order, scoreBeat, loop, near);
    // The start of the song too, wherever playback was.
    expect([go(0), go(0, 0), go(2, 0), go(9)]).toEqual([8, 8, 10, 13]);
    // The first ending is passed over: on to the second.
    expect([go(4), go(6.5)]).toEqual([12, 12]);
    // Outside the loop.
    expect([go(12), go(15), go(16)]).toEqual([null, null, null]);
  });

  it("in a loop between beats, tells what is outside it in its first and last measures", () => {
    const { song, order } = load(REPEAT);
    // From beat 3 of measure 2 to beat 3 of measure 3, in the second time round: 1 2 3 2 3 4.
    const loop = scoreRangeToPerformance(song, order, { startBeat: 6, endBeat: 10 }, 14);
    expect(loop).toEqual({ startBeat: 14, endBeat: 18 });
    const go = (scoreBeat: number) => scoreToLoopPerformanceBeat(song, order, scoreBeat, loop, 0);
    expect([go(4), go(5.9), go(6), go(8), go(9.9), go(10), go(11)]).toEqual([null, null, 14, 16, 17.9, null, null]);
  });

  it("is the identity for a score without repeats", () => {
    const { song, order } = load(String.raw`. :4 0.6*4 | :4 2.6*4 | :4 3.6*4`);
    for (const beat of [0, 3.25, 4, 7.9, 11]) {
      expect(performanceToScoreBeat(song, order, beat)).toBeCloseTo(beat);
      expect(scoreToPerformanceBeat(song, order, beat, 0)).toBeCloseTo(beat);
    }
  });
});

describe("repeats fixture", () => {
  it("plays test-fixtures/repeats.musicxml as 1 2 1 3 4 4 4 5", () => {
    const bytes = new TextEncoder().encode(repeatsFixture);
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
    const file = new alphaTab.midi.MidiFile();
    const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file);
    const generator = new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), handler);
    generator.generate();
    const order = playbackOrderFromTickLookup(generator.tickLookup, file.division);
    expect(order?.measures.map((played) => played.measureNumber)).toEqual([1, 2, 1, 3, 4, 4, 4, 5]);
  });
});
