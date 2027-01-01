import { describe, expect, it } from "vitest";
import type { FrettedNoteEvent, Song, Track } from "../../types/song";
import { measuresFrom, straightOrder } from "../playback/playbackOrder";
import { NoteWaiter, type WaitedRun } from "./noteWaiter";

const note = (id: string, startBeat: number, fret: number, more: Partial<FrettedNoteEvent["notes"][0]> = {}): FrettedNoteEvent => ({
  id,
  type: "fretted",
  startBeat,
  durationBeats: 0.5,
  velocity: 1,
  notes: [{ stringNumber: 1, fret, ...more }],
});

/** On the low E string, at 120 BPM: a beat is 500 ms. */
const track: Track = {
  id: "melody",
  name: "Melody",
  instrument: "guitar",
  tuning: ["E2", "A2", "D3", "G3", "B3", "E4"],
  color: "#000",
  muted: false,
  solo: false,
  measures: [
    { number: 1, events: [note("a", 0, 0), note("b", 1, 3), note("c", 2, 5), note("c2", 2.5, 7, { legato: true }), note("d", 3, 8)] },
    { number: 2, events: [note("e", 0, 10), note("f", 0.25, 12), note("g", 0.5, 10)] },
    // A passage: eight sixteenths, one way up the neck.
    { number: 3, events: [0, 1, 2, 3, 4, 5, 6, 7].map((step) => note(`p${step}`, step / 4, step)) },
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
const E2 = 40;

/** The song and a player with a guitar, on a clock with a frame a millisecond. */
function play(run: Partial<WaitedRun> = {}, roundTrip = 0) {
  const state = {
    now: 0,
    holdFrame: null as number | null,
    beat: null as number | null,
    cursorFrame: null as number | null,
    standing: false,
    waitingFor: null as string | null,
    /** Each time the song stood still: from, to, and the beat of the note it waited for. */
    stops: [] as Array<{ from: number; to: number; beat: number }>,
    loopEnd: null as number | null,
    /** What became of each attack of the tab: a letter for right, wrong, missed; "." for none. */
    verdicts: [] as string[],
    onRelease: () => {},
  };
  const waiter: NoteWaiter = new NoteWaiter({
    song,
    track,
    sampleRate: 1000,
    readRoundTrip: () => roundTrip,
    readLoopEnd: () => state.loopEnd,
    onWaiting: (strike) => (state.waitingFor = strike?.eventId ?? null),
    onVerdict: (index, verdict) => (state.verdicts[index] = { hit: "r", wrong: "w", missed: "m" }[verdict]),
    hold: {
      hold: (frame, beat, cursorFrame) => Object.assign(state, { holdFrame: frame, beat, cursorFrame }),
      // As the output group does it (syncedOutput.ts).
      release: (frame) => {
        const { holdFrame, standing } = state;
        Object.assign(state, { holdFrame: null, standing: false });
        state.onRelease();
        if (holdFrame === null || (!standing && holdFrame > state.now + 20)) {
          return 0;
        }
        const to = Math.max(frame, state.now + 20, holdFrame);
        state.stops.push({ from: holdFrame, to, beat: state.beat! });
        return to - holdFrame;
      },
    },
  });
  const until = (frame: number) => {
    state.now = frame;
    if (!state.standing && state.holdFrame !== null && state.holdFrame <= frame) {
      state.standing = true;
      waiter.stop(true);
    }
  };
  const start = (more: Partial<WaitedRun>) =>
    waiter.start({ frame: 0, scoreBeat: 0, speed: 1, measures: measuresFrom(straightOrder(song), more.scoreBeat ?? 0), ...more });
  start(run);
  return {
    state,
    waiter,
    until,
    start,
    /** Strikes a fret at a moment; it is made out 130 ms later. Null: as what, is not clear. */
    strike: (at: number, fret: number | null) => {
      until(at + 130);
      const isIt = (midis: readonly number[]) => fret !== null && midis.length === 1 && midis[0] === E2 + fret;
      return waiter.hear(
        { frame: at, midi: fret === null ? null : E2 + fret, soundsLike: isIt, isClearlyNot: (midis) => fret !== null && !isIt(midis) },
        state.now,
      );
    },
    /** The verdicts from an attack on. */
    judged: (from: number) => Array.from({ length: 8 }, (_, index) => state.verdicts[from + index] ?? ".").join(""),
  };
}

describe("NoteWaiter", () => {
  it("stops the song a little after a note that is not played, and stays there", () => {
    const { state, until } = play();
    until(209);
    expect(state.waitingFor).toBeNull();
    until(60_000);
    expect(state).toMatchObject({ holdFrame: 210, beat: 0, waitingFor: "a" });
    expect(state.stops).toEqual([]);
  });

  it("a wrong note does not move the song, and the right one does", () => {
    const { state, strike } = play();
    expect(strike(1000, 1)).toBe(false);
    expect(strike(2000, 12)).toBe(false);
    expect(state.waitingFor).toBe("a");
    expect(strike(3000, 0)).toBe(true);
    expect(state.waitingFor).toBeNull();
    // The cursor waits on the note while the sound goes on for a moment.
    expect(state.cursorFrame).toBe(3500);
    // Struck 3000 ms late: the song goes on 3000 ms later than it would have, in time with it.
    expect(state.stops).toEqual([{ from: 210, to: 3210, beat: 0 }]);
    // The next note is a beat after the strike.
    expect(state).toMatchObject({ holdFrame: 3710, beat: 1 });
  });

  it("does not stop for someone who plays along", () => {
    const { state, strike } = play();
    expect([strike(20, 0), strike(470, 3), strike(1040, 5), strike(1500, 8)]).toEqual([true, true, true, true]);
    expect(state.cursorFrame).toBe(Infinity);
    // Notes closer together than a strike takes to be made out.
    expect([strike(2000, 10), strike(2125, 12), strike(2250, 10)]).toEqual([true, true, true]);
    expect(state.stops).toEqual([]);
  });

  it("played through at the player's own pace, waits for each picked note in turn", () => {
    const { state, strike, until } = play({ measures: straightOrder(song).measures.slice(0, 2) });
    let at = 1000;
    for (const [fret, id] of [[0, "a"], [3, "b"], [5, "c"], [8, "d"], [10, "e"], [12, "f"], [10, "g"]] as const) {
      until(at);
      expect(state.waitingFor).toBe(id);
      expect(strike(at, fret)).toBe(true);
      at += 2000;
    }
    expect(state.stops.map(({ beat }) => beat)).toEqual([0, 1, 2, 3, 4, 4.25, 4.5]);
    // Nothing is left to wait for.
    until(at + 60_000);
    expect(state.waitingFor).toBeNull();
  });

  it("stops before the tab's next note, unless a strike would be made out only after it", () => {
    const melody = play({ scoreBeat: 2.5 });
    // Waited for is the note after the hammer-on; what follows it is far enough.
    expect(melody.state.holdFrame).toBe(250 + 210);
    // The next note is 125 ms away: stopped before it, the song would go on behind the player.
    const quick = play({ scoreBeat: 4 });
    expect(quick.state.holdFrame).toBe(210);
    quick.strike(3000, 10);
    expect(quick.state.stops).toEqual([{ from: 210, to: 3210, beat: 4 }]);
    // Played late, it is not a passage played along yet: the song stops for the very next note.
    expect(quick.state.holdFrame).toBe(3000 + 125 + 210);
  });

  it("takes a note struck early, but not before halfway from the one before it", () => {
    const { state, strike } = play();
    strike(0, 0);
    expect(strike(240, 3)).toBe(false);
    expect(strike(260, 3)).toBe(true);
    expect(state.stops).toEqual([]);
    expect(state.beat).toBe(2);
  });

  it("places the strikes a round trip earlier, and gives them that much more time", () => {
    const { state, strike } = play({}, 200);
    expect(state.holdFrame).toBe(410);
    expect(strike(3200, 0)).toBe(true);
    expect(state.stops[0]).toEqual({ from: 410, to: 3410, beat: 0 });
  });

  it("goes the way the song is played: a repeated measure is waited for again", () => {
    const { state, strike } = play({ measures: [1, 1, 2].map((number) => straightOrder(song).measures[number - 1]) });
    for (const [at, fret] of [[0, 0], [500, 3], [1000, 5], [1500, 8], [2000, 0], [2500, 3], [3000, 5], [3500, 8]]) {
      expect(strike(at, fret)).toBe(true);
    }
    expect(state).toMatchObject({ beat: 4, holdFrame: 4210 });
    expect(state.stops).toEqual([]);
  });

  it("stops before a loop starts over, and waits in its next round", () => {
    const { start, state, strike, until, waiter } = play({ scoreBeat: 2 });
    state.loopEnd = 3.25;
    strike(0, 5);
    // The loop ends 125 ms after its last note.
    expect(state).toMatchObject({ beat: 3, holdFrame: 500 + 110 });
    until(5000);
    expect(state.waitingFor).toBe("d");
    strike(6000, 8);
    waiter.stop(false);
    start({ frame: 8000, scoreBeat: 2 });
    until(20_000);
    expect(state.waitingFor).toBe("c");
  });

  it("does not wait for a note the loop ends at: the song goes back before it", () => {
    const { state, strike, waiter } = play({ scoreBeat: 1 });
    state.loopEnd = 3;
    strike(0, 3);
    strike(500, 5);
    expect(state.holdFrame).toBeNull();
    // Nor for one that it cuts off as it begins.
    state.loopEnd = 3.05;
    waiter.replan(700);
    expect(state.holdFrame).toBeNull();
    // With the loop cleared the song does get there.
    state.loopEnd = null;
    waiter.replan(700);
    expect(state).toMatchObject({ beat: 3, holdFrame: 1000 + 210 });
  });

  it("when a loop is cleared, the song does not stop for its end", () => {
    const { state, waiter } = play({ scoreBeat: 3 });
    state.loopEnd = 3.25;
    waiter.replan(0);
    expect(state.holdFrame).toBe(110);
    state.loopEnd = null;
    waiter.replan(20);
    expect(state.holdFrame).toBe(210);
    // Too late to move it.
    state.loopEnd = 3.25;
    waiter.replan(195);
    expect(state.holdFrame).toBe(210);
  });

  it("skips a note, waited for or not yet", () => {
    const { state, until, waiter } = play();
    until(5000);
    waiter.skip(5000);
    expect(state).toMatchObject({ waitingFor: null, beat: 1 });
    expect(state.stops).toEqual([{ from: 210, to: 5020, beat: 0 }]);
    waiter.skip(5010);
    expect(state.beat).toBe(2);
  });

  it("paused or moved, waits for nothing until the song starts again", () => {
    const { start, state, strike, until, waiter } = play();
    until(1000);
    waiter.stop(false);
    expect(state.waitingFor).toBeNull();
    expect(strike(2000, 0)).toBe(false);
    Object.assign(state, { holdFrame: null, standing: false });
    start({ frame: 5000, scoreBeat: 1.001 });
    expect(state).toMatchObject({ beat: 1, holdFrame: 5210 });
  });

  it("starts from where the song does when letting it go on made it start anew", () => {
    const { start, state, until, waiter } = play();
    until(1000);
    // A new speed dropped the sound it stood on: it starts from there, at that speed.
    state.onRelease = () => {
      state.onRelease = () => {};
      start({ frame: 1100, scoreBeat: 0.42, speed: 0.5 });
    };
    waiter.skip(1000);
    expect(state).toMatchObject({ beat: 1, holdFrame: 1100 + 580 + 210 });
  });

  describe("in a passage", () => {
    /** Measure 3, sixteenths 125 ms apart, played along from its first note. */
    const passage = () => {
      const player = play({ scoreBeat: 8 });
      expect(player.strike(0, 0)).toBe(true);
      expect(player.strike(125, 1)).toBe(true);
      return player;
    };

    it("does not stop for a note that was not heard, or was not clear", () => {
      const { judged, state, strike } = passage();
      // The third one is not heard; what the fifth was, is not clear.
      expect([strike(375, 3), strike(500, null), strike(625, 5), strike(750, 6), strike(875, 7)]).toEqual([true, true, true, true, true]);
      expect(judged(0)).toBe("rrmr.rrr");
      expect(state.stops).toEqual([]);
    });

    it("nor for a wrong note or two, and shows them", () => {
      const { judged, state, strike } = passage();
      expect([strike(250, 9), strike(375, 9), strike(500, 4)]).toEqual([true, true, true]);
      expect(judged(0)).toBe("rrwwr...");
      expect(state.stops).toEqual([]);
    });

    it("stops for who has lost the way, until the note is played", () => {
      const { judged, state, strike, until } = passage();
      expect([strike(250, 9), strike(375, 9), strike(500, 9)]).toEqual([true, true, false]);
      until(3000);
      expect(state.waitingFor).toBe("p4");
      expect(strike(4000, 4)).toBe(true);
      expect(judged(0)).toBe("rrwwr...");
    });

    it("stops when nothing more is heard, and takes any note it went past", () => {
      const { judged, state, strike, until } = passage();
      until(5000);
      // It went two notes past the one that was not played.
      expect(state).toMatchObject({ waitingFor: "p2", holdFrame: 500 + 210 });
      expect(strike(6000, 3)).toBe(true);
      expect(judged(0)).toBe("rrmr....");
      // As if the fourth note were 6000 ms in, not 375.
      expect(state.stops).toEqual([{ from: 710, to: 710 + 5625, beat: 8.5 }]);
    });

    it("follows a player who runs a little ahead of the song", () => {
      const { state, strike } = play({ scoreBeat: 8 });
      // In the end 70 ms ahead: more than halfway from the note before.
      strike(0, 0);
      const heard = [1, 2, 3, 4, 5, 6, 7].map((step) => strike(step * 115, step));
      expect(heard).toEqual(heard.map(() => true));
      expect(state.stops).toEqual([]);
    });
  });

  describe("while the song stands still", () => {
    it("the notes that lead into the one waited for are no tries at it", () => {
      const { state, strike, until } = play({ scoreBeat: 0 });
      [[0, 0], [500, 3], [1000, 5]].forEach(([at, fret]) => strike(at, fret));
      until(3000);
      expect(state.waitingFor).toBe("d");
      expect([0, 3, 5, 5, 5, 5, 5].map((fret, index) => strike(4000 + 300 * index, fret))).toEqual(Array(7).fill(false));
      expect(strike(7000, 8)).toBe(true);
    });

    it("nobody is stuck: a sound that is not clear is taken the second time, the same wrong note the fourth", () => {
      const { state, strike } = play();
      expect([strike(1000, null), strike(1500, null)]).toEqual([false, true]);
      expect(state.verdicts[0]).toBeUndefined();
      // The search for a note goes on for as long as it takes.
      expect([4, 6, 7, 4, 4, 4].map((fret, index) => strike(4000 + 300 * index, fret))).toEqual(Array(6).fill(false));
      expect(strike(6000, 4)).toBe(true);
      expect(state.verdicts[1]).toBe("w");
    });

    it("shows the lane where to stop: at the note, from when it sounds", () => {
      const { strike, until, waiter } = play();
      expect(waiter.stopAt).toEqual({ seconds: 0, fromFrame: 0 });
      strike(20, 0);
      // Played along: the lane moves on, unless the song does stop.
      expect(waiter.stopAt).toEqual({ seconds: 0.5, fromFrame: Infinity });
      until(3000);
      expect(waiter.stopAt).toEqual({ seconds: 0.5, fromFrame: -Infinity });
    });
  });
});
