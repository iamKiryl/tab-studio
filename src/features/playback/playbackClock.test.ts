import { describe, expect, it } from "vitest";
import type { Song } from "../../types/song";
import {
  BACKWARD_JUMP_BEATS,
  MAX_EXTRAPOLATION_SECONDS,
  audioElapsedSeconds,
  countInClicksLeft,
  countInPlan,
  heardReport,
  interpolateReportedBeat,
  keepBeatMonotonic,
  settleLatency,
} from "./playbackClock";

// 4/4 at 120 BPM, then 60 BPM from beat 4.
const song: Song = {
  id: "clock-test",
  title: "Clock Test",
  artist: "Test",
  tempo: 120,
  tempoChanges: [{ beat: 4, bpm: 60 }],
  timeSignature: { beatsPerMeasure: 4, beatUnit: 4 },
  sections: [],
  tracks: [
    {
      id: "track",
      name: "Track",
      instrument: "guitar",
      color: "#000000",
      muted: false,
      solo: false,
      measures: [
        { number: 1, events: [] },
        { number: 2, events: [] },
      ],
    },
  ],
};

describe("synth position interpolation", () => {
  it("moves the last report forward by the time since it arrived", () => {
    const report = { beat: 1, receivedAt: 10 };
    expect(interpolateReportedBeat(song, report, 10.1, 1)).toBeCloseTo(1.2);
    expect(interpolateReportedBeat(song, report, 10.1, 0.5)).toBeCloseTo(1.1);
  });

  it("follows a tempo change between reports", () => {
    // 0.1 s reaches beat 4 at 120 BPM, the next 0.1 s is 0.1 beat at 60 BPM.
    const report = { beat: 3.8, receivedAt: 0 };
    expect(interpolateReportedBeat(song, report, 0.2, 1)).toBeCloseTo(4.1);
  });

  it("subtracts the output latency so the cursor shows what is heard", () => {
    const report = { beat: 2, receivedAt: 5 };
    expect(interpolateReportedBeat(song, report, 5, 1, 0.05)).toBeCloseTo(1.9);
    // Across the tempo change: 0.1 s back from beat 4.05 is 0.05 beat at 60 BPM plus 0.1 beat at 120.
    expect(interpolateReportedBeat(song, { beat: 4.05, receivedAt: 0 }, 0, 1, 0.1)).toBeCloseTo(3.9);
  });

  it("stops extrapolating when reports stop arriving", () => {
    const report = { beat: 0, receivedAt: 0 };
    const capped = interpolateReportedBeat(song, report, MAX_EXTRAPOLATION_SECONDS, 1);
    expect(interpolateReportedBeat(song, report, 3, 1)).toBeCloseTo(capped);
  });

  it("ignores a clock that runs behind the report", () => {
    expect(interpolateReportedBeat(song, { beat: 2, receivedAt: 5 }, 4.9, 1)).toBeCloseTo(2);
  });
});

describe("loop end", () => {
  it("shows the end of the pass for as long as it is still heard", () => {
    const lastReport = { performanceBeat: 7.9, receivedAt: 10, startedFrom: 4, speed: 1 };
    const next = { performanceBeat: 4.1, receivedAt: 10.2, startedFrom: 4, speed: 1.05 };
    const passEnd = { lastReport, wrappedAt: 10.05 };
    expect(heardReport(next, passEnd, 10.2, 0.25)).toBe(lastReport);
    expect(heardReport(next, passEnd, 10.31, 0.25)).toBe(next);
    expect(heardReport(next, null, 10.2, 0.25)).toBe(next);
  });
});

describe("output latency", () => {
  it("takes the first reading and any smaller one at once", () => {
    expect(settleLatency(null, 0.12, 0)).toBe(0.12);
    expect(settleLatency(0.12, 0.03, 0.016)).toBe(0.03);
  });

  it("grows no faster than time passes, so the cursor stands still and never steps back", () => {
    const report = { beat: 0, receivedAt: 0 };
    let latency = settleLatency(null, 0, 0);
    let shown = 0;
    for (let frame = 1; frame <= 15; frame += 1) {
      const now = frame / 60;
      // Known only from the sixth frame on.
      latency = settleLatency(latency, frame < 6 ? 0 : 0.1, 1 / 60);
      const beat = interpolateReportedBeat(song, report, now, 1, latency);
      expect(beat).toBeGreaterThanOrEqual(shown - 1e-9);
      shown = beat;
    }
    expect(latency).toBeCloseTo(0.1);
    expect(shown).toBeCloseTo(0.3);
  });
});

describe("shown position", () => {
  it("never steps back by jitter but lets real jumps through", () => {
    expect(keepBeatMonotonic(null, 3)).toBe(3);
    expect(keepBeatMonotonic(3, 3.1)).toBe(3.1);
    expect(keepBeatMonotonic(3, 3 - BACKWARD_JUMP_BEATS / 2)).toBe(3);
    expect(keepBeatMonotonic(8, 0)).toBe(0);
  });
});

describe("audio clock elapsed time", () => {
  it("counts only audio output time and falls back when a reading is missing", () => {
    expect(audioElapsedSeconds(1, 1.25)).toBeCloseTo(0.25);
    expect(audioElapsedSeconds(1.25, 1.2)).toBe(0);
    expect(audioElapsedSeconds(null, 1)).toBeNull();
    expect(audioElapsedSeconds(1, null)).toBeNull();
  });
});

describe("count-in", () => {
  it("counts one measure at the tempo and speed where playback starts", () => {
    expect(countInPlan(song, 0, 1)).toEqual({ clicks: 4, secondsPerClick: 0.5 });
    expect(countInPlan(song, 4, 1)).toEqual({ clicks: 4, secondsPerClick: 1 });
    expect(countInPlan(song, 0, 0.5)).toEqual({ clicks: 4, secondsPerClick: 1 });
    expect(countInPlan(song, 0, 1.25).secondsPerClick).toBeCloseTo(0.4);
  });

  it("clicks the beat unit of the time signature", () => {
    const sixEight: Song = {
      ...song,
      tempoChanges: [],
      timeSignature: { beatsPerMeasure: 6, beatUnit: 8 },
    };
    expect(countInPlan(sixEight, 0, 1)).toEqual({ clicks: 6, secondsPerClick: 0.25 });
  });

  it("shows the clicks still to come", () => {
    const plan = { clicks: 4, secondsPerClick: 0.5 };
    expect([-0.1, 0, 0.49, 0.5, 1.2, 1.99, 2].map((t) => countInClicksLeft(plan, t))).toEqual([
      4, 4, 4, 3, 2, 1, 0,
    ]);
  });
});
