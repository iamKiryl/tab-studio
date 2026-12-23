import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { demoSong } from "../../data/demoSong";
import type { FrettedNoteEvent, RhythmBeat, Technique, TimeSignature } from "../../types/song";
import { convertAlphaTabScore } from "../song-import/importSongFile";
import { layoutRhythm, measureRhythm, techniqueMarks } from "./rhythm";

const FOUR_FOUR: TimeSignature = { beatsPerMeasure: 4, beatUnit: 4 };

function measuresOf(tex: string) {
  return convertAlphaTabScore(alphaTab.importer.ScoreLoader.loadAlphaTex(tex), "test.gp").tracks[0].measures;
}

/** "4." is a dotted quarter, "r8" an eighth rest, "8t3" an eighth of a triplet. */
function text(beats: RhythmBeat[]) {
  return beats
    .map((beat) => `${beat.rest ? "r" : ""}${beat.value}${".".repeat(beat.dots)}${beat.tuplet ? `t${beat.tuplet.number}` : ""}`)
    .join(" ");
}

function beamsOf(tex: string, signature = FOUR_FOUR) {
  const [measure] = measuresOf(tex);
  return layoutRhythm(measureRhythm(measure, 4), signature)
    .beams.filter((beam) => beam.level === 1)
    .map((beam) => [beam.from, beam.to]);
}

describe("the rhythm of an imported score", () => {
  it("is kept as written: values, dots, rests, tuplets", () => {
    const measures = measuresOf(
      String.raw`. :4 0.6 {d} :8 0.6 r.4 :16 0.6 0.6 r.8 | :8 {tu 3} 0.6 r 0.6 :4 0.6 :2 0.6 | :1 0.6 | r.1`,
    );
    expect(measures.map((measure) => text(measure.rhythm!))).toEqual([
      "4. 8 r4 16 16 r8",
      "8t3 r8t3 8t3 4 2",
      "1",
      "r1",
    ]);
    expect(measures[3].rhythm![0].wholeMeasure).toBe(true);
    // The events, and with them playback, stay notes only.
    expect(measures[0].events).toHaveLength(4);
  });

  it("leaves out grace notes, which have no time of their own", () => {
    const [measure] = measuresOf(String.raw`. :4 2.3 {gr} 4.3 4.3 4.3 4.3`);
    expect(text(measure.rhythm!)).toBe("4 4 4 4");
  });

  it("groups beams by the written beat, also with a triplet feel", () => {
    expect(beamsOf(String.raw`\tf triplet8th . :8 0.6 * 8`)).toHaveLength(4);
  });
});

describe("beams", () => {
  it("join notes within a beat, and stop at rests and longer notes", () => {
    expect(beamsOf(String.raw`. :8 0.6 0.6 0.6 r 0.6 0.6 :4 0.6`)).toEqual([[0, 0.5], [2, 2.5]]);
  });

  it("follow the time signature", () => {
    expect(beamsOf(String.raw`\ts (6 8) . :8 0.6 * 6`, { beatsPerMeasure: 6, beatUnit: 8 })).toEqual([[0, 1], [1.5, 2.5]]);
    expect(beamsOf(String.raw`\ts (7 8) . :8 0.6 * 7`, { beatsPerMeasure: 7, beatUnit: 8 })).toEqual([[0, 0.5], [1, 1.5], [2, 3]]);
    expect(beamsOf(String.raw`\ts (5 8) . :8 0.6 * 5`, { beatsPerMeasure: 5, beatUnit: 8 })).toEqual([[0, 0.5], [1, 2]]);
    expect(beamsOf(String.raw`\ts (2 2) . :8 0.6 * 8`, { beatsPerMeasure: 2, beatUnit: 2 })).toEqual([[0, 1.5], [2, 3.5]]);
  });

  it("point a lone sixteenth at the note it goes with", () => {
    const [measure] = measuresOf(String.raw`. :8 0.6 {d} :16 0.6 0.6 :8 0.6 {d} :2 0.6`);
    const { beams } = layoutRhythm(measure.rhythm!, FOUR_FOUR);
    expect(beams.filter((beam) => beam.level === 2)).toEqual([
      { level: 2, from: 0.75, to: 0.75, stub: "left" },
      { level: 2, from: 1, to: 1, stub: "right" },
    ]);
  });
});

describe("tuplets", () => {
  it("get a bracket only where no beam joins them", () => {
    const [measure] = measuresOf(String.raw`. :8 {tu 3} 0.6 0.6 0.6 :4 0.6 :4 {tu 3} 0.6 0.6 0.6`);
    const { tuplets } = layoutRhythm(measure.rhythm!, FOUR_FOUR);
    expect(tuplets.map(({ number, from, bracket }) => ({ number, from, bracket }))).toEqual([
      { number: 3, from: 0, bracket: false },
      { number: 3, from: 2, bracket: true },
    ]);
  });
});

describe("the rhythm of a song without a score", () => {
  it("is worked out from its events, with rests between", () => {
    const measures = demoSong.tracks[0].measures;
    // Two chords held for 1.75 beats; then short palm-muted notes on the beat.
    expect(text(measureRhythm(measures[0], 4))).toBe("2 2");
    expect(text(measureRhythm(measures[4], 4))).toBe("8 r8 8 r8 8 r8 8. r16");
    expect(text(measureRhythm({ number: 1, events: [] }, 4))).toBe("r1");
  });

  it("fills every measure of the demo exactly", () => {
    for (const track of demoSong.tracks.filter((candidate) => candidate.tuning)) {
      for (const measure of track.measures) {
        const rhythm = measureRhythm(measure, 4);
        const length = rhythm.reduce((total, beat) => total + (4 / beat.value) * (beat.dots ? 1.5 : 1), 0);
        expect(length, `${track.name} m${measure.number}`).toBeCloseTo(4);
      }
    }
  });
});

describe("technique marks", () => {
  const event = (startBeat: number, technique?: Technique): FrettedNoteEvent => ({
    id: String(startBeat),
    type: "fretted",
    startBeat,
    durationBeats: 0.5,
    velocity: 1,
    technique,
    notes: [{ stringNumber: 1, fret: 0 }],
  });

  it("join palm-muted notes in a row, and mark every other technique at its note", () => {
    const marks = techniqueMarks([
      event(0, "palm-mute"),
      event(0.5, "palm-mute"),
      event(1),
      event(1.5, "palm-mute"),
      event(2, "hammer-on"),
      event(2.5, "hammer-on"),
    ]);
    expect(marks.map(({ text, from, to }) => [text, from, to])).toEqual([
      ["P.M.", 0, 0.5],
      ["P.M.", 1.5, 1.5],
      ["H", 2, 2],
      ["H", 2.5, 2.5],
    ]);
  });
});
