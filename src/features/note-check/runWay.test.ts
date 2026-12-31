import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import repeatTempoFixture from "../../../test-fixtures/repeat-tempo.musicxml?raw";
import repeatsFixture from "../../../test-fixtures/repeats.musicxml?raw";
import { measuresFrom, performanceToScoreBeat, playbackOrderFromTickLookup, straightOrder } from "../playback/playbackOrder";
import { stateWrittenTempos } from "../playback/writtenTempos";
import { convertAlphaTabScore } from "../song-import/importSongFile";
import { tabAttacks } from "./noteCheck";
import { RunWay } from "./runWay";

/** A score as the synthesizer plays it: its measures, and when each of its notes sounds. */
function load(source: string) {
  const { ScoreLoader } = alphaTab.importer;
  const score = source.startsWith("<") ? ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(source)) : ScoreLoader.loadAlphaTex(source);
  stateWrittenTempos(score, () => new alphaTab.model.Automation());
  const file = new alphaTab.midi.MidiFile();
  const generator = new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), new alphaTab.midi.AlphaSynthMidiFileHandler(file));
  generator.generate();
  const song = convertAlphaTabScore(score, "test.gp");
  let [tick, seconds, bpm] = [0, 0, 120];
  const sounding: Array<{ seconds: number; performanceBeat: number }> = [];
  for (const event of file.tracks.flatMap(({ events }) => events)) {
    seconds += ((event.tick - tick) / file.division) * (60 / bpm);
    tick = event.tick;
    if (event instanceof alphaTab.midi.TempoChangeEvent) {
      bpm = event.beatsPerMinute;
    } else if (event instanceof alphaTab.midi.NoteOnEvent) {
      sounding.push({ seconds, performanceBeat: event.tick / file.division });
    }
  }
  return { song, sounding, order: playbackOrderFromTickLookup(generator.tickLookup, file.division)! };
}

const wayFrom = ({ song, order }: ReturnType<typeof load>, performanceBeat: number, speed = 1) =>
  new RunWay(song, tabAttacks(song, song.tracks[0]), {
    scoreBeat: performanceToScoreBeat(song, order, performanceBeat),
    speed,
    measures: measuresFrom(order, performanceBeat),
  });
const rounded = (seconds: number) => Number(seconds.toFixed(4));

describe("the way of a run through the tab", () => {
  it("goes through repeats and alternate endings as they are played", () => {
    const score = load(repeatsFixture);
    const { attacks, seconds } = wayFrom(score, 0);
    // 1 2 1 3 4 4 4 5, four notes each at 120 BPM.
    expect(attacks.map(({ beat }) => beat / 4).filter((measure) => Number.isInteger(measure))).toEqual([0, 1, 0, 2, 3, 3, 3, 4]);
    expect(attacks.map(({ at }) => at)).toEqual(Array.from({ length: 32 }, (_, index) => index / 2));
    expect(seconds).toBe(16);
  });

  it.each([
    ["repeats and endings", repeatsFixture],
    ["a tempo that changes inside a repeat", repeatTempoFixture],
    ["one that changes in the middle of a measure", String.raw`\tempo 90 . :4 0.6*4 | \ro 2.6*2 {tempo 60} 2.6 {tempo 180} 2.6 | \rc 3 3.6*4 | 5.6*4`],
    ["a coda", String.raw`. \jump Segno :4 0.6*4 | \jump DaCoda :4 1.6*4 | \jump DalSegnoAlCoda :4 2.6*4 | \jump Coda :4 3.6*4`],
  ])("has every note when the synthesizer plays it: %s", (_, source) => {
    const score = load(source);
    expect(score.order.measures.length).toBeGreaterThan(score.song.tracks[0].measures.length);
    expect(wayFrom(score, 0).attacks.map(({ at }) => rounded(at))).toEqual(score.sounding.map(({ seconds }) => rounded(seconds)));
    // And from the middle of the second time round, at another speed.
    const middle = score.sounding[score.sounding.length - 7];
    expect(wayFrom(score, middle.performanceBeat, 0.75).attacks.map(({ at }) => rounded(at))).toEqual(
      score.sounding.slice(-7).map(({ seconds }) => rounded((seconds - middle.seconds) / 0.75)),
    );
  });

  it("knows what rings on from the note played before, not the one written before", () => {
    const { attacks } = wayFrom(load(repeatsFixture), 0);
    // Into measure 1 again from the first ending, and from there to the second.
    expect(attacks.map(({ before }) => before).filter((_, index) => index % 4 === 0)).toEqual([null, [45], [47], [45], [48], [50], [50], [50]]);
  });

  it("finds where a loop ends: the first time the run gets there", () => {
    const score = load(repeatsFixture);
    // Measure 1 ends after 2 s, measure 3 only when the second ending is over.
    expect([4, 8, 12, 20].map((beat) => wayFrom(score, 0).secondsToEnd(beat))).toEqual([2, 4, 8, 16]);
    expect(wayFrom(score, 8).secondsToEnd(12)).toBe(4);
    // The first ending is behind it.
    expect(wayFrom(score, 8).secondsToEnd(8)).toBeNull();
  });

  it("goes straight through a score as it is written", () => {
    const { song, sounding } = load(String.raw`\tempo 90 . :4 0.6*4 | 2.6*2 {tempo 60} 2.6 {tempo 180} 2.6 | 3.6*4`);
    const way = new RunWay(song, tabAttacks(song, song.tracks[0]), { scoreBeat: 0, speed: 1, measures: straightOrder(song).measures });
    expect(way.attacks.map(({ at }) => rounded(at))).toEqual(sounding.map(({ seconds }) => rounded(seconds)));
  });
});
