import { afterEach, describe, expect, it, vi } from "vitest";
import { OutputGroup, syncedOutputProcessor, type GroupMember } from "./syncedOutput";

class Member implements GroupMember {
  playing = false;
  running = false;
  hasSamples = false;
  soundsUntil = 0;
  startedAt: number | null = null;
  stops = 0;
  constructor(private readonly group: OutputGroup) {}
  start(frame: number) {
    this.running = true;
    this.startedAt = frame;
  }
  stop() {
    this.running = false;
    this.stops += 1;
  }
  set(change: Partial<Pick<Member, "playing" | "running" | "hasSamples" | "soundsUntil">>) {
    Object.assign(this, change);
    this.group.update();
  }
}

function setup(count: number) {
  const timers: Array<{ callback: () => void; cleared: boolean }> = [];
  const clock = { frame: 1000, rate: 48_000 };
  const group = new OutputGroup(() => clock, {
    setTimeout: (callback) => {
      const timer = { callback, cleared: false };
      timers.push(timer);
      return timer as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (id) => {
      (id as unknown as { cleared: boolean }).cleared = true;
    },
  });
  const members = Array.from({ length: count }, () => new Member(group));
  members.forEach((member) => group.add(member));
  const runTimers = () => timers.splice(0).filter((timer) => !timer.cleared).forEach((timer) => timer.callback());
  return { clock, group, members, runTimers, timers };
}

describe("OutputGroup", () => {
  it("starts a single output as soon as it can, on the next render quantum", () => {
    const { members } = setup(1);
    members[0].set({ playing: true, hasSamples: true });
    expect(members[0].startedAt).toBe(1024);
  });

  it("starts every output on one frame, a little ahead, once all play and have samples", () => {
    const { members } = setup(3);
    members[0].set({ playing: true, hasSamples: true });
    members[1].set({ playing: true, hasSamples: true });
    expect(members.every((member) => member.startedAt === null)).toBe(true);
    members[2].set({ playing: true });
    expect(members[2].startedAt).toBeNull();
    members[2].set({ hasSamples: true });
    const frames = members.map((member) => member.startedAt);
    expect(new Set(frames).size).toBe(1);
    // 20 ms ahead of frame 1000 at 48 kHz, on a 128-frame boundary.
    expect(frames[0]).toBe(Math.ceil((1000 + 960) / 128) * 128);
  });

  it("after a jump, waits until every output has stopped and refilled, then starts them together", () => {
    const { clock, members } = setup(2);
    members.forEach((member) => member.set({ playing: true, hasSamples: true }));
    clock.frame = 50_000;
    members[0].set({ running: false, hasSamples: false });
    members[0].set({ hasSamples: true });
    expect(members[0].running).toBe(false);
    members[1].set({ running: false, hasSamples: false });
    members[1].set({ hasSamples: true });
    expect(members[0].startedAt).toBe(members[1].startedAt);
    expect(members[0].startedAt).toBeGreaterThan(50_000);
  });

  it("stops all and asks for a restart when one output stopped alone", () => {
    const { group, members, runTimers } = setup(2);
    const outOfStep = vi.fn();
    group.onOutOfStep = outOfStep;
    members.forEach((member) => member.set({ playing: true, hasSamples: true }));
    members[0].set({ running: false });
    expect(outOfStep).not.toHaveBeenCalled();
    runTimers();
    expect(outOfStep).toHaveBeenCalledTimes(1);
    expect(members.every((member) => !member.running)).toBe(true);
  });

  it("does not restart anything when the others follow in time", () => {
    const { group, members, runTimers } = setup(2);
    const outOfStep = vi.fn();
    group.onOutOfStep = outOfStep;
    members.forEach((member) => member.set({ playing: true, hasSamples: true }));
    members[0].set({ running: false, hasSamples: false });
    members[1].set({ running: false, hasSamples: false });
    runTimers();
    expect(outOfStep).not.toHaveBeenCalled();
  });

  it("a paused group starts nothing, and a removed output no longer holds the others back", () => {
    const { group, members } = setup(2);
    members[0].set({ playing: true, hasSamples: true });
    expect(members[0].startedAt).toBeNull();
    group.remove(members[1]);
    expect(members[0].startedAt).not.toBeNull();
  });

  it("tells listeners each start and stop of the run, and starts ahead when someone listens", () => {
    const { clock, group, members } = setup(1);
    const events: unknown[] = [];
    const unsubscribe = group.addRunListener((event) => events.push(event));
    members[0].set({ playing: true, hasSamples: true });
    // 20 ms ahead of frame 1000, on a render quantum: the start can be scheduled on exactly.
    expect(members[0].startedAt).toBe(Math.ceil((1000 + 960) / 128) * 128);
    clock.frame = 9000;
    members[0].set({ running: false, hasSamples: false });
    members[0].set({ hasSamples: true });
    expect(events).toEqual([
      { kind: "start", frame: 2048 },
      { kind: "stop", frame: 9000 },
      { kind: "start", frame: Math.ceil((9000 + 960) / 128) * 128 },
    ]);
    unsubscribe();
    members[0].set({ playing: false, running: false });
    expect(events).toHaveLength(3);
  });

  it("reports one stop when a group stops member by member", () => {
    const { group, members } = setup(2);
    const kinds: string[] = [];
    group.addRunListener((event) => kinds.push(event.kind));
    members.forEach((member) => member.set({ playing: true, hasSamples: true }));
    members[0].set({ running: false, hasSamples: false });
    members[1].set({ running: false, hasSamples: false });
    expect(kinds).toEqual(["start", "stop"]);
  });

  it("starts the music on the frame the count-in ends at, for every output", () => {
    const { clock, members } = setup(2);
    members.forEach((member) => member.set({ playing: true, hasSamples: true }));
    clock.frame = 90_000;
    members.forEach((member) => member.set({ running: false, hasSamples: false, soundsUntil: 97_001 }));
    members.forEach((member) => member.set({ hasSamples: true }));
    expect(members.map((member) => member.startedAt)).toEqual([97_001, 97_001]);
  });

  it("starts the music as soon as it can when its samples came after the count-in", () => {
    const { clock, members } = setup(1);
    members[0].set({ playing: true, hasSamples: true });
    members[0].set({ running: false, hasSamples: false, soundsUntil: 97_001 });
    clock.frame = 98_000;
    members[0].set({ hasSamples: true });
    expect(members[0].startedAt).toBe(Math.ceil(98_000 / 128) * 128);
  });
});

describe("the synced-output node", () => {
  afterEach(() => vi.unstubAllGlobals());

  type Message = { cmd: string; frames?: number; soundsUntil?: number };
  interface Node {
    port: { onmessage: (event: { data: object }) => void };
    process(inputs: [], outputs: Float32Array[][]): boolean;
  }

  /** The node on a clock of its own: 1000 frames a second, so a frame is a millisecond. */
  function makeNode() {
    let Processor: (new (options: object) => Node) | null = null;
    const messages: Message[] = [];
    vi.stubGlobal("sampleRate", 1000);
    vi.stubGlobal("AudioWorkletProcessor", class {
      port = { onmessage: null, postMessage: (message: Message) => messages.push(message) };
    });
    vi.stubGlobal("registerProcessor", (_name: string, made: new (options: object) => Node) => {
      Processor = made;
    });
    syncedOutputProcessor();
    const node = new Processor!({ processorOptions: { bufferMs: 1000, countInLeadMs: 200 } });
    let frame = 0;
    const heard: number[] = [];
    return {
      messages,
      heard,
      send: (data: object) => node.port.onmessage({ data }),
      add: (frames: number, level: number) =>
        node.port.onmessage({ data: { cmd: "add", samples: new Float32Array(frames * 2).fill(level) } }),
      run: (blocks: number) => {
        for (let index = 0; index < blocks; index += 1) {
          const output = [new Float32Array(128), new Float32Array(128)];
          vi.stubGlobal("currentFrame", frame);
          node.process([], [output]);
          heard.push(...output[0]);
          frame += 128;
        }
      },
      played: () => messages.filter(({ cmd }) => cmd === "played").reduce((sum, { frames }) => sum + frames!, 0),
    };
  }

  it("reports a count-in as played 200 ms early, plays it to its end and joins the music to it", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1, countIn: true });
    node.add(1000, 0.25);
    node.send({ cmd: "start", frame: 0 });
    node.run(1);
    expect(node.played()).toBe(328);
    node.run(6);
    // 896 of the 1000 frames are played; alphaSynth has heard of them all and moves on.
    expect(node.played()).toBe(1000);
    node.send({ cmd: "reset", epoch: 2 });
    expect(node.messages.find(({ cmd }) => cmd === "halted")?.soundsUntil).toBe(1000);
    node.add(500, 0.5);
    node.send({ cmd: "start", frame: 1000 });
    node.run(2);
    expect(node.heard.findIndex((level) => level !== 0.25)).toBe(1000);
    expect(node.heard.slice(1000).every((level) => level === 0.5)).toBe(true);
    // The music is reported as it plays, not early.
    expect(node.played()).toBe(1000 + 152);
  });

  it("drops what it held at a jump in the music, and reports only what it played", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1, countIn: false });
    node.add(1000, 0.25);
    node.send({ cmd: "start", frame: 0 });
    node.run(2);
    expect(node.played()).toBe(256);
    node.send({ cmd: "reset", epoch: 2 });
    node.run(1);
    expect(node.messages.find(({ cmd }) => cmd === "halted")?.soundsUntil).toBe(0);
    expect(node.heard.slice(256).every((level) => level === 0)).toBe(true);
  });

  it("is ready with less than a full buffer once there is no more to come", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1 });
    node.add(100, 0.25);
    expect(node.messages.some(({ cmd }) => cmd === "ready")).toBe(false);
    node.add(0, 0);
    expect(node.messages.at(-1)).toMatchObject({ cmd: "ready", ready: true });
  });

  it("is not ready with nothing at all, nor because the sound before a jump had ended", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1 });
    node.add(0, 0);
    node.send({ cmd: "reset", epoch: 2 });
    node.add(100, 0.25);
    expect(node.messages.some(({ cmd }) => cmd === "ready")).toBe(false);
  });

  it("falls silent at once when paused at the end of the count-in", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1, countIn: true });
    node.add(1000, 0.25);
    node.send({ cmd: "start", frame: 0 });
    node.run(7);
    node.send({ cmd: "reset", epoch: 2 });
    node.send({ cmd: "clear", epoch: 3 });
    node.run(1);
    expect(node.heard.slice(896).every((level) => level === 0)).toBe(true);
  });
});
