import { describe, expect, it } from "vitest";
import type { Song } from "../types/song";
import {
  beatToMeasureNumber,
  beatsToSeconds,
  getEventsAtBeat,
  getEventsStartingBetween,
  measureDurationBeats,
  measureEndBeat,
  measureStartBeat,
  secondsToBeats,
  songTotalBeats,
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

  it("maps cumulative beats to the correct measure", () => {
    expect(measureStartBeat(variableMeterSong, 2)).toBe(4);
    expect(measureEndBeat(variableMeterSong, 2)).toBe(7);
    expect(measureStartBeat(variableMeterSong, 3)).toBe(7);
    expect(beatToMeasureNumber(variableMeterSong, 6.99)).toBe(2);
    expect(beatToMeasureNumber(variableMeterSong, 7)).toBe(3);
  });

  it("round-trips beats and seconds at practice speed", () => {
    const seconds = beatsToSeconds(variableMeterSong, 8, 0.75);
    expect(secondsToBeats(variableMeterSong, seconds, 0.75)).toBeCloseTo(8);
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
