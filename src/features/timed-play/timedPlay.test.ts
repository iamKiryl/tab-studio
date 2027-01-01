import { describe, expect, it } from "vitest";
import type { NoteEvent, Song, Track } from "../../types/song";
import { PassJudge, summarize, tabAttacks, type Attempt } from "../note-check/noteCheck";
import { RunWay } from "../note-check/runWay";
import { straightOrder } from "../playback/playbackOrder";
import { bestKey, isBests, isNewBest, MAX_BESTS, rememberBest, type Bests } from "./bests";
import { buildLane, LANE_AHEAD_SECONDS, LaneSlide, laneSpeed, SmoothClock } from "./lane";
import { scoreRun } from "./points";

/** Measures of quarter notes at 120 BPM, so many: every note is the open A string. */
function songOf(measures: number, events?: Array<Pick<NoteEvent & { type: "fretted" }, "startBeat" | "notes">>): Song {
  const quarters = [0, 1, 2, 3].map((startBeat) => ({ startBeat, notes: [{ stringNumber: 2, fret: 0 }] }));
  const track: Track = {
    id: "guitar",
    name: "Guitar",
    instrument: "guitar",
    tuning: ["E2", "A2", "D3", "G3", "B3", "E4"],
    color: "#000",
    muted: false,
    solo: false,
    measures: Array.from({ length: measures }, (_, index) => ({
      number: index + 1,
      events: (events ?? quarters).map((event, place) => ({
        id: `${index + 1}-${place}`,
        type: "fretted" as const,
        durationBeats: 1,
        velocity: 1,
        ...event,
      })),
    })),
  };
  return { id: "s", title: "S", artist: "", tempo: 120, timeSignature: { beatsPerMeasure: 4, beatUnit: 4 }, tracks: [track], sections: [] };
}

const wayOf = (song: Song, { scoreBeat = 0, speed = 1, order = straightOrder(song).measures } = {}) =>
  new RunWay(song, tabAttacks(song, song.tracks[0]), { scoreBeat, speed, measures: order });

/** The A string struck at a beat, or another one. */
const struck = (beat: number, midi = 45): Attempt => ({ ms: beat * 500, midi, soundsLike: (midis) => midis.includes(midi) });

function play(song: Song, attempts: Attempt[], untilBeat = Infinity, way = wayOf(song)) {
  const judge = new PassJudge(way);
  attempts.forEach((attempt) => judge.add(attempt));
  judge.judge(untilBeat * 500);
  return judge;
}

describe("the points of a run", () => {
  it("are 100 for a note in time and 5 more for each in time before it", () => {
    const score = scoreRun(play(songOf(1), [0, 1, 2, 3].map((beat) => struck(beat))));
    expect(score).toMatchObject({ points: 100 + 105 + 110 + 115, streak: 4, bestStreak: 4 });
  });

  it("stop growing at twice the points of a note", () => {
    const beats = Array.from({ length: 24 }, (_, index) => index);
    const points = (count: number) => scoreRun(play(songOf(6), beats.slice(0, count).map((beat) => struck(beat)), count - 0.5)).points;
    expect(points(21) - points(20)).toBe(200);
    expect(points(24) - points(23)).toBe(200);
  });

  it("are half for the right note off the beat, none for a wrong or a missed one; each ends the streak", () => {
    const beats = [0, 1, 2.2, 3, 4, 5, 6, 8, 9];
    const judge = play(songOf(3), beats.map((beat) => struck(beat, beat === 4 ? 50 : 45)), 9.9);
    const score = scoreRun(judge);
    // Two in time, a late one, one in time, a wrong one, two in time, a missed one, two in time.
    expect(score.points).toBe(100 + 105 + 50 + 100 + 0 + 100 + 105 + 0 + 100 + 105);
    expect(score).toMatchObject({ streak: 2, bestStreak: 2 });
    expect(score.counts).toEqual({ total: 10, hit: 7, early: 0, late: 1, wrong: 1, missed: 1 });
  });

  it("count the same notes as the note check does", () => {
    const song = songOf(3);
    const judge = play(song, [struck(0), struck(1.2), struck(2, 50), struck(4), struck(4.8), struck(7), struck(8)]);
    const expected = tabAttacks(song, song.tracks[0]).flatMap(({ strikes }) => strikes);
    expect(scoreRun(judge).counts).toEqual(summarize(expected, judge.verdicts).counts);
  });

  it("wait with a wrong note until its time is over: the right one may still come", () => {
    const judge = play(songOf(1), [struck(0), struck(1, 50)], 1.1);
    expect(judge.kinds).toEqual(["hit", "wrong"]);
    expect(scoreRun(judge)).toMatchObject({ points: 100, streak: 1 });
    judge.add(struck(1.09));
    judge.judge(1.15 * 500);
    expect(scoreRun(judge)).toMatchObject({ points: 205, streak: 2 });
    const wrong = play(songOf(1), [struck(0), struck(1, 50)], 1.5);
    expect(scoreRun(wrong)).toMatchObject({ points: 100, streak: 0 });
  });

  it("take two voices on one beat for one strike, and leave out what is not picked", () => {
    const song = songOf(1, [
      { startBeat: 0, notes: [{ stringNumber: 2, fret: 0 }] },
      { startBeat: 0, notes: [{ stringNumber: 2, fret: 0 }] },
      { startBeat: 1, notes: [{ stringNumber: 2, fret: 2, legato: true }] },
      { startBeat: 2, notes: [{ stringNumber: 2, fret: 0 }] },
    ]);
    const score = scoreRun(play(song, [struck(0), struck(2)]));
    expect(score).toMatchObject({ points: 205, streak: 2 });
    expect(score.counts).toMatchObject({ total: 3, hit: 3 });
  });
});

describe("an answer at once", () => {
  it("comes for a note struck right before its beat, not for a wrong one there", () => {
    expect(play(songOf(1), [struck(0), struck(0.95)], 0.97).kinds).toEqual(["hit", "hit"]);
    expect(play(songOf(1), [struck(0), struck(0.7)], 0.75).kinds).toEqual(["hit", "early"]);
    expect(play(songOf(1), [struck(0), struck(0.95, 50)], 0.97).kinds).toEqual(["hit"]);
  });
});

describe("a run of the whole song", () => {
  it("starts before the first note", () => {
    const song = songOf(2);
    expect(wayOf(song).whole).toBe(true);
    // The song starts a tick after the beat it was started at.
    expect(wayOf(song, { scoreBeat: 1 / 960 }).whole).toBe(true);
    expect(wayOf(song, { scoreBeat: 1 }).whole).toBe(false);
  });

  it("may leave out an intro without notes, but not the first time round of a repeat", () => {
    const song = songOf(3);
    song.tracks[0].measures[0].events = [];
    const { measures } = straightOrder(song);
    expect(wayOf(song, { scoreBeat: 4, order: measures.slice(1) }).whole).toBe(true);
    const again = { ...measures[1], startBeat: 12, endBeat: 16 };
    expect(wayOf(song, { scoreBeat: 4, order: [again, measures[2]] }).whole).toBe(false);
  });
});

describe("the lane", () => {
  it("has the notes and the bar lines when they are played, at the speed of the run", () => {
    const lane = buildLane(wayOf(songOf(2), { speed: 0.5 }));
    expect(lane.notes.map(({ at }) => at)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(lane.notes.map(({ index }) => index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(lane.bars.map(({ at, measureNumber }) => [measureNumber, at])).toEqual([[1, 0], [2, 4]]);
  });

  it("leaves out a bar line and notes behind the start", () => {
    const lane = buildLane(wayOf(songOf(2), { scoreBeat: 2 }));
    expect(lane.notes.map(({ at }) => at)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
    expect(lane.bars.map(({ at, measureNumber }) => [measureNumber, at])).toEqual([[2, 1]]);
  });

  it("goes round in a loop, from its start again after its end", () => {
    const song = songOf(3);
    const { measures } = straightOrder(song);
    // Measure 2 goes round; the run starts in the middle of it.
    const way = wayOf(song, { scoreBeat: 6, order: measures.slice(1) });
    const round = wayOf(song, { scoreBeat: 4, order: measures.slice(1) });
    const lane = buildLane(way, { endSeconds: way.secondsToEnd(8)!, round, roundSeconds: round.secondsToEnd(8)!, previous: null });
    expect(lane.notes.slice(0, 8).map(({ at, index }) => [at, index])).toEqual([[0, 0], [0.5, 1], [1, null], [1.5, null], [2, null], [2.5, null], [3, null], [3.5, null]]);
    expect(new Set(lane.bars.map(({ measureNumber }) => measureNumber))).toEqual(new Set([2]));
    expect(lane.notes.at(-1)!.at).toBeGreaterThanOrEqual(LANE_AHEAD_SECONDS - 1);
    expect(new Set(lane.notes.map(({ key }) => key)).size).toBe(lane.notes.length);
  });

  it("keeps the last round's notes behind the line", () => {
    const song = songOf(1);
    const way = wayOf(song);
    const lane = buildLane(way, { endSeconds: 2, round: way, roundSeconds: 2, previous: { way, seconds: 2 } });
    expect(lane.notes.slice(0, 5).map(({ at, index, previous }) => [at, index, previous ?? false])).toEqual([
      [-2, 0, true],
      [-1.5, 1, true],
      [-1, 2, true],
      [-0.5, 3, true],
      [0, 0, false],
    ]);
  });

  it("moves faster where notes are close, within limits", () => {
    const sixteenths = songOf(2, Array.from({ length: 16 }, (_, index) => ({ startBeat: index / 4, notes: [{ stringNumber: 1, fret: 0 }] })));
    expect(laneSpeed(wayOf(songOf(2)))).toBe(150);
    // 125 ms apart: 26 pixels between them.
    expect(laneSpeed(wayOf(sixteenths))).toBe(208);
    expect(laneSpeed(wayOf(sixteenths, { speed: 2 }))).toBe(340);
    expect(laneSpeed(wayOf(songOf(1, [])))).toBe(150);
  });
});

describe("the lane's clock", () => {
  it("moves evenly while the audio clock goes in steps", () => {
    const clock = new SmoothClock();
    const shown = Array.from({ length: 240 }, (_, frame) => {
      const now = frame / 60;
      // Steps of 21 ms, seen late by up to that.
      return clock.read(Math.floor(now / 0.0213) * 0.0213, now);
    });
    const moves = shown.slice(1).map((seconds, index) => seconds - shown[index]).slice(30);
    expect(Math.min(...moves)).toBeGreaterThan(1 / 60 - 0.003);
    expect(Math.max(...moves)).toBeLessThan(1 / 60 + 0.003);
    expect(Math.abs(shown.at(-1)! - 239 / 60)).toBeLessThan(0.022);
  });

  it("follows a jump at once and otherwise never goes back", () => {
    const clock = new SmoothClock();
    expect(clock.read(1, 0)).toBe(1);
    expect(clock.read(0.97, 0.001)).toBeGreaterThanOrEqual(1);
    expect(clock.read(5, 0.016)).toBe(5);
    expect(clock.read(4.7, 0.032)).toBe(4.7);
  });
});

describe("the best runs", () => {
  const best = (points: number) => ({ points, hit: 1, total: 2, playedAt: 1 });
  const named = (title: string, id = "score") => ({ id, title, artist: "" });

  it("are kept by song, track and speed, the oldest dropped past the limit", () => {
    let bests: Bests = {};
    for (let index = 0; index <= MAX_BESTS; index += 1) {
      bests = rememberBest(bests, bestKey(named(`song ${index}`), "guitar", 1), best(index));
    }
    expect(Object.keys(bests)).toHaveLength(MAX_BESTS);
    expect(bests[bestKey(named("song 0"), "guitar", 1)]).toBeUndefined();
    expect(bests[bestKey(named("song 5"), "guitar", 1)].points).toBe(5);
    expect(bests[bestKey(named("song 5"), "guitar", 0.5)]).toBeUndefined();
  });

  it("are told apart by the title as it is written: the id has only its Latin letters", () => {
    const [first, second] = ["Песня о ветре", "Дождь"].map((title) => bestKey(named(title, "import-score-32-1"), "track-1-score", 1));
    expect(first).not.toBe(second);
  });

  it("are found under the song's former id, as they were kept", () => {
    const song = { ...named("Дождь", "import-score-32-1/Дождь/Группа"), artist: "Группа", formerId: "import-score-32-1" };
    expect(bestKey(song, "track-1-score", 1)).toBe("import-score-32-1/Дождь/Группа/track-1-score/1");
  });

  it("are beaten by more points only, and never by none", () => {
    expect(isNewBest(undefined, 0)).toBe(false);
    expect(isNewBest(undefined, 50)).toBe(true);
    expect(isNewBest(best(100), 100)).toBe(false);
    expect(isNewBest(best(100), 150)).toBe(true);
  });

  it("read back only what is one", () => {
    const stored = JSON.parse(JSON.stringify({ good: best(10), text: "10", negative: best(-1), partial: { points: 3 } }));
    expect(isBests(stored)).toEqual({ good: best(10) });
    expect(isBests([1])).toBeUndefined();
    expect(isBests(null)).toBeUndefined();
  });
});

describe("the lane that waits", () => {
  const FRAME = 1 / 60;

  it("goes with the sound, and stands with it, to the pixel", () => {
    const slide = new LaneSlide();
    const targets = Array.from({ length: 40 }, (_, frame) => Math.min(frame, 20) * FRAME);
    targets.forEach((target, frame) => expect(slide.read(target, frame * FRAME)).toBeCloseTo(target, 6));
  });

  it("slides back to the note waited for, and on to where the song goes on, without a leap", () => {
    const slide = new LaneSlide();
    let now = 0;
    const read = (target: number) => slide.read(target, (now += FRAME));
    // The song went half a second past the note at 1 s before it stopped.
    for (let at = 1; at < 1.5; at += FRAME) {
      read(at);
    }
    const back = Array.from({ length: 30 }, () => read(1));
    const on = Array.from({ length: 30 }, (_, frame) => read(1.5 + frame * FRAME));
    const steps = (places: number[]) => places.slice(1).map((place, index) => place - places[index]);
    expect(back[0]).toBeCloseTo(1.5, 1);
    expect(back.at(-1)).toBeCloseTo(1, 2);
    expect(on[0]).toBeCloseTo(1, 1);
    expect(on.at(-1)).toBeCloseTo(1.5 + 29 * FRAME, 2);
    // A quarter of the way at a time, at most.
    expect(Math.max(...steps([...back, ...on]).map(Math.abs))).toBeLessThan(0.15);
    // Never the wrong way.
    expect(steps(back).every((step) => step <= 0)).toBe(true);
    expect(steps(on).every((step) => step >= 0)).toBe(true);
  });

  it("a stalled page is not a leap", () => {
    const slide = new LaneSlide();
    slide.read(1, 0);
    expect(slide.read(1.3, 0.3)).toBeCloseTo(1.3, 6);
  });
});
