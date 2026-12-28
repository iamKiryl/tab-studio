import { describe, expect, it } from "vitest";
import { OnsetDetector } from "./noteOnsets";

const RATE = 44_100;

/**
 * A plucked string: harmonics, the second louder, decaying, starting at `start` seconds and
 * damped by a finger, over some 20 ms, at the end.
 */
function pluck(out: Float32Array, start: number, frequency: number, amplitude = 0.4, seconds = 0.4) {
  const from = Math.round(start * RATE);
  const length = Math.min(out.length - from, Math.round(seconds * RATE));
  for (let index = 0; index < length; index += 1) {
    const t = index / RATE;
    const envelope = amplitude * Math.exp(-t * 5) * Math.min(1, index / 40) * Math.min(1, (length - index) / 900);
    const phase = 2 * Math.PI * frequency * t;
    out[from + index] += envelope * (0.5 * Math.sin(phase) + Math.sin(2 * phase) + 0.4 * Math.sin(3 * phase)) / 1.9;
  }
}

function run(signal: Float32Array, chunk = 4096, startFrame = 1000) {
  const detector = new OnsetDetector(RATE);
  const notes = [];
  for (let offset = 0; offset < signal.length; offset += chunk) {
    notes.push(...detector.push(startFrame + offset, signal.slice(offset, offset + chunk)));
  }
  return notes;
}

const midiOf = (frequency: number) => 69 + 12 * Math.log2(frequency / 440);

describe("onset detector", () => {
  it("finds each plucked note to the millisecond, with its pitch", () => {
    const signal = new Float32Array(RATE * 2);
    const plan = [
      { at: 0.1, hz: 82.41 },
      { at: 0.45, hz: 110 },
      { at: 0.8, hz: 146.83 },
      { at: 1.1, hz: 329.63 },
      // The same note again while the last still rings.
      { at: 1.4, hz: 329.63 },
    ];
    plan.forEach(({ at, hz }) => pluck(signal, at, hz));
    const notes = run(signal);
    expect(notes).toHaveLength(plan.length);
    notes.forEach((note, index) => {
      expect(Math.abs((note.frame - 1000) / RATE - plan[index].at) * 1000).toBeLessThan(1.5);
      expect(midiOf(note.sound.frequency!)).toBeCloseTo(midiOf(plan[index].hz), 0);
    });
  });

  it("finds notes the same however the input is chunked", () => {
    const signal = new Float32Array(RATE);
    pluck(signal, 0.2, 196);
    pluck(signal, 0.6, 247);
    const frames = (chunk: number) => run(signal, chunk).map((note) => note.frame);
    expect(frames(128)).toEqual(frames(4096));
  });

  it("ignores silence, hum below the floor and a note's own decay", () => {
    const signal = new Float32Array(RATE);
    for (let index = 0; index < signal.length; index += 1) {
      signal[index] = 0.003 * Math.sin((2 * Math.PI * 60 * index) / RATE);
    }
    expect(run(signal)).toHaveLength(0);
    pluck(signal, 0.3, 110, 0.5, 0.7);
    expect(run(signal)).toHaveLength(1);
  });

  it("finds a soft note under a louder one that rings on", () => {
    const signal = new Float32Array(RATE);
    pluck(signal, 0.1, 110, 0.6, 0.9);
    pluck(signal, 0.5, 247, 0.06);
    const strikes = run(signal);
    expect(strikes).toHaveLength(2);
    expect(Math.abs((strikes[1].frame - 1000) / RATE - 0.5) * 1000).toBeLessThan(5);
  });

  it("takes the strings of a chord, one after another, for one strike at the first", () => {
    const signal = new Float32Array(RATE);
    [82.41, 123.47, 164.81, 207.65].forEach((hz, string) => pluck(signal, 0.3 + string * 0.008, hz, 0.2));
    const strikes = run(signal);
    expect(strikes).toHaveLength(1);
    expect(Math.abs((strikes[0].frame - 1000) / RATE - 0.3) * 1000).toBeLessThan(5);
  });

  it("answers within a tenth of a second or so, and says up to where it has", () => {
    const signal = new Float32Array(RATE);
    pluck(signal, 0.3, 196);
    const detector = new OnsetDetector(RATE);
    const struck = Math.round(0.3 * RATE);
    for (let offset = 0; offset < signal.length; offset += 512) {
      const strikes = detector.push(offset, signal.slice(offset, offset + 512));
      const heard = offset + 512;
      if (strikes.length > 0) {
        expect((heard - struck) / RATE).toBeLessThan(0.11);
        expect(detector.settledFrame).toBeGreaterThan(strikes[0].frame);
        return;
      }
      // Until then nothing at the strike may be called missed.
      expect(detector.settledFrame).toBeLessThanOrEqual(struck + RATE * 0.001);
    }
    throw new Error("The note was not heard");
  });

  it("starts afresh after a gap in the input", () => {
    const detector = new OnsetDetector(RATE);
    const signal = new Float32Array(RATE);
    pluck(signal, 0.2, 110);
    detector.push(0, signal.slice(0, 4096));
    // A chunk went missing: the next starts later than the last ended.
    const notes = detector.push(20_000, signal.slice(4096));
    expect(notes.every((note) => note.frame >= 20_000)).toBe(true);
  });
});
