import { describe, expect, it, vi } from "vitest";
import { OUTPUT_FADE_SECONDS, installOutputFader, type FadeableOutput } from "./outputFader";

/** The song's master bus of the test being set up. */
const bus = vi.hoisted(() => ({ current: null as null | { connect(node: unknown): void } }));
vi.mock("./songLevel", () => ({
  songBusFor: (_context: unknown, speakers: unknown) => {
    bus.current!.connect(speakers);
    return bus.current;
  },
}));

class FakeParam {
  events: Array<{ type: string; value?: number; time: number }> = [];
  value = 1;
  cancelAndHoldAtTime(time: number) {
    this.events.push({ type: "hold", time });
  }
  cancelScheduledValues(time: number) {
    this.events.push({ type: "cancel", time });
  }
  setValueAtTime(value: number, time: number) {
    this.events.push({ type: "set", value, time });
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.events.push({ type: "ramp", value, time });
  }
  lastTarget() {
    return [...this.events].reverse().find((event) => event.type !== "hold" && event.type !== "cancel");
  }
}

function setup() {
  const speakers = { name: "speakers" };
  const gain = new FakeParam();
  const songBus = {
    gain: new FakeParam(),
    connectedTo: null as unknown,
    connect(node: unknown) {
      this.connectedTo = node;
    },
  };
  const fader = {
    gain,
    connectedTo: null as unknown,
    connect(node: unknown) {
      this.connectedTo = node;
    },
    disconnect() {},
  };
  const context = {
    currentTime: 10,
    destination: speakers,
    createGain: () => fader,
  };
  bus.current = songBus;
  const calls: string[] = [];
  const added: Float32Array[] = [];
  const output = {
    context: context as unknown as BaseAudioContext,
    play: () => calls.push("play"),
    pause: () => calls.push("pause"),
    destroy: () => calls.push("destroy"),
    resetSamples: () => calls.push("reset"),
    addSamples: (samples: Float32Array) => {
      calls.push("add");
      added.push(samples);
    },
  } satisfies FadeableOutput;
  const timers: Array<{ callback: () => void; ms: number; cleared: boolean }> = [];
  installOutputFader(output, {
    setTimeout: (callback, ms) => {
      const timer = { callback, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (id) => {
      (id as { cleared: boolean }).cleared = true;
    },
  });
  const runTimers = () => {
    timers.splice(0).filter((timer) => !timer.cleared).forEach((timer) => timer.callback());
  };
  return { added, calls, context, fader, gain, output, runTimers, songBus, speakers, timers };
}

const loud = () => new Float32Array([0, 0.4, -0.3]);
const silent = () => new Float32Array(3);

describe("installOutputFader", () => {
  it("routes the output through a gain to the speakers", () => {
    const { context, fader, songBus, speakers } = setup();
    expect(fader.connectedTo).toBe(songBus);
    expect(songBus.connectedTo).toBe(speakers);
    expect(context.destination).toBe(fader);
  });

  it("fades out before stopping, instead of cutting the sound", () => {
    const { calls, gain, output, runTimers, timers } = setup();
    output.play();
    output.addSamples(loud());
    output.pause();
    expect(calls).toEqual(["play", "add"]);
    expect(gain.lastTarget()).toEqual({ type: "ramp", value: 0, time: 10 + OUTPUT_FADE_SECONDS });
    expect(timers[0].ms).toBeGreaterThanOrEqual(OUTPUT_FADE_SECONDS * 1000);
    runTimers();
    expect(calls).toEqual(["play", "add", "pause"]);
  });

  it("finishes a pending stop before playing again, and plays at full volume", () => {
    const { calls, gain, output } = setup();
    output.play();
    output.pause();
    output.play();
    expect(calls).toEqual(["play", "pause", "play"]);
    expect(gain.lastTarget()).toEqual({ type: "set", value: 1, time: 10 });
  });

  it("fades out, drops the buffer, then fades in, keeping samples from the new position in order", () => {
    const { added, calls, gain, output, runTimers } = setup();
    output.play();
    output.addSamples(loud());
    output.resetSamples();
    expect(gain.lastTarget()).toEqual({ type: "ramp", value: 0, time: 10 + OUTPUT_FADE_SECONDS });
    const first = loud();
    const second = loud();
    output.addSamples(first);
    output.addSamples(second);
    expect(calls).toEqual(["play", "add"]);
    runTimers();
    expect(calls).toEqual(["play", "add", "reset", "add", "add"]);
    expect(added.slice(1)).toEqual([first, second]);
    expect(gain.lastTarget()).toEqual({ type: "ramp", value: 1, time: 10 + OUTPUT_FADE_SECONDS });
  });

  it("drops the buffer at once when it holds only silence (the end of a count-in)", () => {
    const { calls, gain, output, timers } = setup();
    output.play();
    output.addSamples(silent());
    output.resetSamples();
    expect(calls).toEqual(["play", "add", "reset"]);
    expect(timers).toHaveLength(0);
    expect(gain.lastTarget()).toEqual({ type: "set", value: 1, time: 10 });
  });

  it("forgets samples queued for a jump that a second jump replaces", () => {
    const { added, calls, output, runTimers } = setup();
    output.play();
    output.addSamples(loud());
    output.resetSamples();
    output.addSamples(loud());
    output.resetSamples();
    const fromSecondJump = loud();
    output.addSamples(fromSecondJump);
    runTimers();
    expect(calls).toEqual(["play", "add", "reset", "add"]);
    expect(added.at(-1)).toBe(fromSecondJump);
  });

  it("tells the output of each reset asked for, so it does not start on samples about to go", () => {
    const { output } = setup();
    const pending = vi.fn();
    (output as FadeableOutput).resetPending = pending;
    output.play();
    output.addSamples(loud());
    output.resetSamples();
    expect(pending).toHaveBeenCalledTimes(1);
    // A second jump during the fade is one more, though the samples go only once.
    output.resetSamples();
    expect(pending).toHaveBeenCalledTimes(2);
  });

  it("shares one fader between the outputs of a context (a synthesizer per track)", () => {
    const { context, fader, output } = setup();
    let gains = 0;
    context.createGain = () => {
      gains += 1;
      return fader;
    };
    const disconnect = vi.spyOn(fader, "disconnect");
    const second = { ...output, destroy: () => {} } satisfies FadeableOutput;
    expect(installOutputFader(second)).toBe(fader);
    expect(gains).toBe(0);
    expect(context.destination).toBe(fader);
    second.destroy();
    expect(disconnect).not.toHaveBeenCalled();
    output.destroy();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
