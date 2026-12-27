import { describe, expect, it } from "vitest";
import type { NoteEvent, Song, Track } from "../../types/song";
import { attackBeats, beatAtFrame, countHits, expectedStrikes, PassJudge, summarize, type Attempt } from "./noteCheck";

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
        { id: "e", type: "fretted", startBeat: 0.5, durationBeats: 0.5, velocity: 1, technique: "hammer-on", notes: [{ stringNumber: 3, fret: 2, legato: true }] },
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

const expected = expectedStrikes(song, track);
/** A strike of these notes, none for one without a clear pitch. */
const played = (beat: number, ...notes: number[]): Attempt => ({
  beat,
  midi: notes.length === 1 ? notes[0] : null,
  soundsLike: (midis) => midis.length === notes.length && midis.every((midi, index) => Math.abs(midi - notes[index]) <= 0.5),
});
const judge = (attempts: Attempt[], nowBeat = 8, speed = 1, fromBeat = 0) => {
  const pass = new PassJudge({ song, speed, expected, fromBeat });
  attempts.forEach((attempt) => pass.add(attempt));
  pass.judge(nowBeat);
  return pass.verdicts;
};

/** The strikes of one measure of these events. */
function strikesOf(...events: Array<Pick<NoteEvent & { type: "fretted" }, "startBeat" | "notes" | "technique">>) {
  const measure = {
    number: 1,
    events: events.map((event, index) => ({ id: `e${index}`, type: "fretted" as const, durationBeats: 1, velocity: 1, ...event })),
  };
  return expectedStrikes(song, { ...track, measures: [measure] });
}

describe("expected strikes", () => {
  it("takes notes and chords in time order, without legato notes", () => {
    expect(expected.map((strike) => [strike.eventId, strike.beat, strike.midis])).toEqual([
      ["a", 0, [40]],
      ["b", 1, [43]],
      ["c", 2, [45]],
      ["chord", 3, [43, 47]],
      ["d", 4, [50]],
      ["f", 5, [54]],
    ]);
    expect(attackBeats(song, track)).toEqual([0, 1, 2, 3, 4, 4.5, 5]);
    // The legato note is still a neighbour: what is struck there is not a late d.
    expect(expected.map(({ previousBeat, nextBeat }) => [previousBeat, nextBeat])).toEqual([
      [null, 1],
      [0, 2],
      [1, 3],
      [2, 4],
      [3, 4.5],
      [4.5, null],
    ]);
  });

  it("takes the strings struck of a chord that holds others over", () => {
    const [strike] = strikesOf({ startBeat: 0, notes: [{ stringNumber: 1, fret: 0, tied: true }, { stringNumber: 2, fret: 2 }] });
    expect(strike.midis).toEqual([47]);
  });

  it("joins what two voices have on one beat: it sounds together", () => {
    const strikes = strikesOf(
      { startBeat: 0, notes: [{ stringNumber: 6, fret: 0 }] },
      { startBeat: 0, notes: [{ stringNumber: 1, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 6, fret: 2 }] },
    );
    expect(strikes.map(({ eventId, midis }) => [eventId, midis])).toEqual([
      ["e0", [40, 64]],
      ["e1", [40, 64]],
      ["e2", [66]],
    ]);
  });

  it("knows what may ring on from right before a strike, a legato note too", () => {
    const strikes = strikesOf(
      { startBeat: 0, notes: [{ stringNumber: 3, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 3, fret: 2, legato: true }] },
      { startBeat: 2, notes: [{ stringNumber: 3, fret: 2 }] },
      { startBeat: 3, notes: [{ stringNumber: 2, fret: 2 }, { stringNumber: 1, fret: 0 }] },
      { startBeat: 3.5, notes: [{ stringNumber: 3, fret: 2 }] },
    );
    expect(strikes.map(({ before }) => before)).toEqual([[], [52], [52], [40, 47]]);
  });
});

describe("counting the notes hit", () => {
  it("counts those of a stretch, also the ones not judged yet", () => {
    const verdicts = judge([played(0, 40), played(1, 60), played(4, 50)], 4.2);
    expect(countHits(expected, verdicts, { startBeat: 0, endBeat: 8 })).toEqual({ hits: 2, total: 6 });
    expect(countHits(expected, verdicts, { startBeat: 1, endBeat: 4 })).toEqual({ hits: 0, total: 3 });
    expect(countHits(expected, verdicts, { startBeat: 4.2, endBeat: 5 })).toEqual({ hits: 0, total: 0 });
  });
});

describe("judging a pass", () => {
  it("passes notes struck in time and at pitch, within a slightly sharp or flat string", () => {
    const verdicts = judge([played(0.04, 40.2), played(1, 42.7), played(2.08, 45), played(3, 43, 47), played(4, 50), played(5, 54)]);
    expect([...verdicts.values()].map((verdict) => verdict.kind)).toEqual(["hit", "hit", "hit", "hit", "hit", "hit"]);
    expect(verdicts.get("a")!.offsetMs).toBeCloseTo(20);
  });

  it("says early or late past the tolerance, and wrong for another note", () => {
    const verdicts = judge([played(-0.2, 40), played(1.3, 43), played(2, 46), played(3, 43), played(4), played(5, 54)]);
    expect(verdicts.get("a")).toEqual({ kind: "early", offsetMs: -100, playedMidi: null });
    expect(verdicts.get("b")!.kind).toBe("late");
    expect(verdicts.get("b")!.offsetMs).toBeCloseTo(150);
    expect(verdicts.get("c")).toEqual({ kind: "wrong", offsetMs: 0, playedMidi: 46 });
    // One string of the chord, which has no one note to name; and a sound without a clear pitch.
    expect(verdicts.get("chord")).toEqual({ kind: "wrong", offsetMs: 0, playedMidi: null });
    expect(verdicts.get("d")).toEqual({ kind: "wrong", offsetMs: 0, playedMidi: null });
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
    // A strike at the chord is not taken for a late note before it.
    expect(judge([played(3, 45)]).get("c")!.kind).toBe("missed");
  });

  it("judges as it goes: a note's verdict may change until its window closes, not after", () => {
    const pass = new PassJudge({ song, speed: 1, expected, fromBeat: 0 });
    pass.add(played(0.05, 41));
    expect(pass.judge(0.1)).toBe(true);
    expect(pass.verdicts.get("a")!.kind).toBe("wrong");
    expect(pass.judge(0.15)).toBe(false);
    // Struck again at once, now right.
    pass.add(played(0.2, 40));
    expect(pass.judge(0.25)).toBe(true);
    expect(pass.verdicts.get("a")!.kind).toBe("late");
    pass.judge(0.5);
    pass.add(played(0.6, 40));
    pass.judge(1);
    expect(pass.verdicts.get("a")!.offsetMs).toBeCloseTo(100);
    expect(pass.verdicts.get("b")).toMatchObject({ kind: "wrong", playedMidi: 40 });
  });

  it("does not say what rings at the start of a pass: it may start anywhere", () => {
    const voices = strikesOf(
      { startBeat: 0, notes: [{ stringNumber: 3, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 6, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 1, fret: 0 }] },
      { startBeat: 2, notes: [{ stringNumber: 3, fret: 0 }] },
    );
    const pass = new PassJudge({ song, speed: 1, expected: voices, fromBeat: 1 });
    const told: Array<readonly number[] | null> = [];
    [1, 2].forEach((beat) => pass.add({ beat, midi: null, soundsLike: (_, before) => told.push(before) > 0 }));
    pass.judge(8);
    // Both voices of the first beat, then the next strike.
    expect(told).toEqual([null, null, [40, 64]]);
  });

  it("passes a bend and a slide on their way, and no other note", () => {
    const glides = strikesOf(
      { startBeat: 0, technique: "bend", notes: [{ stringNumber: 3, fret: 7 }] },
      { startBeat: 1, technique: "slide", notes: [{ stringNumber: 3, fret: 7 }] },
      { startBeat: 2, notes: [{ stringNumber: 3, fret: 7 }] },
    );
    const kinds = (midi: number) => {
      const pass = new PassJudge({ song, speed: 1, expected: glides, fromBeat: 0 });
      [0, 1, 2].forEach((beat) => pass.add(played(beat, midi)));
      pass.judge(8);
      return glides.map(({ eventId }) => pass.verdicts.get(eventId)!.kind);
    };
    expect(kinds(57)).toEqual(["hit", "hit", "hit"]);
    expect(kinds(58)).toEqual(["hit", "wrong", "wrong"]);
    expect(kinds(56)).toEqual(["wrong", "hit", "wrong"]);
    expect(kinds(60)).toEqual(["wrong", "wrong", "wrong"]);
  });

  it("keeps the tolerance in heard milliseconds at a slower speed", () => {
    // At half speed a beat lasts 1 s: 0.04 beats is 40 ms, in time; 0.08 beats is 80 ms, late.
    expect(judge([played(0.04, 40)], 8, 0.5).get("a")!.kind).toBe("hit");
    expect(judge([played(0.08, 40)], 8, 0.5).get("a")!.kind).toBe("late");
  });

  it("checks only the notes of the pass, the one it starts on included", () => {
    const verdicts = judge([played(4, 50)], 8, 1, 4);
    expect([...verdicts.keys()]).toEqual(["d", "f"]);
    // The song starts a tick after the beat it was started at.
    const late = judge([played(4, 50)], 8, 1, 4 + 1 / 960);
    expect(late.get("d")!.kind).toBe("hit");
  });
});

describe("summary and clock", () => {
  it("counts a pass overall and by measure", () => {
    const summary = summarize(expected, judge([played(0, 40), played(1.3, 43), played(4, 50)]));
    expect(summary.counts).toEqual({ total: 6, hit: 2, early: 0, late: 1, wrong: 0, missed: 3 });
    expect(summary.measures).toEqual([
      { measureNumber: 1, counts: { total: 4, hit: 1, early: 0, late: 1, wrong: 0, missed: 2 } },
      { measureNumber: 2, counts: { total: 2, hit: 1, early: 0, late: 0, wrong: 0, missed: 1 } },
    ]);
  });

  it("places a frame on the song's beats from the pass start, at its speed", () => {
    const clock = { frame: 48_000, scoreBeat: 4, speed: 0.5 };
    expect(beatAtFrame(song, clock, 48_000 + 48_000, 48_000)).toBeCloseTo(5);
  });
});
