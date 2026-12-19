import { describe, expect, it } from "vitest";
import { setSongLevel, songBusFor, songLevel } from "./songLevel";

function fakeContext() {
  const listeners: Array<() => void> = [];
  const context = {
    state: "running" as AudioContextState,
    currentTime: 3,
    createGain: () => ({
      gain: {
        value: 1,
        targets: [] as number[],
        setTargetAtTime(value: number) {
          this.targets.push(value);
        },
      },
      connectedTo: null as unknown,
      connect(node: unknown) {
        this.connectedTo = node;
      },
    }),
    addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
    close() {
      context.state = "closed";
      listeners.forEach((listener) => listener());
    },
  };
  return context;
}

type FakeBus = ReturnType<ReturnType<typeof fakeContext>["createGain"]>;

describe("song level", () => {
  it("puts one gain per context before the speakers, at the current level", () => {
    setSongLevel(0.5);
    const context = fakeContext();
    const speakers = {} as AudioNode;
    const bus = songBusFor(context as unknown as BaseAudioContext, speakers) as unknown as FakeBus;
    expect(bus.connectedTo).toBe(speakers);
    expect(bus.gain.value).toBe(0.5);
    expect(songBusFor(context as unknown as BaseAudioContext, speakers)).toBe(bus);
  });

  it("changes the level in every open context, and forgets closed ones", () => {
    const first = fakeContext();
    const second = fakeContext();
    const firstBus = songBusFor(first as unknown as BaseAudioContext, {} as AudioNode) as unknown as FakeBus;
    const secondBus = songBusFor(second as unknown as BaseAudioContext, {} as AudioNode) as unknown as FakeBus;
    second.close();
    setSongLevel(0.25);
    expect(songLevel()).toBe(0.25);
    expect(firstBus.gain.targets.at(-1)).toBe(0.25);
    expect(secondBus.gain.targets).toEqual([]);
    setSongLevel(1);
  });
});
