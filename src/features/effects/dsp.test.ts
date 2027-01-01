import { describe, expect, it } from "vitest";
import {
  delaySeconds,
  driveCurve,
  DRIVE_CURVES,
  gateSettings,
  inBandGainDb,
  levelDb,
  placeOnPanner,
  reverbImpulse,
  sideGains,
  stepGate,
  unpannedGain,
} from "./dsp";
import { clampParam, effectParams, EFFECT_KINDS, EFFECTS } from "./effects";

describe("drive curves", () => {
  it.each(DRIVE_CURVES)("%s keeps silence silent, stays within ±1 and rises", (curve) => {
    const shape = driveCurve(curve, 1025);
    expect(shape[512]).toBe(0);
    expect(Math.max(...shape)).toBeLessThanOrEqual(1);
    expect(Math.min(...shape)).toBeGreaterThanOrEqual(-1);
    for (let index = 1; index < shape.length; index += 1) {
      expect(shape[index]).toBeGreaterThanOrEqual(shape[index - 1]);
    }
  });

  it("shapes harder from overdrive to fuzz", () => {
    // How far a quarter-level input is pushed up.
    const at = (curve: (typeof DRIVE_CURVES)[number]) => driveCurve(curve, 1025)[Math.round(512 + 0.25 * 512)];
    expect(at("overdrive")).toBeLessThan(at("distortion"));
    expect(at("distortion")).toBeLessThan(at("fuzz"));
  });

  it("clips distortion unevenly, for even harmonics", () => {
    const shape = driveCurve("distortion", 1025);
    expect(Math.abs(shape[512 + 200])).not.toBeCloseTo(Math.abs(shape[512 - 200]), 2);
    const overdrive = driveCurve("overdrive", 1025);
    expect(Math.abs(overdrive[512 + 200])).toBeCloseTo(Math.abs(overdrive[512 - 200]), 5);
  });
});

describe("delay time", () => {
  it("is free in ms, or a note length at the song's tempo", () => {
    expect(delaySeconds(350, 0, 120)).toBeCloseTo(0.35);
    expect(delaySeconds(350, 1, 120)).toBeCloseTo(0.5); // 1/4 at 120
    expect(delaySeconds(350, 2, 100)).toBeCloseTo(0.45); // dotted 1/8 at 100
    expect(delaySeconds(350, 3, 120)).toBeCloseTo(0.25); // 1/8
    expect(delaySeconds(350, 4, 90)).toBeCloseTo(0.4444, 3); // 1/4 triplet
    expect(delaySeconds(350, 5, 120)).toBeCloseTo(0.125); // 1/16
  });

  it("stays within what the delay can hold", () => {
    expect(delaySeconds(5000, 0, 120)).toBe(2);
    expect(delaySeconds(350, 1, 20)).toBe(2);
    expect(delaySeconds(0, 0, 120)).toBeGreaterThan(0);
    expect(delaySeconds(350, 1, 0)).toBeCloseTo(0.35);
  });
});

describe("generated reverb", () => {
  it("is as long as asked, starts after a pre-delay and dies away", () => {
    const [left, right] = reverbImpulse(48_000, 2, 0.5);
    expect(left).toHaveLength(96_000);
    expect(left.slice(0, 480).every((sample) => sample === 0)).toBe(true);
    const energy = (from: number, to: number) => left.slice(from, to).reduce((sum, sample) => sum + sample * sample, 0);
    expect(energy(48_000, 96_000)).toBeLessThan(energy(0, 48_000) / 100);
    expect(left).not.toEqual(right);
  });

  it("is the same for the same settings, and about as loud whatever the size", () => {
    expect(reverbImpulse(48_000, 1)[0]).toEqual(reverbImpulse(48_000, 1)[0]);
    const energy = (seconds: number) => reverbImpulse(48_000, seconds)[0].reduce((sum, sample) => sum + sample * sample, 0);
    expect(energy(4) / energy(0.5)).toBeGreaterThan(0.5);
    expect(energy(4) / energy(0.5)).toBeLessThan(2);
  });
});

describe("noise gate step", () => {
  const rate = 48_000;
  const run = (samples: number[], settings = gateSettings(-50, 50, rate)) => {
    const state = { envelope: 0, gain: 0, open: false, holdLeft: 0 };
    return samples.map((sample) => stepGate(state, sample, settings));
  };

  it("stays shut on noise below the threshold", () => {
    const noise = Array.from({ length: 4800 }, (_, index) => 0.001 * Math.sin(index));
    expect(Math.max(...run(noise))).toBeLessThan(0.001);
  });

  it("opens within a couple of ms on a note, and closes after it with hold and release", () => {
    const note = Array.from({ length: 9600 }, (_, index) => 0.3 * Math.sin((2 * Math.PI * 220 * index) / rate));
    const silence = Array.from({ length: 24_000 }, () => 0);
    const gains = run([...note, ...silence]);
    expect(gains[Math.round(0.005 * rate)]).toBeGreaterThan(0.95);
    expect(gains[9600 + Math.round(0.03 * rate)]).toBeGreaterThan(0.9); // held
    expect(gains.at(-1)).toBeLessThan(0.01); // released
  });

  it("does not chatter when the level hovers at the threshold", () => {
    const settings = gateSettings(-40, 50, rate);
    const level = settings.openLevel;
    // Just above, then a little below (above the close level): stays open.
    const gains = run([...Array(2000).fill(level * 1.1), ...Array(20_000).fill(level * 0.8)], settings);
    expect(gains.at(-1)).toBeGreaterThan(0.95);
  });
});

describe("levels", () => {
  it("measures a sound from a given moment on", () => {
    const sine = Float32Array.from({ length: 48_000 }, (_, index) => (index < 4800 ? 1 : Math.sin(index / 10)));
    expect(levelDb(sine, 4800)).toBeCloseTo(-3, 1);
    expect(levelDb(new Float32Array(100))).toBeLessThan(-200);
  });

  it("measures how loud a speaker makes a guitar, not what it does out of its range", () => {
    const impulse = (samples: number[]) => inBandGainDb(Float32Array.from(samples), 48_000);
    expect(impulse([1])).toBeCloseTo(0);
    expect(impulse([0, 0, 0.5])).toBeCloseTo(-6, 1);
    // The sum of neighbours doubles the lows and takes out only what is far above 5 kHz.
    expect(impulse([1, 1])).toBeCloseTo(6, 0);
    expect(impulse([])).toBeLessThan(-100);
  });
});

describe("a panned track through a mono amp", () => {
  const places = [-1, -0.6, 0, 0.25, 1];
  /** What the synthesizer does to the left and the right. */
  const synth = (pan: number) => [Math.sqrt((1 - pan) / 2), Math.sqrt((1 + pan) / 2)];

  it("goes in as loud as from the centre", () => {
    const mixed = places.map((pan) => ((synth(pan)[0] + synth(pan)[1]) / 2) * unpannedGain(pan));
    mixed.forEach((level) => expect(level).toBeCloseTo(Math.SQRT1_2));
    expect(unpannedGain(0)).toBeCloseTo(1);
  });

  it("has each side as loud, against the centre, as the synthesizer plays it", () => {
    for (const pan of places) {
      sideGains(pan).forEach((gain, side) => expect(gain * synth(0)[side]).toBeCloseTo(synth(pan)[side]));
    }
    expect(sideGains(0)).toEqual([1, 1]);
  });

  it("is put back where the synthesizer had it", () => {
    for (const pan of places) {
      const angle = ((placeOnPanner(pan) + 1) / 2) * (Math.PI / 2);
      expect(Math.cos(angle)).toBeCloseTo(synth(pan)[0]);
      expect(Math.sin(angle)).toBeCloseTo(synth(pan)[1]);
    }
  });
});

describe("effect parameters", () => {
  it("has defaults inside each range", () => {
    for (const kind of EFFECT_KINDS) {
      for (const spec of EFFECTS[kind].params) {
        expect(spec.default, `${kind}.${spec.id}`).toBeGreaterThanOrEqual(spec.min);
        expect(spec.default, `${kind}.${spec.id}`).toBeLessThanOrEqual(spec.max);
        expect(clampParam(spec, spec.default)).toBe(spec.default);
        if (spec.options) {
          expect(spec.options).toHaveLength(spec.max - spec.min + 1);
        }
      }
    }
  });

  it("clamps, steps and replaces bad values", () => {
    const ratio = EFFECTS.compressor.params.find((spec) => spec.id === "ratio")!;
    expect(clampParam(ratio, 50)).toBe(20);
    expect(clampParam(ratio, 0)).toBe(1);
    expect(clampParam(ratio, 4.3)).toBe(4.5);
    expect(clampParam(ratio, "loud")).toBe(4);
    expect(clampParam(ratio, Number.NaN)).toBe(4);
    expect(effectParams("delay", { time: 500, unknown: 3, mix: 400 })).toEqual({
      time: 500,
      sync: 0,
      feedback: 35,
      tone: 4000,
      mix: 100,
    });
  });
});
