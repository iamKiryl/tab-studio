import { describe, expect, it } from "vitest";
import {
  MAX_TRACK_GAIN,
  TRACK_DB,
  formatLevelDb,
  formatPan,
  panFromMidi,
  panFromSlider,
  panToMidi,
  panToSlider,
  trackDbFromGain,
  trackGainFromDb,
} from "./mixLevels";

describe("track volume in dB", () => {
  it("0 dB plays the track as written; every 6 dB halves or doubles it", () => {
    expect(trackGainFromDb(0)).toBe(1);
    expect(trackGainFromDb(-6)).toBeCloseTo(0.501, 3);
    expect(trackGainFromDb(6)).toBeCloseTo(1.995, 3);
    expect(MAX_TRACK_GAIN).toBeCloseTo(1.995, 3);
  });

  it("the bottom of the slider is silence, and nothing goes past the top", () => {
    expect(trackGainFromDb(TRACK_DB.min)).toBe(0);
    expect(trackGainFromDb(-80)).toBe(0);
    expect(trackGainFromDb(Number.NaN)).toBe(0);
    expect(trackGainFromDb(20)).toBeCloseTo(MAX_TRACK_GAIN, 6);
  });

  it("steps evenly: equal slider moves change the gain by equal ratios", () => {
    const ratios = [-30, -20, -10, -4].map((db) => trackGainFromDb(db + 10) / trackGainFromDb(db));
    ratios.forEach((ratio) => expect(ratio).toBeCloseTo(ratios[0], 9));
  });

  it("turns a saved gain back into a slider position on its steps", () => {
    expect(trackDbFromGain(1)).toBe(0);
    expect(trackDbFromGain(0.9)).toBe(-1);
    expect(trackDbFromGain(0.5)).toBe(-6);
    expect(trackDbFromGain(0)).toBe(TRACK_DB.min);
    expect(trackDbFromGain(0.0001)).toBe(TRACK_DB.min);
    expect(trackDbFromGain(5)).toBe(TRACK_DB.max);
    [-40, -12.5, -3, 0, 2.5, 6].forEach((db) => expect(trackDbFromGain(trackGainFromDb(db))).toBe(db));
  });

  it("shows levels with a sign, and silence as −∞", () => {
    expect(formatLevelDb(0)).toBe("0.0 dB");
    expect(formatLevelDb(3)).toBe("+3.0 dB");
    expect(formatLevelDb(-6.5)).toBe("−6.5 dB");
    expect(formatLevelDb(-0.04)).toBe("0.0 dB");
    expect(formatLevelDb(-40, TRACK_DB.min)).toBe("−∞");
  });
});

describe("pan", () => {
  it("maps the slider's −100…100 to −1…1 and back", () => {
    expect(panFromSlider(-100)).toBe(-1);
    expect(panFromSlider(40)).toBe(0.4);
    expect(panFromSlider(300)).toBe(1);
    expect(panToSlider(-0.25)).toBe(-25);
    expect(panToSlider(2)).toBe(100);
  });

  it("names the side", () => {
    expect(formatPan(0)).toBe("C");
    expect(formatPan(-0.4)).toBe("L40");
    expect(formatPan(1)).toBe("R100");
  });

  it("maps to the MIDI pan controller with 64 as the centre", () => {
    expect(panToMidi(-1)).toBe(0);
    expect(panToMidi(0)).toBe(64);
    expect(panToMidi(1)).toBe(127);
    expect(panFromMidi(64)).toBe(0);
    expect(panFromMidi(0)).toBe(-1);
    expect(panFromMidi(127)).toBe(1);
    [-1, -0.5, 0, 0.5, 1].forEach((pan) => expect(panFromMidi(panToMidi(pan))).toBeCloseTo(pan, 1));
  });
});
