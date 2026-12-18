import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSong } from "../../data/demoSong";

type ParamEvent = { type: string; value?: number; time: number };

class FakeParam {
  value = 1;
  events: ParamEvent[] = [];
  setValueAtTime(value: number, time: number) {
    this.events.push({ type: "set", value, time });
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.events.push({ type: "linear", value, time });
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.events.push({ type: "exp", value, time });
  }
  cancelAndHoldAtTime(time: number) {
    this.events.push({ type: "hold", time });
  }
  cancelScheduledValues(time: number) {
    this.events.push({ type: "cancel", time });
  }
}

const gains: Array<{ gain: FakeParam }> = [];
const sources: Array<{ stops: number[] }> = [];

class FakeNode {
  context: FakeAudioContext;
  constructor(context: FakeAudioContext) {
    this.context = context;
  }
  connect() {}
  disconnect() {}
  addEventListener() {}
}

class FakeSource extends FakeNode {
  frequency = new FakeParam();
  detune = new FakeParam();
  type = "sine";
  buffer: unknown = null;
  stops: number[] = [];
  start() {}
  stop(time = this.context.currentTime) {
    this.stops.push(time);
  }
}

class FakeAudioContext {
  currentTime = 5;
  sampleRate = 48_000;
  state = "running";
  destination = {};
  createOscillator() {
    const source = new FakeSource(this);
    sources.push(source);
    return source;
  }
  createBufferSource() {
    const source = new FakeSource(this);
    sources.push(source);
    return source;
  }
  createGain() {
    const node = Object.assign(new FakeNode(this), { gain: new FakeParam() });
    gains.push(node);
    return node;
  }
  createBiquadFilter() {
    return Object.assign(new FakeNode(this), {
      type: "lowpass",
      frequency: new FakeParam(),
      Q: new FakeParam(),
    });
  }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode(this), {
      threshold: new FakeParam(),
      knee: new FakeParam(),
      ratio: new FakeParam(),
      attack: new FakeParam(),
      release: new FakeParam(),
    });
  }
  createBuffer(_channels: number, length: number) {
    return { getChannelData: () => new Float32Array(length) };
  }
}

describe("oscillator engine stop", () => {
  beforeEach(() => {
    vi.resetModules();
    gains.length = 0;
    sources.length = 0;
    vi.stubGlobal("AudioContext", FakeAudioContext);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fades every playing sound to silence before stopping it, instead of cutting it", async () => {
    const { STOP_FADE_SECONDS, playNoteEventWithVolume, stopSongAudio } = await import("./audioEngine");
    const track = demoSong.tracks.find((candidate) => candidate.instrument === "guitar")!;
    const event = track.measures.flatMap((measure) => measure.events).find((candidate) => candidate.type === "fretted")!;
    playNoteEventWithVolume(track, event, 0.5, 1);
    expect(sources.length).toBeGreaterThan(0);
    const voiceGains = gains.filter((node) => node.gain.events.some((change) => change.type === "exp"));
    expect(voiceGains.length).toBeGreaterThan(0);

    stopSongAudio();

    const stopAt = 5 + STOP_FADE_SECONDS;
    for (const node of voiceGains) {
      const tail = node.gain.events.slice(-2);
      expect(tail).toEqual([
        { type: "hold", time: 5 },
        { type: "linear", value: 0, time: stopAt },
      ]);
    }
    for (const source of sources) {
      expect(source.stops.at(-1)).toBeCloseTo(stopAt);
    }
  });
});
