import { describe, expect, it } from "vitest";
import type { Song, Track } from "../../types/song";
import { attackBeats, beatAtFrame, countHits, expectedNotes, judgePass, summarize, type Attempt } from "./noteCheck";

/** 120 BPM: a beat is 500 ms. */
const track: Track = {
  id: "melody",
  name: "Melody",
  instrument: "guitar",
  tuning: ["E2", "A2", "D3", "G3", "B3", "E4"],
  color: "#000",
  muted: false,
  solo: false,
  measures: [
    {
      number: 1,
      events: [
        { id: "a", type: "fretted", startBeat: 0, durationBeats: 1, velocity: 1, notes: [{ stringNumber: 1, fret: 0 }] },
        { id: "b", type: "fretted", startBeat: 1, durationBeats: 1, velocity: 1, notes: [{ stringNumber: 1, fret: 3 }] },
        { id: "c", type: "fretted", startBeat: 2, durationBeats: 1, velocity: 1, notes: [{ stringNumber: 2, fret: 0 }] },
        {
          id: "chord",
          type: "fretted",
          startBeat: 3,
          durationBeats: 1,
          velocity: 1,
          notes: [
            { stringNumber: 1, fret: 3 },
            { stringNumber: 2, fret: 2 },
          ],
        },
      ],
    },
    {
      number: 2,
      events: [
        { id: "d", type: "fretted", startBeat: 0, durationBeats: 0.5, velocity: 1, notes: [{ stringNumber: 3, fret: 0 }] },
        { id: "e", type: "fretted", startBeat: 0.5, durationBeats: 0.5, velocity: 1, technique: "hammer-on", notes: [{ stringNumber: 3, fret: 2 }] },
        { id: "f", type: "fretted", startBeat: 1, durationBeats: 1, velocity: 1, notes: [{ stringNumber: 3, fret: 4 }] },
      ],
    },
  ],
};

const song: Song = {
  id: "s",
  title: "S",
  artist: "",
  tempo: 120,
  timeSignature: { beatsPerMeasure: 4, beatUnit: 4 },
  tracks: [track],
  sections: [],
};

const expected = expectedNotes(song, track);
const attacks = attackBeats(song, track);
const played = (beat: number, midi: number | null): Attempt => ({ beat, midi });
const judge = (attempts: Attempt[], nowBeat = 8, speed = 1) =>
  judgePass({ song, speed, expected, attacks, attempts, fromBeat: 0, nowBeat });

describe("expected notes", () => {
  it("takes the single notes in time order, without chords or legato notes", () => {
    expect(expected.map((note) => [note.eventId, note.beat, note.midi])).toEqual([
      ["a", 0, 40],
      ["b", 1, 43],
      ["c", 2, 45],
      ["d", 4, 50],
      ["f", 5, 54],
    ]);
  });
});

describe("counting the notes hit", () => {
  it("counts those of a stretch, also the ones not judged yet", () => {
    const verdicts = judge([played(0, 40), played(1, 60), played(4, 50)], 4.2);
    expect(countHits(expected, verdicts, { startBeat: 0, endBeat: 8 })).toEqual({ hits: 2, total: 5 });
    expect(countHits(expected, verdicts, { startBeat: 1, endBeat: 4 })).toEqual({ hits: 0, total: 2 });
    expect(countHits(expected, verdicts, { startBeat: 3, endBeat: 4 })).toEqual({ hits: 0, total: 0 });
  });
});

describe("judging a pass", () => {
  it("passes notes struck in time and at pitch, within a slightly sharp or flat string", () => {
    const verdicts = judge([played(0.04, 40.2), played(1, 42.7), played(2.08, 45), played(4, 50), played(5, 54)]);
    expect([...verdicts.values()].map((verdict) => verdict.kind)).toEqual(["hit", "hit", "hit", "hit", "hit"]);
    expect(verdicts.get("a")!.offsetMs).toBeCloseTo(20);
  });

  it("says early or late past the tolerance, and wrong for another note", () => {
    const verdicts = judge([played(-0.2, 40), played(1.3, 43), played(2, 46), played(4, null), played(5, 54)]);
    expect(verdicts.get("a")).toEqual({ kind: "early", offsetMs: -100, playedMidi: 40 });
    expect(verdicts.get("b")!.kind).toBe("late");
    expect(verdicts.get("b")!.offsetMs).toBeCloseTo(150);
    expect(verdicts.get("c")).toEqual({ kind: "wrong", offsetMs: 0, playedMidi: 46 });
    expect(verdicts.get("d")!.kind).toBe("wrong");
  });

  it("misses a note once its window has closed, not before", () => {
    // Nothing struck. At beat 1.1 the first window (to halfway to b, capped at 200 ms) is shut.
    expect(judge([], 1.1).get("a")!.kind).toBe("missed");
    expect(judge([], 0.2).has("a")).toBe(false);
    expect(judge([], 1.1).has("b")).toBe(false);
  });

  it("takes each struck note for one note of the tab only, the right pitch first", () => {
    // One strike between a and b counts for b, the note it is right for, 150 ms early.
    const verdicts = judge([played(0.7, 43)]);
    expect(verdicts.get("a")!.kind).toBe("missed");
    expect(verdicts.get("b")!.kind).toBe("early");
    // Two strikes near a: the nearer is a's, the other is no one's.
    const twice = judge([played(0, 40), played(0.06, 40)]);
    expect(twice.get("a")!.offsetMs).toBe(0);
    expect(twice.get("b")!.kind).toBe("missed");
    // A strike for the chord is not taken as an early or late single note.
    expect(judge([played(3, 43)]).get("c")!.kind).toBe("missed");
  });

  it("keeps the tolerance in heard milliseconds at a slower speed", () => {
    // At half speed a beat lasts 1 s: 0.04 beats is 40 ms, in time; 0.08 beats is 80 ms, late.
    expect(judge([played(0.04, 40)], 8, 0.5).get("a")!.kind).toBe("hit");
    expect(judge([played(0.08, 40)], 8, 0.5).get("a")!.kind).toBe("late");
  });

  it("checks only the notes of the pass, the one it starts on included", () => {
    const verdicts = judgePass({ song, speed: 1, expected, attacks, attempts: [played(4, 50)], fromBeat: 4, nowBeat: 8 });
    expect([...verdicts.keys()]).toEqual(["d", "f"]);
    // The song starts a tick after the beat it was started at.
    const late = judgePass({ song, speed: 1, expected, attacks, attempts: [played(4, 50)], fromBeat: 4 + 1 / 960, nowBeat: 8 });
    expect(late.get("d")!.kind).toBe("hit");
  });
});

describe("summary and clock", () => {
  it("counts a pass overall and by measure", () => {
    const summary = summarize(expected, judge([played(0, 40), played(1.3, 43), played(4, 50)]));
    expect(summary.counts).toEqual({ total: 5, hit: 2, early: 0, late: 1, wrong: 0, missed: 2 });
    expect(summary.measures).toEqual([
      { measureNumber: 1, counts: { total: 3, hit: 1, early: 0, late: 1, wrong: 0, missed: 1 } },
      { measureNumber: 2, counts: { total: 2, hit: 1, early: 0, late: 0, wrong: 0, missed: 1 } },
    ]);
  });

  it("places a frame on the song's beats from the pass start, at its speed", () => {
    const clock = { frame: 48_000, scoreBeat: 4, speed: 0.5 };
    expect(beatAtFrame(song, clock, 48_000 + 48_000, 48_000)).toBeCloseTo(5);
  });
});
