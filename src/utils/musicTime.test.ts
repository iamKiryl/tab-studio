import { describe, expect, it } from "vitest";
import type { Song } from "../types/song";
import {
  advanceBeatBySeconds,
  beatSpanAt,
  beatSpanToSeconds,
  beatToMeasureNumber,
  beatToSeconds,
  formatBeatInMeasure,
  getEventsAtBeat,
  getEventsStartingBetween,
  measureDurationBeats,
  measureEndBeat,
  measureStartBeat,
  neighbourNoteBeat,
  secondsToBeat,
  songTotalBeats,
  tempoAtBeat,
} from "./musicTime";

const variableMeterSong: Song = {
  id: "time-test",
  title: "Time Test",
  artist: "Test",
  tempo: 120,
  timeSignature: { beatsPerMeasure: 4, beatUnit: 4 },
  sections: [{ id: "song", name: "Song", startMeasure: 1, endMeasure: 3, color: "#000000" }],
  tracks: [
    {
      id: "track",
      name: "Track",
      instrument: "guitar",
      tuning: ["E2", "A2", "D3", "G3", "B3", "E4"],
      color: "#000000",
      muted: false,
      solo: false,
      measures: [
        { number: 1, timeSignature: { beatsPerMeasure: 4, beatUnit: 4 }, events: [] },
        { number: 2, timeSignature: { beatsPerMeasure: 3, beatUnit: 4 }, events: [] },
        { number: 3, timeSignature: { beatsPerMeasure: 6, beatUnit: 8 }, events: [] },
      ],
    },
  ],
};

describe("music time conversions", () => {
  it("uses each measure's own time signature", () => {
    expect(measureDurationBeats(variableMeterSong, 1)).toBe(4);
    expect(measureDurationBeats(variableMeterSong, 2)).toBe(3);
    expect(measureDurationBeats(variableMeterSong, 3)).toBe(3);
    expect(songTotalBeats(variableMeterSong)).toBe(10);
  });

  it("finds the beat that holds a position, in the measure's own unit", () => {
    expect(beatSpanAt(variableMeterSong, 2.5)).toEqual({ startBeat: 2, endBeat: 3 });
    expect(beatSpanAt(variableMeterSong, 3)).toEqual({ startBeat: 3, endBeat: 4 });
    expect(beatSpanAt(variableMeterSong, 4)).toEqual({ startBeat: 4, endBeat: 5 });
    // 6/8 counts eighths.
    expect(beatSpanAt(variableMeterSong, 7.7)).toEqual({ startBeat: 7.5, endBeat: 8 });
    // The end of the song is still its last beat.
    expect(beatSpanAt(variableMeterSong, 10)).toEqual({ startBeat: 9.5, endBeat: 10 });
  });

  it("maps cumulative beats to the correct measure", () => {
    expect(measureStartBeat(variableMeterSong, 2)).toBe(4);
    expect(measureEndBeat(variableMeterSong, 2)).toBe(7);
    expect(measureStartBeat(variableMeterSong, 3)).toBe(7);
    expect(beatToMeasureNumber(variableMeterSong, 6.99)).toBe(2);
    expect(beatToMeasureNumber(variableMeterSong, 7)).toBe(3);
  });

  it("round-trips beats and seconds at practice speed", () => {
    const seconds = beatToSeconds(variableMeterSong, 8, 0.75);
    expect(seconds).toBeCloseTo((8 * 0.5) / 0.75);
    expect(secondsToBeat(variableMeterSong, seconds, 0.75)).toBeCloseTo(8);
  });

  it("always has one playing event across a bar line between back-to-back notes", () => {
    const note = (id: string, startBeat: number) => ({
      id,
      type: "fretted" as const,
      startBeat,
      durationBeats: 1,
      velocity: 0.8,
      notes: [{ stringNumber: 5, fret: 0 }],
    });
    const base = variableMeterSong.tracks[0];
    const song = {
      ...variableMeterSong,
      id: "bar-line-test",
      tracks: [
        {
          ...base,
          measures: [
            { ...base.measures[0], events: [note("last", 3)] },
            { ...base.measures[1], events: [note("next", 0)] },
            base.measures[2],
          ],
        },
      ],
    };
    const gaps: number[] = [];
    for (let beat = 3.2; beat < 4.8; beat += 0.005) {
      if (getEventsAtBeat(song, song.tracks[0], beat).length !== 1) {
        gaps.push(Number(beat.toFixed(3)));
      }
    }
    expect(gaps).toEqual([]);
  });

  it("reads events only from the measures touched by a beat range", () => {
    const firstEvent = {
      id: "first",
      type: "fretted" as const,
      startBeat: 3.5,
      durationBeats: 1,
      velocity: 0.8,
      notes: [{ stringNumber: 1, fret: 3 }],
    };
    const secondEvent = {
      id: "second",
      type: "fretted" as const,
      startBeat: 0.5,
      durationBeats: 0.5,
      velocity: 0.8,
      notes: [{ stringNumber: 1, fret: 5 }],
    };
    const downbeatEvent = {
      id: "downbeat",
      type: "fretted" as const,
      startBeat: 0,
      durationBeats: 0.5,
      velocity: 0.8,
      notes: [{ stringNumber: 1, fret: 0 }],
    };
    const song = {
      ...variableMeterSong,
      id: "event-range-test",
      tracks: [
        {
          ...variableMeterSong.tracks[0],
          measures: [
            { ...variableMeterSong.tracks[0].measures[0], events: [downbeatEvent, firstEvent] },
            { ...variableMeterSong.tracks[0].measures[1], events: [secondEvent] },
            variableMeterSong.tracks[0].measures[2],
          ],
        },
      ],
    };
    const track = song.tracks[0];

    expect(getEventsAtBeat(song, track, 4.25).map(({ event }) => event.id)).toEqual(["first"]);
    expect(getEventsStartingBetween(song, track, 3.8, 4.6).map(({ event }) => event.id)).toEqual([
      "second",
    ]);
    expect(getEventsStartingBetween(song, track, -0.001, 0).map(({ event }) => event.id)).toEqual([
      "downbeat",
    ]);
  });
});

describe("tempo map", () => {
  // 120 BPM, then 60 BPM from the middle of measure 1 (beat 2), then 90 BPM at measure 3.
  const tempoChangeSong: Song = {
    ...variableMeterSong,
    id: "tempo-test",
    tempoChanges: [
      { beat: 7, bpm: 90 },
      { beat: 2, bpm: 60 },
    ],
  };

  it("keeps a constant tempo when the song has no changes", () => {
    expect(tempoAtBeat(variableMeterSong, 9)).toBe(120);
    expect(beatToSeconds(variableMeterSong, 4)).toBeCloseTo(2);
  });

  it("switches tempo in the middle of a measure", () => {
    expect(tempoAtBeat(tempoChangeSong, 1.99)).toBe(120);
    expect(tempoAtBeat(tempoChangeSong, 2)).toBe(60);
    expect(tempoAtBeat(tempoChangeSong, 7)).toBe(90);
    expect(beatToSeconds(tempoChangeSong, 2)).toBeCloseTo(1);
    expect(beatToSeconds(tempoChangeSong, 4)).toBeCloseTo(3);
    expect(beatToSeconds(tempoChangeSong, 7)).toBeCloseTo(6);
    expect(beatToSeconds(tempoChangeSong, 10)).toBeCloseTo(8);
  });

  it("maps seconds back to beats across every change", () => {
    [0, 1.5, 2, 3.25, 7, 9.5].forEach((beat) => {
      expect(secondsToBeat(tempoChangeSong, beatToSeconds(tempoChangeSong, beat))).toBeCloseTo(beat);
    });
    expect(secondsToBeat(tempoChangeSong, 2)).toBeCloseTo(3);
  });

  it("scales the whole map by the practice speed", () => {
    expect(beatToSeconds(tempoChangeSong, 4, 0.5)).toBeCloseTo(6);
    expect(secondsToBeat(tempoChangeSong, 6, 0.5)).toBeCloseTo(4);
    expect(beatSpanToSeconds(tempoChangeSong, 1, 3, 0.5)).toBeCloseTo(3);
  });

  it("advances the playback position through a tempo change", () => {
    // 0.5 s takes beat 1 to beat 2 at 120 BPM, the remaining 1 s is one beat at 60 BPM.
    expect(advanceBeatBySeconds(tempoChangeSong, 1, 1.5)).toBeCloseTo(3);
  });

  it("lets a change at the start replace the initial tempo and ignores invalid entries", () => {
    const song: Song = {
      ...variableMeterSong,
      id: "tempo-edge-test",
      tempo: 100,
      tempoChanges: [
        { beat: 0, bpm: 120 },
        { beat: 4, bpm: 0 },
        { beat: 5, bpm: Number.NaN },
        { beat: 6, bpm: 120 },
      ],
    };

    expect(tempoAtBeat(song, 0)).toBe(120);
    expect(tempoAtBeat(song, 8)).toBe(120);
    expect(beatToSeconds(song, 8)).toBeCloseTo(4);
  });
});

describe("notes one by one", () => {
  const event = (id: string, startBeat: number) => ({
    id,
    type: "fretted" as const,
    startBeat,
    durationBeats: 1,
    velocity: 1,
    notes: [{ stringNumber: 1, fret: 3 }],
  });
  const song: Song = {
    ...variableMeterSong,
    tracks: [
      {
        ...variableMeterSong.tracks[0],
        measures: [
          { number: 1, events: [event("a", 0), event("b", 1.5), event("c", 1.5)] },
          { number: 2, events: [] },
          { number: 3, events: [event("d", 1)] },
        ],
      },
    ],
  };
  const track = song.tracks[0];
  const last = measureStartBeat(song, 3) + 1;

  it("goes to the next and the previous note, over empty measures", () => {
    expect(neighbourNoteBeat(song, track, 0, 1)).toBe(1.5);
    expect(neighbourNoteBeat(song, track, 1.5, 1)).toBe(last);
    expect(neighbourNoteBeat(song, track, last, -1)).toBe(1.5);
    expect(neighbourNoteBeat(song, track, 1.6, -1)).toBe(1.5);
  });

  it("stays at the first and the last note", () => {
    expect(neighbourNoteBeat(song, track, 0, -1)).toBeNull();
    expect(neighbourNoteBeat(song, track, last, 1)).toBeNull();
  });

  it("names a beat from 1, with two digits at most", () => {
    expect([0, 1.5, 1 / 3, 2.25].map(formatBeatInMeasure)).toEqual(["1", "2.5", "1.33", "3.25"]);
  });
});
