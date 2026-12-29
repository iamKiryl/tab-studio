import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import repeatTempoFixture from "../../../test-fixtures/repeat-tempo.musicxml?raw";
import { measureStartBeat, tempoAtBeat } from "../../utils/musicTime";
import { convertAlphaTabScore } from "../song-import/importSongFile";
import { playbackOrderFromTickLookup } from "./playbackOrder";
import { stateWrittenTempos } from "./writtenTempos";

/** The measures of a score as they are played, each with the tempos it sounds at. */
function load(source: string) {
  const { ScoreLoader } = alphaTab.importer;
  const score = source.startsWith("<") ? ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(source)) : ScoreLoader.loadAlphaTex(source);
  const song = convertAlphaTabScore(score, "test.gp");
  stateWrittenTempos(score, () => new alphaTab.model.Automation());
  const file = new alphaTab.midi.MidiFile();
  const generator = new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), new alphaTab.midi.AlphaSynthMidiFileHandler(file));
  generator.generate();
  return { score, song, order: playbackOrderFromTickLookup(generator.tickLookup, file.division)! };
}

describe("the tempo of a measure played again", () => {
  it("is the one written for it, whatever the repeat has changed since", () => {
    const { order } = load(repeatTempoFixture);
    expect(order.measures.map(({ measureNumber, tempos }) => [measureNumber, tempos.map(({ bpm }) => bpm)])).toEqual([
      [1, [100]],
      [2, [100]],
      [3, [150]],
      [2, [100]],
      [3, [150]],
      [4, [150]],
    ]);
  });

  it.each([
    ["a tempo that changes inside a repeat", repeatTempoFixture],
    ["one that changes in the middle of a measure", String.raw`\tempo 90 . :4 0.6*4 | \ro 2.6*2 {tempo 60} 2.6 {tempo 180} 2.6 | \rc 3 3.6*4 | 5.6*4`],
    ["one that changes in the measure the repeat starts with", String.raw`\tempo 90 . :4 0.6*4 | \ro 2.6*2 {tempo 60} 2.6*2 | \rc 2 3.6*4 | 5.6*4`],
    ["a jump back past a change", String.raw`\tempo 90 . \jump Segno :4 0.6*4 | \jump DaCoda :4 1.6*4 | \tempo 140 \jump DalSegnoAlCoda :4 2.6*4 | \jump Coda :4 3.6*4`],
    ["a score that states no tempo", String.raw`. \ro :4 0.6*4 | \tempo 80 \rc 2 :4 2.6*4`],
  ])("is the one the app shows there: %s", (_, source) => {
    const { song, order } = load(source);
    expect(order.measures.length).toBeGreaterThan(song.tracks[0].measures.length);
    for (const { measureNumber, tempos } of order.measures) {
      const start = measureStartBeat(song, measureNumber);
      expect(tempos).toEqual(tempos.map(({ beat }) => ({ beat, bpm: tempoAtBeat(song, start + beat) })));
    }
  });

  it("leaves the tempo changes of the song as they are", () => {
    const { score, song } = load(repeatTempoFixture);
    const again = convertAlphaTabScore(score, "test.gp");
    for (const beat of [0, 3.9, 4, 7.9, 8, 15]) {
      expect(tempoAtBeat(again, beat)).toBe(tempoAtBeat(song, beat));
    }
  });
});
