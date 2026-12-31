import { describe, expect, it } from "vitest";
import { TuningGap } from "./tuningGap";

/** A strike heard at a pitch (null: not clear), of one note. */
const heard = (midi: number | null) => ({
  midi,
  soundsLike: (midis: readonly number[]) => midi !== null && midis.length === 1 && Math.round(midi) === midis[0],
});

/** Plays notes of the tab on a guitar; `sound`: what is heard where the tab has a note. */
function play(notes: number[], sound: (note: number, index: number) => number | null, gap = new TuningGap(), shift = 0) {
  return notes.map((note, index) => gap.hear([note], heard(sound(note, index)), shift)).at(-1);
}

const RIFF = [40, 43, 45, 40, 47, 45, 43, 40];

describe("a guitar in another tuning", () => {
  it("is told by its notes: all as far from the tab", () => {
    expect(play(RIFF, (note) => note - 2)).toEqual({ semitones: -2, lowOnly: false, shift: 0 });
    expect(play(RIFF, (note) => note + 3.2)).toMatchObject({ semitones: 3 });
    expect(play(RIFF, (note) => note)).toBeNull();
    // Four notes are enough, and one that was not clear or slipped does not matter.
    expect(play(RIFF.slice(0, 4), (note) => note - 2)).toMatchObject({ semitones: -2 });
    expect(play(RIFF.slice(0, 6), (note, index) => (index === 1 ? null : index === 3 ? note : note - 2))).toBeNull();
    expect(play(RIFF.slice(0, 6), (note, index) => (index === 1 ? null : index === 3 ? note + 5 : note - 2))).toMatchObject({ semitones: -2 });
  });

  it("is not a wrong fret played over and over, or wrong notes", () => {
    expect(play([40, 40, 40, 40, 40, 40], (note) => note + 1)).toBeNull();
    expect(play(RIFF, (note, index) => note + [1, -2, 3, 5, -1, 2, 4, 7][index])).toBeNull();
    // Right and wrong at the same notes.
    expect(play([...RIFF, ...RIFF], (note, index) => (index < 10 ? note : note + 1))).toBeNull();
  });

  it("with only the low string off, says so", () => {
    expect(play([64, 59, 52, 40, 43, 40, 41], (note) => (note < 45 ? note - 2 : note))).toEqual({ semitones: -2, lowOnly: true, shift: 0 });
  });

  it("is told by chords too, which have no one pitch", () => {
    const gap = new TuningGap();
    const lower = (chord: number[]) => ({
      midi: null,
      soundsLike: (midis: readonly number[]) => midis.join() === chord.map((note) => note - 2).join(),
    });
    const chords = [36, 41, 43, 36, 41].map((root) => [root, root + 7]);
    expect(chords.map((chord) => gap.hear(chord, lower(chord), 0)).at(-1)).toMatchObject({ semitones: -2 });
  });

  it("a chord that sounds right is right, whatever its pitch is taken for", () => {
    const gap = new TuningGap();
    const fifthHeard = (root: number) => ({ midi: root + 7, soundsLike: () => true });
    expect([36, 41, 43, 36, 41].map((root) => gap.hear([root, root + 7], fifthHeard(root), 0)).at(-1)).toBeNull();
  });

  it("starts anew when the pedal shifts the guitar", () => {
    const gap = new TuningGap();
    expect(play(RIFF, (note) => note - 2, gap)).toMatchObject({ semitones: -2, shift: 0 });
    expect(gap.hear([40], heard(40), 2)).toBeNull();
    expect(play(RIFF, (note) => note, gap, 2)).toBeNull();
  });
});
