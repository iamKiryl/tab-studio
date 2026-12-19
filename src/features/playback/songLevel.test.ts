import { describe, expect, it, vi } from "vitest";
import { setMasterRoom, setMasterVolume, setSongLevel, songBusFor, songLevel } from "./songLevel";

interface FakeNode {
  kind: string;
  gain: { value: number; targets: number[]; setTargetAtTime(value: number): void };
  outputs: FakeNode[];
  connect(node: FakeNode): void;
  disconnect(node?: FakeNode): void;
  buffer?: unknown;
  normalize?: boolean;
}

function fakeNode(kind: string): FakeNode {
  return {
    kind,
    gain: {
      value: 1,
      targets: [],
      setTargetAtTime(value: number) {
        this.targets.push(value);
      },
    },
    outputs: [],
    connect(node) {
      this.outputs.push(node);
    },
    disconnect(node) {
      this.outputs = node ? this.outputs.filter((output) => output !== node) : [];
    },
  };
}

/** A context without audio worklets: the bus has no limiter, as in an old browser. */
function fakeContext() {
  const listeners: Array<() => void> = [];
  const context = {
    state: "running" as AudioContextState,
    currentTime: 3,
    sampleRate: 8000,
    createGain: () => fakeNode("gain"),
    createConvolver: () => fakeNode("convolver"),
    createBuffer: () => ({ copyToChannel: vi.fn() }),
    addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
    close() {
      context.state = "closed";
      listeners.forEach((listener) => listener());
    },
  };
  return context;
}

function busOf(context: ReturnType<typeof fakeContext>, speakers: FakeNode) {
  const volume = songBusFor(context as unknown as BaseAudioContext, speakers as unknown as AudioNode) as unknown as FakeNode;
  const sum = volume.outputs[0];
  const level = sum.outputs[0];
  return { volume, sum, level };
}

describe("song master bus", () => {
  it("runs master volume → sum → song level → speakers, one bus per context", () => {
    setSongLevel(0.5);
    setMasterVolume(0.8);
    const context = fakeContext();
    const speakers = fakeNode("speakers");
    const { volume, sum, level } = busOf(context, speakers);
    expect(volume.gain.value).toBe(0.8);
    expect(sum.kind).toBe("gain");
    expect(level.gain.value).toBe(0.5);
    expect(level.outputs).toEqual([speakers]);
    expect(songBusFor(context as unknown as BaseAudioContext, speakers as unknown as AudioNode)).toBe(volume);
    setSongLevel(1);
    setMasterVolume(1);
  });

  it("changes levels in every open context, and forgets closed ones", () => {
    const first = fakeContext();
    const second = fakeContext();
    const firstBus = busOf(first, fakeNode("speakers"));
    const secondBus = busOf(second, fakeNode("speakers"));
    second.close();
    setSongLevel(0.25);
    setMasterVolume(0.5);
    expect(songLevel()).toBe(0.25);
    expect(firstBus.level.gain.targets.at(-1)).toBe(0.25);
    expect(firstBus.volume.gain.targets.at(-1)).toBe(0.5);
    expect(secondBus.level.gain.targets).toEqual([]);
    setSongLevel(1);
    setMasterVolume(1);
  });

  it("adds the room only once it is turned up, as a send from the volume into the sum", () => {
    setMasterRoom(0);
    const context = fakeContext();
    const { volume, sum } = busOf(context, fakeNode("speakers"));
    expect(volume.outputs.map((node) => node.kind)).toEqual(["gain"]);

    setMasterRoom(0.5);
    const convolver = volume.outputs.find((node) => node.kind === "convolver")!;
    expect(convolver.normalize).toBe(false);
    const send = convolver.outputs[0];
    expect(send.outputs).toEqual([sum]);
    expect(send.gain.targets.at(-1)).toBeCloseTo(0.2);

    setMasterRoom(3);
    expect(send.gain.targets.at(-1)).toBeCloseTo(0.4);
    setMasterRoom(0);
    expect(send.gain.targets.at(-1)).toBe(0);
  });

  it("a bus made while the room is up starts with it", () => {
    setMasterRoom(0.25);
    const { volume } = busOf(fakeContext(), fakeNode("speakers"));
    const send = volume.outputs.find((node) => node.kind === "convolver")!.outputs[0];
    expect(send.gain.value).toBeCloseTo(0.1);
    setMasterRoom(0);
  });
});
