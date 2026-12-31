import { describe, expect, it } from "vitest";
import { detectPitch, median } from "../guitar-input/pitch";
import { createPitchShifter, type PitchShifterOptions } from "./pitchShift";

const RATE = 48_000;

function shift(input: Float32Array, semitones: number, options?: PitchShifterOptions, rate = RATE) {
  const shifter = createPitchShifter(rate, options);
  shifter.setRatio(2 ** (semitones / 12));
  const output = new Float32Array(input.length);
  for (let start = 0; start + 128 <= input.length; start += 128) {
    shifter.process(input.subarray(start, start + 128), output.subarray(start, start + 128));
  }
  return output;
}

const tones = (frequencies: number[], seconds: number) =>
  new Float32Array(seconds * RATE).map((_, index) =>
    frequencies.reduce((sum, frequency) => sum + 0.2 * Math.sin((2 * Math.PI * frequency * index) / RATE), 0),
  );

function rms(samples: Float32Array) {
  return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
}

function amplitudeAt(samples: Float32Array, frequency: number, rate = RATE) {
  const omega = (2 * Math.PI * frequency) / rate;
  let real = 0;
  let imaginary = 0;
  samples.forEach((sample, index) => {
    real += sample * Math.cos(omega * index);
    imaginary += sample * Math.sin(omega * index);
  });
  return (2 * Math.hypot(real, imaginary)) / samples.length;
}

describe("pitch shifter", () => {
  it.each([-12, -7, -5, -2, -1, 1, 3, 7, 12])("shifts a note by %i semitones, to within 3 cents, at the same level", (semitones) => {
    for (const frequency of [82.41, 220]) {
      const input = tones([frequency], 1);
      const output = shift(input, semitones);
      const readings: number[] = [];
      for (let start = RATE / 4; start + 4096 <= output.length; start += 2048) {
        const pitch = detectPitch(output.subarray(start, start + 4096), RATE);
        if (pitch) {
          readings.push(pitch.frequency);
        }
      }
      const cents = 1200 * Math.log2(median(readings) / (frequency * 2 ** (semitones / 12)));
      expect(Math.abs(cents)).toBeLessThan(3);
      const level = 20 * Math.log10(rms(output.subarray(RATE / 4)) / rms(input.subarray(RATE / 4)));
      expect(Math.abs(level)).toBeLessThan(0.7);
    }
  });

  it("keeps a power chord clean, where jumps of a fixed length do not", () => {
    // A2 and E3, an octave lower: 55 and 82.5 Hz, whole periods in the two seconds measured.
    const input = tones([110, 165], 3);
    const unwanted = (options?: PitchShifterOptions) => {
      const output = shift(input, -12, options).subarray(RATE);
      const wanted = (amplitudeAt(output, 55) ** 2 + amplitudeAt(output, 82.5) ** 2) / 2;
      return 10 * Math.log10((rms(output) ** 2 - wanted) / rms(output) ** 2);
    };
    expect(unwanted()).toBeLessThan(-20);
    expect(unwanted({ match: false })).toBeGreaterThan(-10);
  });

  it.each([-12, -5, -2, 3])("lets a new attack through within 12 ms, shifted by %i", (semitones) => {
    for (let trial = 0; trial < 8; trial += 1) {
      // A note ringing, then a louder pick at different points of the shifter's cycle.
      const input = tones([110], 1);
      const at = Math.round(RATE * (0.5 + trial * 0.0137));
      for (let index = at; index < input.length; index += 1) {
        const time = (index - at) / RATE;
        input[index] = 0.3 * input[index] + 0.6 * Math.exp(-time * 8) * Math.sin(2 * Math.PI * 440 * time);
      }
      const output = shift(input, semitones);
      const heard = output.findIndex((sample, index) => index >= at && Math.abs(sample) > 0.35);
      expect(heard).toBeGreaterThan(0);
      expect((heard - at) / RATE).toBeLessThan(0.012);
    }
  });

  it.each([1, 2, 5])("going up, the new attack is there within 5 ms, and once, shifted by %i", (semitones) => {
    for (let trial = 0; trial < 12; trial += 1) {
      // A soft note, then a click with a loud one at different points of the shifter's cycle.
      const input = tones([110], 1);
      const at = Math.round(RATE * (0.5 + trial * 0.0137));
      for (let index = at; index < input.length; index += 1) {
        const time = (index - at) / RATE;
        input[index] = 0.2 * input[index] + 0.3 * Math.sin(2 * Math.PI * 110 * time) + 0.6 * Math.exp(-time * 2000);
      }
      const output = shift(input, semitones);
      const clicks: number[] = [];
      for (let index = at - RATE / 100; index < at + RATE / 10; index += 1) {
        const isEdge = Math.abs(output[index] - output[index - 1]) > 0.15;
        if (isEdge && index - (clicks.at(-1) ?? -RATE) > RATE / 500) {
          clicks.push(index);
        }
      }
      expect(clicks).toHaveLength(1);
      expect((clicks[0] - at) / RATE).toBeLessThan(0.005);
    }
  });

  it("plays nothing from long ago when shifted far up", () => {
    // A low tone, then a high one: 100 ms after the change nothing of the low one may be left.
    const input = tones([440, 881], 1);
    input.set(tones([200], 0.5));
    const output = shift(input, 12).subarray(RATE * 0.6);
    expect(amplitudeAt(output, 880)).toBeGreaterThan(0.19);
    expect(amplitudeAt(output, 400)).toBeLessThan(0.005);
  });

  it.each([96_000, 192_000])("shifts the same at %i samples a second", (rate) => {
    const input = new Float32Array(rate).map((_, index) => 0.2 * Math.sin((2 * Math.PI * 110 * index) / rate));
    const output = shift(input, -12, {}, rate).subarray(rate / 2);
    expect(amplitudeAt(output, 55, rate)).toBeGreaterThan(0.195);
  });

  it("stays silent in silence", () => {
    expect(rms(shift(new Float32Array(RATE / 2), -5))).toBe(0);
  });
});
