import { describe, expect, it } from "vitest";
import {
  centsBetween,
  detectPitch,
  median,
  midiToFrequency,
  nearestNote,
  nearestString,
} from "./pitch";

const RATE = 48_000;
const SIZE = 4096;

/** A plucked-string-like tone: the fundamental and harmonics with the given levels. */
function tone(frequency: number, harmonics: number[] = [1], noise = 0, seed = 1) {
  const samples = new Float32Array(SIZE);
  let random = seed;
  for (let index = 0; index < SIZE; index += 1) {
    let value = 0;
    harmonics.forEach((level, harmonic) => {
      value += level * Math.sin((2 * Math.PI * frequency * (harmonic + 1) * index) / RATE + harmonic);
    });
    random = (random * 16807) % 2147483647;
    samples[index] = 0.3 * value + noise * ((random / 2147483647) * 2 - 1);
  }
  return samples;
}

const OPEN_STRINGS: Array<[string, number]> = [
  ["B0", 30.868],
  ["E1", 41.203],
  ["E2", 82.407],
  ["A2", 110],
  ["D3", 146.832],
  ["G3", 195.998],
  ["B3", 246.942],
  ["E4", 329.628],
];

describe("detectPitch", () => {
  it.each(OPEN_STRINGS)("finds %s within 2 cents from a pure tone", (_name, frequency) => {
    const reading = detectPitch(tone(frequency), RATE);
    expect(reading).not.toBeNull();
    expect(Math.abs(centsBetween(reading!.frequency, frequency))).toBeLessThan(2);
  });

  // A real string's second harmonic is often louder than the fundamental.
  it.each(OPEN_STRINGS)("does not jump an octave on %s with strong harmonics", (_name, frequency) => {
    const reading = detectPitch(tone(frequency, [0.5, 1, 0.6, 0.4, 0.25], 0.02), RATE);
    expect(reading).not.toBeNull();
    expect(Math.abs(centsBetween(reading!.frequency, frequency))).toBeLessThan(2);
  });

  it("is not fooled by a slightly detuned string", () => {
    const flat = 110 * 2 ** (-15 / 1200);
    const reading = detectPitch(tone(flat, [0.6, 1, 0.5]), RATE);
    expect(centsBetween(reading!.frequency, 110)).toBeCloseTo(-15, 0);
  });

  it("finds nothing in noise or silence", () => {
    expect(detectPitch(tone(110, [0], 0.5), RATE)).toBeNull();
    expect(detectPitch(new Float32Array(SIZE), RATE)).toBeNull();
  });

  it("needs enough samples for the lowest pitch", () => {
    expect(detectPitch(new Float32Array(100), RATE)).toBeNull();
  });
});

describe("notes and strings", () => {
  it("names the nearest note and its cents", () => {
    expect(nearestNote(440)).toMatchObject({ midi: 69, name: "A4" });
    expect(nearestNote(440).cents).toBeCloseTo(0);
    const sharp = nearestNote(82.407 * 2 ** (10 / 1200));
    expect(sharp.name).toBe("E2");
    expect(sharp.cents).toBeCloseTo(10, 1);
    expect(nearestNote(30.868).name).toBe("B0");
  });

  it("picks the open string of the track's tuning, drop D included", () => {
    const standard = [40, 45, 50, 55, 59, 64];
    const dropD = [38, 45, 50, 55, 59, 64];
    const lowD = midiToFrequency(38);
    expect(nearestString(lowD, standard)).toMatchObject({ stringNumber: 1, name: "E2" });
    expect(nearestString(lowD, standard)!.cents).toBeCloseTo(-200);
    expect(nearestString(lowD, dropD)).toMatchObject({ stringNumber: 1, name: "D2" });
    expect(nearestString(lowD, dropD)!.cents).toBeCloseTo(0);
    expect(nearestString(midiToFrequency(59) * 1.002, standard)).toMatchObject({ stringNumber: 5, name: "B3" });
    expect(nearestString(100, [])).toBeNull();
  });

  it("takes the median of recent readings", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 100])).toBe(2.5);
    expect(Number.isNaN(median([]))).toBe(true);
  });
});

describe("tuner tuning", () => {
  const base = { id: "t", color: "", muted: false, solo: false, measures: [] };

  it("uses the selected track's tuning, or standard tuning", async () => {
    const { tunerTuning } = await import("./tunerTarget");
    expect(tunerTuning({ ...base, name: "Lead", instrument: "guitar", tuning: ["D2", "A2", "D3", "G3", "B3", "E4"] })).toMatchObject({
      notes: ["D2", "A2", "D3", "G3", "B3", "E4"],
      midi: [38, 45, 50, 55, 59, 64],
      source: "Lead",
    });
    expect(tunerTuning({ ...base, name: "Bass", instrument: "bass" }).notes).toEqual(["E1", "A1", "D2", "G2"]);
    expect(tunerTuning({ ...base, name: "Drums", instrument: "drums" })).toMatchObject({ source: "Standard E" });
    expect(tunerTuning(undefined).midi).toEqual([40, 45, 50, 55, 59, 64]);
  });

  it("uses a chosen preset instead of the track, Drop C included", async () => {
    const { tunerTuning, TUNING_PRESETS } = await import("./tunerTarget");
    const track = { ...base, name: "Lead", instrument: "guitar" as const };
    expect(tunerTuning(track, "guitar-drop-c")).toMatchObject({
      notes: ["C2", "G2", "C3", "F3", "A3", "D4"],
      midi: [36, 43, 48, 53, 57, 62],
      source: "Drop C",
    });
    // An unknown preset (say, one removed later) falls back to the track.
    expect(tunerTuning(track, "unknown")).toMatchObject({ source: "Lead", midi: [40, 45, 50, 55, 59, 64] });
    // Every preset is low to high and parses.
    for (const preset of TUNING_PRESETS) {
      const midi = tunerTuning(track, preset.id).midi;
      expect(midi.every((note, index) => index === 0 || note > midi[index - 1]), preset.name).toBe(true);
    }
  });

  it("numbers strings as players do", async () => {
    const { playerStringNumber } = await import("./tunerTarget");
    expect(playerStringNumber(1, 6)).toBe(6);
    expect(playerStringNumber(6, 6)).toBe(1);
  });

  it("measures against a chosen string, however far off it is", async () => {
    const { stringTarget } = await import("./tunerTarget");
    const dropC = [36, 43, 48, 53, 57, 62];
    // A low string still in E standard, being tuned down to C.
    const target = stringTarget(midiToFrequency(40), dropC, 1)!;
    expect(target).toMatchObject({ stringNumber: 1, name: "C2" });
    expect(target.cents).toBeCloseTo(400);
    // The nearest string would have been G2, the wrong one.
    expect(nearestString(midiToFrequency(40), dropC)!.name).toBe("G2");
    expect(stringTarget(100, dropC, 7)).toBeNull();
  });

  it("says which way to turn the peg", async () => {
    const { tuneDirection, describeOffset } = await import("./tunerTarget");
    expect(tuneDirection(-12)).toBe("up");
    expect(tuneDirection(9)).toBe("down");
    expect(tuneDirection(2.5)).toBe("in-tune");
    expect(describeOffset(-12.4)).toBe("12 cents");
    expect(describeOffset(400)).toBe("4.0 semitones");
    expect(describeOffset(-150)).toBe("1.5 semitones");
  });
});
