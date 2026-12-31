import { describe, expect, it } from "vitest";
import {
  CLIP_DB,
  METER_FLOOR_DB,
  dbToGain,
  formatDb,
  GUITAR_GAIN_DB,
  hasLatencyChanged,
  inputConstraints,
  isClipping,
  isSameOutput,
  meterFill,
  peakOf,
  peakToDb,
  pickInputDevice,
  reportedRoundTripMs,
} from "./inputSignal";

describe("guitar input levels", () => {
  it("reads peaks as dBFS, with silence at the meter floor", () => {
    expect(peakToDb(1)).toBe(0);
    expect(peakToDb(0.5)).toBeCloseTo(-6.02, 2);
    expect(peakToDb(0.1)).toBeCloseTo(-20, 5);
    expect(peakToDb(0)).toBe(METER_FLOOR_DB);
    expect(peakToDb(1e-9)).toBe(METER_FLOOR_DB);
    expect(peakToDb(Number.NaN)).toBe(METER_FLOOR_DB);
  });

  it("fills the meter from the floor to 0 dBFS", () => {
    expect(meterFill(METER_FLOOR_DB)).toBe(0);
    expect(meterFill(-30)).toBeCloseTo(0.5);
    expect(meterFill(0)).toBe(1);
    expect(meterFill(6)).toBe(1);
  });

  it("warns of clipping just below full scale", () => {
    expect(isClipping(CLIP_DB)).toBe(true);
    expect(isClipping(-0.2)).toBe(true);
    expect(isClipping(-3)).toBe(false);
  });

  it("finds the peak magnitude, negative samples included", () => {
    expect(peakOf(new Float32Array([0.1, -0.7, 0.3]))).toBeCloseTo(0.7);
    expect(peakOf(new Float32Array(4))).toBe(0);
  });
});

describe("guitar volume", () => {
  it("converts dB to gain and boosts the guitar by default", () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(dbToGain(12)).toBeCloseTo(3.98, 2);
    expect(GUITAR_GAIN_DB.default).toBeGreaterThan(0);
    expect(GUITAR_GAIN_DB.default).toBeLessThanOrEqual(GUITAR_GAIN_DB.max);
  });

  it("shows the volume with its sign", () => {
    expect(formatDb(12)).toBe("+12 dB");
    expect(formatDb(0)).toBe("0 dB");
    expect(formatDb(-6.4)).toBe("-6 dB");
  });
});

describe("guitar input device", () => {
  it("asks for the raw signal on both channels, without voice processing", () => {
    const audio = inputConstraints("abc").audio as MediaTrackConstraints;
    expect(audio).toMatchObject({
      deviceId: { exact: "abc" },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
    });
    expect((inputConstraints(null).audio as MediaTrackConstraints).deviceId).toBeUndefined();
  });

  it("prefers the device asked for, then an audio interface, then the first", () => {
    const devices = [
      { deviceId: "mic", label: "MacBook Pro Microphone" },
      { deviceId: "scarlett", label: "Scarlett 2i2 4th Gen" },
    ];
    expect(pickInputDevice(devices, "mic")).toBe("mic");
    expect(pickInputDevice(devices, null)).toBe("scarlett");
    expect(pickInputDevice(devices, "gone")).toBe("scarlett");
    expect(pickInputDevice([devices[0]], null)).toBe("mic");
    expect(pickInputDevice([], null)).toBeNull();
  });

  it("tells a change of the output's latency from its wobble, and another output from the one measured", () => {
    expect(hasLatencyChanged(0.12, 0.128)).toBe(false);
    expect(hasLatencyChanged(0, 0.03)).toBe(true);
    expect(hasLatencyChanged(0.25, 0.012)).toBe(true);
    expect(isSameOutput(0.006, 0.03)).toBe(true);
    expect(isSameOutput(0.012, 0.126)).toBe(false);
    expect(isSameOutput(0.25, 0.012)).toBe(false);
  });

  it("adds the reported input and output latency into a round trip", () => {
    expect(
      reportedRoundTripMs({ sampleRate: 48_000, inputSampleRate: 48_000, inputLatency: 0.005, outputLatency: 0.0107 }),
    ).toBe(16);
    expect(reportedRoundTripMs({ sampleRate: 48_000, inputSampleRate: null, inputLatency: null, outputLatency: 0.01 })).toBe(10);
  });
});
