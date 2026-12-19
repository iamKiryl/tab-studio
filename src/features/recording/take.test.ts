import { describe, expect, it } from "vitest";
import { cutSegments, encodeWav, extractFrames, pickSegment, takeSeconds, type InputChunk, type Take } from "./take";
import { firstOnset } from "./rackLatency";

const RATE = 1000;
/** Input whose sample at frame F is F itself: where a segment was cut from is readable. */
function rampInput(from: number, to: number, chunk = 100): InputChunk[] {
  const chunks: InputChunk[] = [];
  for (let frame = from; frame < to; frame += chunk) {
    chunks.push({ frame, samples: Float32Array.from({ length: Math.min(chunk, to - frame) }, (_, index) => frame + index) });
  }
  return chunks;
}

describe("extractFrames", () => {
  it("joins chunks and fills what is missing with silence", () => {
    const chunks = [
      { frame: 10, samples: Float32Array.from([1, 2, 3]) },
      { frame: 15, samples: Float32Array.from([4, 5]) },
    ];
    expect(Array.from(extractFrames(chunks, 9, 18))).toEqual([0, 1, 2, 3, 0, 0, 4, 5, 0]);
  });
});

describe("cutSegments", () => {
  const input = rampInput(0, 5000);

  it("takes each run's input a round trip later, and leaves the count-in out", () => {
    const runs = [
      { start: 100, stop: 600, tick: null, scoreBeat: 0, speed: 1 },
      { start: 700, stop: 1500, tick: 0, scoreBeat: 0, speed: 1 },
      { start: 1600, stop: null, tick: 3840, scoreBeat: 4, speed: 1 },
    ];
    const segments = cutSegments(input, runs, 40, 2600, RATE);
    expect(segments.map((segment) => [segment.tick, segment.samples[0], segment.samples.length])).toEqual([
      [0, 740, 800],
      [3840, 1640, 1000],
    ]);
  });

  it("ends a run at the next start if its stop was not heard, and drops very short runs", () => {
    const runs = [
      { start: 100, stop: null, tick: 0, scoreBeat: 0, speed: 1 },
      { start: 1000, stop: 1100, tick: 960, scoreBeat: 1, speed: 1 },
      { start: 1200, stop: null, tick: 0, scoreBeat: 0, speed: 0.75 },
    ];
    const segments = cutSegments(input, runs, 0, 2000, RATE);
    expect(segments.map((segment) => [segment.tick, segment.speed, segment.samples.length])).toEqual([
      [0, 1, 900],
      [0, 0.75, 800],
    ]);
  });
});

describe("pickSegment", () => {
  const segment = (tick: number, speed = 1) => ({ tick, scoreBeat: 0, speed, samples: new Float32Array(1) });
  const segments = [segment(0), segment(3840), segment(3840), segment(3840, 0.5)];

  it("plays the passes of a loop in order, each once", () => {
    const played = new Set<number>();
    const first = pickSegment(segments, played, { tick: 3841, speed: 1 }, 960);
    expect(first).toBe(1);
    played.add(first!);
    expect(pickSegment(segments, played, { tick: 3840, speed: 1 }, 960)).toBe(2);
    played.add(2);
    expect(pickSegment(segments, played, { tick: 3840, speed: 1 }, 960)).toBeNull();
  });

  it("needs the same place and speed", () => {
    expect(pickSegment(segments, new Set(), { tick: 3840 + 120, speed: 1 }, 960)).toBeNull();
    expect(pickSegment(segments, new Set(), { tick: 3840, speed: 0.5 }, 960)).toBe(3);
    expect(pickSegment(segments, new Set(), { tick: 0, speed: 0.75 }, 960)).toBeNull();
  });
});

describe("encodeWav", () => {
  it("writes a mono 16-bit PCM file of the segments one after another", () => {
    const take: Take = {
      songId: "song",
      createdAt: 0,
      sampleRate: 44_100,
      roundTripMs: 20,
      effectsLatencyMs: 0,
      segments: [
        { tick: 0, scoreBeat: 0, speed: 1, samples: Float32Array.from([0, 1, -1]) },
        { tick: 960, scoreBeat: 1, speed: 1, samples: Float32Array.from([2, 0.5]) },
      ],
    };
    const view = new DataView(encodeWav(take));
    const text = (from: number) => String.fromCharCode(...new Uint8Array(view.buffer, from, 4));
    expect([text(0), text(8), text(12), text(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(view.getUint32(4, true)).toBe(36 + 10);
    expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)]).toEqual([1, 1, 44_100, 16]);
    expect(view.getUint32(40, true)).toBe(10);
    const samples = Array.from({ length: 5 }, (_, index) => view.getInt16(44 + index * 2, true));
    expect(samples).toEqual([0, 32767, -32768, 32767, 16384]);
    expect(takeSeconds(take)).toBeCloseTo(5 / 44_100);
  });
});

describe("firstOnset", () => {
  it("finds where a click comes out, ignoring a quieter lead-in", () => {
    const samples = new Float32Array(100);
    samples[30] = 0.1;
    samples[42] = -0.9;
    samples[43] = 0.5;
    expect(firstOnset(samples, 10)).toBe(32);
    expect(firstOnset(new Float32Array(10), 0)).toBe(0);
  });
});
