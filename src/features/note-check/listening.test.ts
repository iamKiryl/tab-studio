import { describe, expect, it } from "vitest";
import { demoSong } from "../../data/demoSong";
import { renderSong, RENDER_RATE } from "../../test/renderSong";
import type { NoteEvent, Song, Track } from "../../types/song";
import { songTotalBeats, beatToSeconds } from "../../utils/musicTime";
import { straightOrder } from "../playback/playbackOrder";
import { expectedStrikes, frequencyToMidi, PassJudge, tabAttacks } from "./noteCheck";
import { OnsetDetector, type Strike } from "./noteOnsets";
import { RunWay } from "./runWay";
import { soundsLike } from "./struckSound";

/** The whole way from sound to verdicts, on sound that the app's own synthesizer plays. */

/** Quiet before the song, as while the count-in runs. */
const LEAD_FRAMES = RENDER_RATE / 4;

function solo(track: Track): Song {
  return { ...demoSong, tracks: [track] };
}

/** The strikes heard in songs played at once, frames counted from their start. */
function hear(...songs: Song[]) {
  const sounds = songs.map((song) => renderSong(song, beatToSeconds(song, songTotalBeats(song), 1)));
  const input = new Float32Array(LEAD_FRAMES + Math.max(...sounds.map((sound) => sound.length)));
  sounds.forEach((sound) => sound.forEach((sample, index) => (input[LEAD_FRAMES + index] += sample)));
  const detector = new OnsetDetector(RENDER_RATE);
  const strikes: Strike[] = [];
  for (let from = 0; from < input.length; from += 512) {
    strikes.push(...detector.push(from - LEAD_FRAMES, input.slice(from, from + 512)));
  }
  return strikes;
}

/** How many of the tab's strikes got each verdict, played as `strikes`. */
function check(song: Song, strikes: Strike[], fretsOff = 0) {
  const expected = expectedStrikes(song, song.tracks[0]);
  const way = new RunWay(song, tabAttacks(song, song.tracks[0]), { scoreBeat: 0, speed: 1, measures: straightOrder(song).measures });
  const judge = new PassJudge(way);
  for (const { frame, sound } of strikes) {
    judge.add({
      ms: (frame / RENDER_RATE) * 1000,
      midi: sound.frequency && frequencyToMidi(sound.frequency),
      soundsLike: (midis, before) =>
        soundsLike(sound, midis.map((midi) => midi + fretsOff), before && before.map((midi) => midi + fretsOff)),
    });
  }
  judge.judge((way.seconds + 1) * 1000);
  const kinds = expected.map(({ eventId }) => judge.verdicts.get(eventId)!.kind);
  return { total: kinds.length, hit: kinds.filter((kind) => kind === "hit").length };
}

/** Open chords and barre shapes, as [string, fret], strings from the lowest. */
const CHORDS: Record<string, Array<[number, number]>> = {
  E: [[1, 0], [2, 2], [3, 2], [4, 1], [5, 0], [6, 0]],
  Am: [[2, 0], [3, 2], [4, 2], [5, 1], [6, 0]],
  D: [[3, 0], [4, 2], [5, 3], [6, 2]],
  G: [[1, 3], [2, 2], [3, 0], [4, 0], [5, 0], [6, 3]],
  C: [[2, 3], [3, 2], [4, 0], [5, 1], [6, 0]],
  F: [[1, 1], [2, 3], [3, 3], [4, 2], [5, 1], [6, 1]],
  Bm: [[2, 2], [3, 4], [4, 4], [5, 3], [6, 2]],
  G5: [[1, 3], [2, 5]],
  A5: [[1, 5], [2, 7], [3, 7]],
};

function guitar(events: NoteEvent[][]): Song {
  return {
    ...demoSong,
    sections: [],
    tracks: [{ ...demoSong.tracks[0], measures: events.map((measure, index) => ({ number: index + 1, events: measure })) }],
  };
}

const fretted = (id: string, startBeat: number, durationBeats: number, notes: Array<[number, number]>): NoteEvent => ({
  id,
  type: "fretted",
  startBeat,
  durationBeats,
  velocity: 0.8,
  notes: notes.map(([stringNumber, fret]) => ({ stringNumber, fret })),
});

describe("the demo song, played right", () => {
  // Playing and hearing a whole track takes seconds on a slow machine: once for all the tests.
  const [rhythm, lead, bass] = demoSong.tracks.slice(0, 3).map((track) => {
    const song = solo(track);
    return { song, strikes: hear(song) };
  });

  it.each([
    ["chords", rhythm],
    ["a melody with bends and slides", lead],
    ["a bass line", bass],
  ])("%s: at least 95 in 100 are in time and right", (_, { song, strikes }) => {
    const { hit, total } = check(song, strikes);
    expect(total).toBeGreaterThan(35);
    expect(hit / total).toBeGreaterThanOrEqual(0.95);
  });

  it("nearly nothing is right for a tab one or two frets off", () => {
    // A bend passes for the frets it goes through, so the melody has some more.
    for (const [{ song, strikes }, most] of [[rhythm, 0.02], [lead, 0.1], [bass, 0.02]] as const) {
      for (const fretsOff of [-2, -1, 1, 2]) {
        const { hit, total } = check(song, strikes, fretsOff);
        expect(hit / total).toBeLessThanOrEqual(most);
      }
    }
  });
});

describe("strings that ring on", () => {
  const melody = guitar([[7, 5, 3, 5, 7, 8, 7, 5].map((fret, index) => fretted(`m${index}`, index / 2, 0.5, [[5, fret]]))]);
  const held = guitar([[fretted("held", 0, 4, [[1, 0], [2, 2]])]]);
  const strikes = hear(melody, held);

  it("do not hide the melody played over them", () => {
    expect(check(melody, strikes)).toEqual({ total: 8, hit: 8 });
  });

  it("are not taken for what is struck", () => {
    const later = strikes.filter(({ frame }) => frame > RENDER_RATE / 4);
    expect(later).toHaveLength(7);
    expect(later.filter(({ sound }) => soundsLike(sound, [40]) || soundsLike(sound, [47]))).toEqual([]);
  });
});

describe("chords", () => {
  const names = Object.keys(CHORDS);
  const song = guitar(names.map((name) => [fretted(name, 0, 2, CHORDS[name])]));
  const expected = expectedStrikes(song, song.tracks[0]);
  const strikes = hear(song);
  const soundOf = (index: number) =>
    strikes.find(({ frame }) => Math.abs(frame / RENDER_RATE - beatToSeconds(song, index * 4, 1)) < 0.05)!.sound;

  it("each is known for itself", () => {
    expect(names.filter((_, index) => soundsLike(soundOf(index), expected[index].midis))).toEqual(names);
  });

  it("and not taken for another, except the root and fifth for the whole chord", () => {
    const taken = names.flatMap((struck, index) =>
      names.filter((_, other) => other !== index && soundsLike(soundOf(index), expected[other].midis)).map((other) => `${struck} for ${other}`),
    );
    // The third is left out there: one string in three is forgiven, as it may just be unheard.
    expect(taken).toEqual(["G5 for G", "A5 for Am"]);
  });

  it("strummed over and over a fret off, is wrong each time", () => {
    const strums = [1, 5, 1].map((fret, index) =>
      [0, 1, 2, 3].map((beat) => fretted(`${index}-${beat}`, beat, 1, [[1, fret], [2, fret + 2], [3, fret + 2]])),
    );
    const song = guitar(strums);
    const strikes = hear(song);
    expect(check(song, strikes)).toEqual({ total: 12, hit: 12 });
    expect(check(song, strikes, 1).hit).toBe(0);
    expect(check(song, strikes, -1).hit).toBe(0);
  });

  it("nor for the same one a fret off", () => {
    const moved = names.filter((_, index) => soundsLike(soundOf(index), expected[index].midis.map((midi) => midi + 1)));
    expect(moved).toEqual([]);
  });
});

describe("a guitar tuned down to C", () => {
  const dropC = (events: NoteEvent[], tempo: number): Song => {
    const song = guitar([events, events.map((event) => ({ ...event, id: `${event.id}b` }))]);
    return { ...song, tempo, tracks: [{ ...song.tracks[0], tuning: ["C2", "G2", "C3", "F3", "A3", "D4"] }] };
  };
  const muted = (events: NoteEvent[]) => events.map((event) => (event.type === "fretted" ? { ...event, technique: "palm-mute" as const } : event));
  const chordsWith = (fifthOff: number) =>
    [0, 0, 8, 0, 5, 0, 10, 10].map((fret, index) =>
      fretted(`p${index}`, index / 2, 0.5, [[1, fret], [2, fret + fifthOff], [3, fret]]),
    );
  /** The low string over and over, with notes above it in between. */
  const pedalRiff = [0, 0, 12, 0, 0, 10, 0, 8, 0, 0, 12, 0, 15, 12, 10, 8].map((fret, index) =>
    fretted(`r${index}`, index / 4, 0.25, [[1, fret]]),
  );

  it.each([
    ["power chords", chordsWith(0), 110],
    ["muted power chords", muted(chordsWith(0)), 110],
    ["a riff in sixteenths", pedalRiff, 140],
    ["a muted riff in sixteenths", muted(pedalRiff), 140],
  ])("%s: right as they are, wrong for a tab a fret or two off", (_, events, tempo) => {
    const song = dropC(events, tempo);
    const strikes = hear(song);
    const { hit, total } = check(song, strikes);
    expect(hit / total).toBeGreaterThanOrEqual(0.95);
    for (const fretsOff of [-2, -1, 1, 2]) {
      expect(check(song, strikes, fretsOff).hit).toBe(0);
    }
  });

  it("a power chord without its lowest string is not the chord", () => {
    const taken = [2, 6, 8, 10, 12].filter((fret) => {
      const [{ sound }] = hear(dropC([fretted("upper", 0, 2, [[2, fret], [3, fret]])], 110));
      return soundsLike(sound, [36 + fret, 43 + fret, 48 + fret]);
    });
    expect(taken).toEqual([]);
  });

  it("a power chord with its fifth a fret off is another chord", () => {
    const { hit, total } = check(dropC(chordsWith(0), 110), hear(dropC(chordsWith(1), 110)));
    expect(hit / total).toBeLessThanOrEqual(0.15);
  });
});
