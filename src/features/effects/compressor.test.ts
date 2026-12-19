import { describe, expect, it } from "vitest";
import { autoMakeupDb, compressorSettings, gainReductionDb, stepCompressor } from "./compressor";

const RATE = 48_000;
const db = (gain: number) => 20 * Math.log10(gain);

describe("compressor", () => {
  it("reduces by 1/ratio above the threshold, nothing below, softly across the knee", () => {
    expect(gainReductionDb(-40, -24, 4, 6)).toBe(0);
    expect(gainReductionDb(-12, -24, 4, 6)).toBeCloseTo(-9);
    expect(gainReductionDb(-24, -24, 4, 6)).toBeCloseTo(-0.5625);
    expect(gainReductionDb(-24, -24, 4, 0)).toBe(0);
  });

  it("lifts like the browser's compressor, which the presets were tuned with", () => {
    expect(autoMakeupDb(-28, 3)).toBeCloseTo(11.2);
    expect(compressorSettings(-28, 3, 5, 150, RATE, 6, true).makeupDb).toBeCloseTo(11.2);
    expect(compressorSettings(-28, 3, 5, 150, RATE, 6, false).makeupDb).toBe(0);
  });

  it("acts on the sample itself (no look-ahead): with no attack time a peak is caught at once", () => {
    const settings = compressorSettings(-3, 20, 0, 120, RATE, 0, false);
    const state = { envelope: 0, reduction: 0 };
    expect(stepCompressor(state, 0.1, settings)).toBe(1);
    const gain = stepCompressor(state, 1, settings);
    expect(db(gain) + 0).toBeCloseTo(-3 * (1 - 1 / 20), 5);
  });

  it("closes in over the attack and lets go over the release", () => {
    const settings = compressorSettings(-24, 4, 5, 150, RATE, 6, false);
    const state = { envelope: 0, reduction: 0 };
    let gain = 1;
    for (let index = 0; index < (5 / 1000) * RATE; index += 1) {
      gain = stepCompressor(state, 1, settings);
    }
    // One time constant: about 63% of the 18 dB it is heading for.
    expect(db(gain)).toBeCloseTo(-18 * (1 - Math.exp(-1)), 0);
    const attacked = db(gain);
    // Silence: the held level and the reduction both let go over the release.
    for (let index = 0; index < (300 / 1000) * RATE; index += 1) {
      gain = stepCompressor(state, 0, settings);
    }
    expect(db(gain)).toBeLessThan(0);
    expect(attacked).toBeLessThan(-5);
    for (let index = 0; index < RATE; index += 1) {
      gain = stepCompressor(state, 0, settings);
    }
    expect(db(gain)).toBeGreaterThan(-0.1);
  });

  it("holds its gain through each cycle of a steady note (no added harmonics)", () => {
    const settings = compressorSettings(-24, 4, 5, 150, RATE, 6, false);
    const state = { envelope: 0, reduction: 0 };
    const gains: number[] = [];
    for (let index = 0; index < RATE; index += 1) {
      const gain = stepCompressor(state, Math.abs(Math.sin((2 * Math.PI * 110 * index) / RATE)), settings);
      if (index >= RATE / 2) {
        gains.push(gain);
      }
    }
    expect(db(Math.max(...gains)) - db(Math.min(...gains))).toBeLessThan(0.5);
  });
});
