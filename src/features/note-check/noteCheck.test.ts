import { describe, expect, it } from "vitest";
import type { NoteEvent, Song, Track } from "../../types/song";
import { straightOrder, type PlayedMeasure } from "../playback/playbackOrder";
import { expectedStrikes, PassJudge, summarize, tabAttacks, type Attempt } from "./noteCheck";
import { RunWay } from "./runWay";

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
/** A strike of these notes, none for one without a clear pitch, so many beats into the pass. */
const played = (beat: number, ...notes: number[]): Attempt => ({
  ms: beat * 500,
  midi: notes.length === 1 ? notes[0] : null,
  soundsLike: (midis) => midis.length === notes.length && midis.every((midi, index) => Math.abs(midi - notes[index]) <= 0.5),
});
/** The song's measures as they are played, straight through unless told otherwise. */
const playedMeasures = (...numbers: number[]): PlayedMeasure[] => {
  const { measures } = straightOrder(song);
  return numbers.length === 0 ? measures : numbers.map((number) => measures[number - 1]);
};
const passOf = ({ tab = tabAttacks(song, track), scoreBeat = 0, speed = 1, measures = playedMeasures() } = {}) =>
  new PassJudge(new RunWay(song, tab, { scoreBeat, speed, measures }));
const judge = (attempts: Attempt[], nowBeat = 8, pass = passOf()) => {
  attempts.forEach((attempt) => pass.add(attempt));
  pass.judge(nowBeat * 500);
  return pass.verdicts;
};

/** What the tab has in one measure of these events. */
function attacksOf(...events: Array<Pick<NoteEvent & { type: "fretted" }, "startBeat" | "notes" | "technique">>) {
  const measure = {
    number: 1,
    events: events.map((event, index) => ({ id: `e${index}`, type: "fretted" as const, durationBeats: 1, velocity: 1, ...event })),
  };
  return tabAttacks(song, { ...track, measures: [measure] });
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
    // The legato note starts too: what is struck there is not a late d.
    expect(tabAttacks(song, track).map(({ beat }) => beat)).toEqual([0, 1, 2, 3, 4, 4.5, 5]);
  });

  it("takes the strings struck of a chord that holds others over", () => {
    const [{ strikes, midis }] = attacksOf({ startBeat: 0, notes: [{ stringNumber: 1, fret: 0, tied: true }, { stringNumber: 2, fret: 2 }] });
    expect(strikes[0].midis).toEqual([47]);
    expect(midis).toEqual([40, 47]);
  });

  it("joins what two voices have on one beat: it sounds together", () => {
    const attacks = attacksOf(
      { startBeat: 0, notes: [{ stringNumber: 6, fret: 0 }] },
      { startBeat: 0, notes: [{ stringNumber: 1, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 6, fret: 2 }] },
    );
    expect(attacks.map(({ strikes }) => strikes.map(({ eventId, midis }) => [eventId, midis]))).toEqual([
      [["e0", [40, 64]], ["e1", [40, 64]]],
      [["e2", [66]]],
    ]);
  });

  it("knows what sounds from each beat on, a legato note too", () => {
    const attacks = attacksOf(
      { startBeat: 0, notes: [{ stringNumber: 3, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 3, fret: 2, legato: true }] },
      { startBeat: 2, notes: [{ stringNumber: 3, fret: 2 }] },
      { startBeat: 3, notes: [{ stringNumber: 2, fret: 2 }, { stringNumber: 1, fret: 0 }] },
      { startBeat: 3.5, notes: [{ stringNumber: 3, fret: 2 }] },
    );
    expect(attacks.map(({ midis }) => midis)).toEqual([[50], [52], [52], [40, 47], [52]]);
    expect(attacks.map(({ strikes }) => strikes.length)).toEqual([1, 0, 1, 1, 1]);
  });
});

describe("counting the notes hit", () => {
  it("counts those up to the end of a loop, also the ones not judged yet", () => {
    const pass = passOf();
    judge([played(0, 40), played(1, 60), played(4, 50)], 4.2, pass);
    expect(pass.countHits(8)).toEqual({ hits: 2, total: 6 });
    expect(pass.countHits(4)).toEqual({ hits: 1, total: 4 });
  });

  it("counts what is played: a repeated measure each time, one passed over not at all", () => {
    const pass = passOf({ measures: playedMeasures(1, 1, 2) });
    const measure = (from: number) => [played(from + 1, 43), played(from + 2, 45), played(from + 3, 43, 47)];
    // One wrong note, the first time round; then all right.
    const verdicts = judge([played(0, 41), ...measure(0), played(4, 40), ...measure(4), played(8, 50), played(9, 54)], 16, pass);
    expect([...verdicts.values()].map(({ kind }) => kind)).toEqual(Array(6).fill("hit"));
    expect(pass.countHits(8)).toEqual({ hits: 9, total: 10 });
    expect(pass.countHits(4)).toEqual({ hits: 3, total: 4 });
    // As after an ending that is left out: measure 1 is not on the way.
    expect(passOf({ scoreBeat: 4, measures: playedMeasures(2) }).countHits(8)).toEqual({ hits: 0, total: 2 });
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
    const pass = passOf();
    pass.add(played(0.05, 41));
    expect(pass.judge(50)).toBe(true);
    expect(pass.verdicts.get("a")!.kind).toBe("wrong");
    expect(pass.judge(75)).toBe(false);
    // Struck again at once, now right.
    pass.add(played(0.2, 40));
    expect(pass.judge(125)).toBe(true);
    expect(pass.verdicts.get("a")!.kind).toBe("late");
    pass.judge(250);
    pass.add(played(0.6, 40));
    pass.judge(500);
    expect(pass.verdicts.get("a")!.offsetMs).toBeCloseTo(100);
    expect(pass.verdicts.get("b")).toMatchObject({ kind: "wrong", playedMidi: 40 });
  });

  it("does not say what rings at the start of a pass: it may start anywhere", () => {
    const tab = attacksOf(
      { startBeat: 0, notes: [{ stringNumber: 3, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 6, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 1, fret: 0 }] },
      { startBeat: 2, notes: [{ stringNumber: 3, fret: 0 }] },
    );
    const pass = passOf({ tab, scoreBeat: 1 });
    const told: Array<readonly number[] | null> = [];
    [0, 500].forEach((ms) => pass.add({ ms, midi: null, soundsLike: (_, before) => told.push(before) > 0 }));
    pass.judge(4000);
    // The first beat, both voices of it at once, then the next strike.
    expect(told).toEqual([null, [40, 64]]);
    expect([...pass.verdicts.keys()]).toEqual(["e1", "e2", "e3"]);
  });

  it("passes a bend and a slide on their way, and no other note", () => {
    const tab = attacksOf(
      { startBeat: 0, technique: "bend", notes: [{ stringNumber: 3, fret: 7 }] },
      { startBeat: 1, technique: "slide", notes: [{ stringNumber: 3, fret: 7 }] },
      { startBeat: 2, notes: [{ stringNumber: 3, fret: 7 }] },
    );
    const kinds = (midi: number) => {
      const verdicts = judge([0, 1, 2].map((beat) => played(beat, midi)), 8, passOf({ tab }));
      return tab.map(({ strikes: [{ eventId }] }) => verdicts.get(eventId)!.kind);
    };
    expect(kinds(57)).toEqual(["hit", "hit", "hit"]);
    expect(kinds(58)).toEqual(["hit", "wrong", "wrong"]);
    expect(kinds(56)).toEqual(["wrong", "hit", "wrong"]);
    expect(kinds(60)).toEqual(["wrong", "wrong", "wrong"]);
  });

  it("keeps the tolerance in heard milliseconds at a slower speed", () => {
    // At half speed the second note is 1 s into the pass.
    const kind = (ms: number) => judge([{ ...played(0, 43), ms }], 8, passOf({ speed: 0.5 })).get("b")!.kind;
    expect(kind(1040)).toBe("hit");
    expect(kind(1080)).toBe("late");
  });

  it("checks only the notes of the pass, the one it starts on included", () => {
    const from = (scoreBeat: number) => passOf({ scoreBeat, measures: playedMeasures(2) });
    expect([...judge([played(0, 50)], 4, from(4)).keys()]).toEqual(["d", "f"]);
    // The song starts a tick after the beat it was started at.
    expect(judge([played(0, 50)], 4, from(4 + 1 / 960)).get("d")!.kind).toBe("hit");
  });

  it("follows a repeat: a measure played again gets its last verdicts", () => {
    const pass = passOf({ measures: playedMeasures(1, 1, 2) });
    const verdicts = judge([played(0, 41), played(1, 43)], 3.9, pass);
    const kinds = () => ["a", "b", "c"].map((id) => verdicts.get(id)?.kind);
    expect(kinds()).toEqual(["wrong", "hit", "missed"]);
    // The first time's stay until the note comes again.
    judge([played(4, 40)], 4.2, pass);
    expect(kinds()).toEqual(["hit", "hit", "missed"]);
    judge([played(5, 44), played(6, 45)], 8, pass);
    expect(kinds()).toEqual(["hit", "wrong", "hit"]);
  });

  it("at a repeat, a note is told from the one played next, not the one written next", () => {
    // Back from the chord at beat 3 to a, a beat later; 40 is wrong for it and right for a, early.
    const verdicts = judge([played(3, 43, 47), played(3.7, 40)], 8, passOf({ measures: playedMeasures(1, 1) }));
    expect(verdicts.get("a")).toEqual({ kind: "early", offsetMs: expect.closeTo(-150), playedMidi: null });
  });
});

describe("a loop that goes round", () => {
  // Measure 1 over and over: past its end the tab has its first note again.
  const round = () => passOf({ measures: playedMeasures(1, 1, 2) });
  const LOOP_END = 2000;
  const all = [played(0, 40), played(1, 43), played(2, 45), played(3, 43, 47)];

  it("does not judge the note past its end", () => {
    const pass = round();
    [...all, played(3.93, 40)].forEach((attempt) => pass.add(attempt));
    pass.judge(LOOP_END, LOOP_END);
    expect(pass.kinds).toEqual(["hit", "hit", "hit", "hit"]);
    pass.judge(Infinity, LOOP_END);
    expect(pass.kinds).toHaveLength(4);
  });

  it("takes what is struck right before its end for the first note of the next round", () => {
    const [pass, next] = [round(), round()];
    // The last note a little late, then the first one 40 ms before the next round starts.
    [...all.slice(0, 3), played(3.05, 43, 47), played(3.96, 40)].forEach((attempt) => pass.add(attempt));
    pass.judge(1990, LOOP_END);
    expect(pass.handOver(next, 2020, LOOP_END)).toBe(1820);
    pass.judge(LOOP_END, LOOP_END);
    next.judge(10, LOOP_END);
    expect(pass.kinds).toEqual(["hit", "hit", "hit", "hit"]);
    expect(next.kinds).toEqual(["hit"]);
    expect(next.verdicts.get("a")!.offsetMs).toBeCloseTo(-40);
  });

  it("leaves a late last note to its own round: up to halfway to the next one", () => {
    const eighths = attacksOf(...[0, 1, 2, 3, 3.75].map((startBeat) => ({ startBeat, notes: [{ stringNumber: 1, fret: 0 }] })));
    const [pass, next] = [0, 1].map(() => passOf({ tab: eighths, measures: playedMeasures(1) }));
    // The last note is 125 ms before the end.
    pass.add(played(3.85, 40));
    pass.add(played(3.95, 40));
    expect(pass.handOver(next, 2000, LOOP_END)).toBe(1937.5);
    pass.judge(LOOP_END, LOOP_END);
    next.judge(10, LOOP_END);
    expect(pass.kinds.at(-1)).toBe("hit");
    expect(next.kinds).toEqual(["hit"]);
  });

  it("hands over nothing to a round without notes", () => {
    const pass = round();
    pass.add(played(3.96, 40));
    expect(pass.handOver(passOf({ tab: [] }), 2020, LOOP_END)).toBe(LOOP_END);
  });
});

describe("summary", () => {
  it("counts a pass overall and by measure", () => {
    const summary = summarize(expected, judge([played(0, 40), played(1.3, 43), played(4, 50)]));
    expect(summary.counts).toEqual({ total: 6, hit: 2, early: 0, late: 1, wrong: 0, missed: 3 });
    expect(summary.measures).toEqual([
      { measureNumber: 1, counts: { total: 4, hit: 1, early: 0, late: 1, wrong: 0, missed: 2 } },
      { measureNumber: 2, counts: { total: 2, hit: 1, early: 0, late: 0, wrong: 0, missed: 1 } },
    ]);
  });
});
