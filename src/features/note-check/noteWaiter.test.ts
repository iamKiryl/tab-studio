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
    onRelease: () => {},
  };
  const waiter: NoteWaiter = new NoteWaiter({
    song,
    track,
    sampleRate: 1000,
    readRoundTrip: () => roundTrip,
    readLoopEnd: () => state.loopEnd,
    onWaiting: (strike) => (state.waitingFor = strike?.eventId ?? null),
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
    /** Strikes a fret at a moment; it is made out 130 ms later. */
    strike: (at: number, fret: number) => {
      until(at + 130);
      return waiter.hear({ frame: at, soundsLike: (midis) => midis.length === 1 && midis[0] === E2 + fret }, state.now);
    },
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
    const { state, strike, until } = play();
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

  it("stops before the tab's next note, unless the last one was played along", () => {
    const waited = play({ scoreBeat: 4 });
    // The next note is 125 ms away.
    expect(waited.state.holdFrame).toBe(110);
    waited.strike(3000, 10);
    // It stopped sooner after the note than a strike takes to be made out: 40 ms late from there.
    expect(waited.state.stops).toEqual([{ from: 110, to: 3150, beat: 4 }]);
    expect(waited.state.holdFrame).toBe(3000 + 40 + 125 + 110);

    const along = play({ scoreBeat: 4 });
    along.strike(0, 10);
    expect(along.state.stops).toEqual([{ from: 110, to: 150, beat: 4 }]);
    expect(along.state.holdFrame).toBe(125 + 40 + 210);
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
});
