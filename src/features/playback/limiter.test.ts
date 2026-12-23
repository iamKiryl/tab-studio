import { describe, expect, it } from "vitest";
import { limiterState, stepLimiter } from "./limiter";

const RATE = 48_000;
const CEILING = 0.89;

function run(signal: (frame: number) => [number, number], frames: number) {
  const state = limiterState(RATE, 2, 0.003, 0.08);
  const out: Array<[number, number]> = [];
  const gains: number[] = [];
  const samples = new Float32Array(2);
  for (let frame = 0; frame < frames; frame += 1) {
    const [left, right] = signal(frame);
    samples[0] = left;
    samples[1] = right;
    gains.push(stepLimiter(state, samples, CEILING));
    out.push([samples[0], samples[1]]);
  }
  return { out, gains, lookahead: state.lookahead };
}

const sine = (amplitude: number, frequency = 220) => (frame: number) =>
  amplitude * Math.sin((2 * Math.PI * frequency * frame) / RATE);

describe("limiter", () => {
  it("passes a quiet signal unchanged, only delayed by the look-ahead", () => {
    const wave = sine(0.5);
    const { out, lookahead } = run((frame) => [wave(frame), -wave(frame)], 4800);
    expect(lookahead).toBe(144);
    for (let frame = lookahead; frame < out.length; frame += 1) {
      expect(out[frame][0]).toBeCloseTo(wave(frame - lookahead), 6);
      expect(out[frame][1]).toBeCloseTo(-wave(frame - lookahead), 6);
    }
  });

  it("never lets a sample past the ceiling, even a sudden hit", () => {
    let random = 7;
    const noise = () => {
      random = (random * 16807) % 2147483647;
      return random / 2147483647 - 0.5;
    };
    const signal = (frame: number): [number, number] => {
      // Quiet, then a hit four times over the ceiling, a loud chord, single-sample spikes.
      if (frame === 6000 || frame === 20_000) {
        return [3.5, -0.2];
      }
      if (frame > 9000 && frame < 15_000) {
        return [sine(1.6)(frame) + noise(), sine(1.2, 330)(frame)];
      }
      return [sine(0.3)(frame), sine(0.3)(frame)];
    };
    const { out } = run(signal, 30_000);
    const peak = Math.max(...out.map(([left, right]) => Math.max(Math.abs(left), Math.abs(right))));
    expect(peak).toBeLessThanOrEqual(CEILING + 1e-6);
  });

  it("turns down smoothly before a hit, not in a jump", () => {
    const { gains, lookahead } = run((frame) => (frame === 2000 ? [2, 2] : [0.1, 0.1]), 4000);
    const steps = gains.slice(1).map((gain, index) => Math.abs(gain - gains[index]));
    // Down to 0.445 over the look-ahead: about 0.4 % per frame, never all at once.
    expect(Math.max(...steps)).toBeLessThan(0.01);
    expect(Math.min(...gains)).toBeCloseTo(CEILING / 2, 4);
    // The gain is already down when the hit comes out of the delay.
    expect(gains[2000 + lookahead]).toBeCloseTo(CEILING / 2, 4);
  });

  it("comes back up with the release time after the loud part", () => {
    const { gains } = run((frame) => (frame < 4800 ? [sine(2)(frame), 0] : [sine(0.2)(frame), 0]), 48_000);
    expect(gains[4700]).toBeLessThan(0.5);
    // Released over 80 ms: most of the way back after 0.3 s, fully after a second.
    expect(gains[4800 + 14_400]).toBeGreaterThan(0.95);
    expect(gains[47_999]).toBeCloseTo(1, 4);
  });

  it("gives silence for a channel it was not set up for", () => {
    const state = limiterState(RATE, 1, 0.003, 0.08);
    const samples = new Float32Array([0.5, 0.5]);
    stepLimiter(state, samples, CEILING);
    expect(samples[1]).toBe(0);
  });
});
