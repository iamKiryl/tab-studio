import { describe, expect, it } from "vitest";
import { demoSong } from "../../data/demoSong";
import type { Song, Track } from "../../types/song";
import { getActiveEventIds, getActiveFrettedNotes, getNextFrettedNotes } from "./noteSelectors";

describe("note selectors", () => {
  it("reuses active-note results until the sounding events change", () => {
    const track = demoSong.tracks[0];
    const firstNotes = getActiveFrettedNotes(demoSong, track, 0.1);
    const firstEventIds = getActiveEventIds(demoSong, track, 0.1);
    const nextNotes = getActiveFrettedNotes(demoSong, track, 0.2);
    const nextEventIds = getActiveEventIds(demoSong, track, 0.2);

    expect(firstNotes).toBe(nextNotes);
    expect(firstEventIds).toBe(nextEventIds);
    expect(firstNotes).toHaveLength(3);
  });

  it("returns a new result when playback reaches another event", () => {
    const track = demoSong.tracks[0];

    expect(getActiveFrettedNotes(demoSong, track, 0.2)).not.toBe(
      getActiveFrettedNotes(demoSong, track, 2.2),
    );
  });
});

/** 4/4 measures of one track; each is a list of [beat, string, fret] on a standard guitar. */
function songOf(...measures: Array<Array<[beat: number, string: number, fret: number]>>): { song: Song; track: Track } {
  const track: Track = {
    id: "guitar",
    name: "Guitar",
    instrument: "guitar",
    tuning: ["E2", "A2", "D3", "G3", "B3", "E4"],
    color: "#000",
    muted: false,
    solo: false,
    measures: measures.map((notes, index) => ({
      number: index + 1,
      events: notes.map(([startBeat, stringNumber, fret], note) => ({
        id: `${index}-${note}`,
        type: "fretted",
        startBeat,
        durationBeats: 1,
        velocity: 1,
        notes: [{ stringNumber, fret }],
      })),
    })),
  };
  const timeSignature = { beatsPerMeasure: 4, beatUnit: 4 };
  return { song: { id: "s", title: "", artist: "", tempo: 120, timeSignature, tracks: [track], sections: [] }, track };
}

describe("the next notes", () => {
  const { song, track } = songOf(
    [[0, 1, 0], [2, 1, 3], [2, 2, 2]],
    [[0, 2, 5]],
    [[1, 3, 7]],
  );
  const next = (beat: number, ...rest: [ahead?: number[] | null, loop?: { startBeat: number; endBeat: number }]) =>
    getNextFrettedNotes(song, track, beat, ...rest).map((note) => note.fret);

  it("are the whole next chord, not the playing note", () => {
    expect(next(0)).toEqual([3, 2]);
    expect(getNextFrettedNotes(song, track, 0).map((note) => note.noteName)).toEqual(["G", "B"]);
    // From just before a note it already counts as playing, so the next one is after it.
    expect(next(1.98)).toEqual([5]);
  });

  it("are looked for over the bar line, and end with the song", () => {
    expect(next(4.5)).toEqual([7]);
    expect(next(9.5)).toEqual([]);
  });

  it("follow the order the measures are played in", () => {
    expect(next(4.5, [1, 2])).toEqual([0]);
  });

  it("start over at the end of a loop", () => {
    expect(next(2.5, null, { startBeat: 0, endBeat: 4 })).toEqual([0]);
    expect(next(4.5, null, { startBeat: 0, endBeat: 8 })).toEqual([0]);
    expect(next(2.5, null, { startBeat: 0, endBeat: 8 })).toEqual([5]);
    // Outside the loop nothing changes.
    expect(next(4.5, null, { startBeat: 0, endBeat: 4 })).toEqual([7]);
  });

  it("are not announced across a long rest", () => {
    const rest = songOf([[0, 1, 0]], [], [], [[0, 1, 5]]);
    expect(getNextFrettedNotes(rest.song, rest.track, 0)).toEqual([]);
    expect(getNextFrettedNotes(rest.song, rest.track, 5)).toHaveLength(1);
  });
});
