import { afterEach, describe, expect, it, vi } from "vitest";
import { OutputGroup, SyncedOutput, syncedOutputProcessor, type GroupMember } from "./syncedOutput";

class Member implements GroupMember {
  playing = false;
  running = false;
  hasSamples = false;
  soundsUntil = 0;
  held = false;
  /** The frame it was last asked to stand still from, and to go on at. */
  heldFrom: number | null = null;
  releasedAt: number | null = null;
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
  hold(frame: number) {
    this.heldFrom = frame;
  }
  release(frame: number) {
    this.releasedAt = frame;
    this.held = false;
    this.running = true;
  }
  set(change: Partial<Pick<Member, "playing" | "running" | "hasSamples" | "soundsUntil" | "held">>) {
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
      { kind: "start", frame: 2048, resumed: false },
      { kind: "stop", frame: 9000, held: false },
      { kind: "start", frame: Math.ceil((9000 + 960) / 128) * 128, resumed: false },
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

  describe("standing still", () => {
    function playing(count: number) {
      const made = setup(count);
      const events: unknown[] = [];
      made.group.addRunListener((event) => events.push(event));
      made.members.forEach((member) => member.set({ playing: true, hasSamples: true }));
      events.length = 0;
      const stand = (frame: number) => {
        made.clock.frame = frame;
        made.members.forEach((member) => member.set({ running: false, held: true }));
      };
      return { ...made, events, stand };
    }

    it("holds every output on one frame, and starts none of them until it is released", () => {
      const { events, group, members, runTimers, stand } = playing(2);
      group.hold(20_000);
      expect(members.map((member) => member.heldFrom)).toEqual([20_000, 20_000]);
      expect(group.held).toBe(false);
      stand(20_100);
      runTimers();
      expect(group.held).toBe(true);
      expect(events).toEqual([{ kind: "stop", frame: 20_000, held: true }]);
      expect(members.every((member) => member.releasedAt === null)).toBe(true);

      expect(group.release(60_000)).toBe(40_000);
      expect(members.map((member) => member.releasedAt)).toEqual([60_000, 60_000]);
      expect(events.at(-1)).toEqual({ kind: "start", frame: 60_000, resumed: true });
      expect(group.held).toBe(false);
    });

    it("goes on as soon as the audio thread can hear of it when the frame asked for is past", () => {
      const { clock, group, members, stand } = playing(1);
      group.hold(20_000);
      stand(20_100);
      clock.frame = 50_000;
      expect(group.release(45_000)).toBe(30_960);
      expect(members[0].releasedAt).toBe(50_960);
    });

    it("does not stop at all when released in time", () => {
      const { clock, events, group, members } = playing(2);
      group.hold(20_000);
      clock.frame = 19_000;
      expect(group.release(20_000)).toBe(0);
      expect(members.map((member) => member.heldFrom)).toEqual([Infinity, Infinity]);
      expect(members.every((member) => member.releasedAt === null)).toBe(true);
      expect(events).toEqual([]);
    });

    it("released a moment before the stop, stops and goes on: the outputs may not hear of it in time", () => {
      const { clock, events, group, members } = playing(2);
      group.hold(20_000);
      clock.frame = 19_500;
      expect(group.release(20_000)).toBe(460);
      expect(members.map((member) => member.releasedAt)).toEqual([20_460, 20_460]);
      expect(events).toEqual([
        { kind: "stop", frame: 20_000, held: true },
        { kind: "start", frame: 20_460, resumed: true },
      ]);
    });

    it("stands still through a new speed, which drops its samples, and starts again when released", () => {
      const { clock, events, group, members, stand } = playing(1);
      group.hold(20_000);
      stand(20_100);
      members[0].set({ held: false, hasSamples: false });
      members[0].set({ hasSamples: true });
      expect(members[0].running).toBe(false);
      clock.frame = 50_000;
      group.release(50_000);
      expect(members[0].running).toBe(true);
      expect(events.at(-1)).toMatchObject({ kind: "start", resumed: false });
    });

    it("moved elsewhere, starts there once the old samples are gone", () => {
      const { group, members, stand } = playing(1);
      group.hold(20_000);
      stand(20_100);
      group.forgetHold();
      expect(members[0].running).toBe(false);
      members[0].set({ held: false, hasSamples: false });
      members[0].set({ hasSamples: true });
      expect(members[0].running).toBe(true);
    });

    it("paused while it stood still, plays as usual afterwards", () => {
      const { group, members, stand } = playing(1);
      group.hold(20_000);
      stand(20_100);
      members[0].set({ playing: false, held: false, hasSamples: false });
      expect(group.held).toBe(false);
      members[0].set({ playing: true, hasSamples: true });
      expect(members[0].running).toBe(true);
    });
  });
});

describe("what alphaSynth is told was played", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** An output on a node that plays what the test says: `play(frames)` under the epoch it was last given. */
  async function makeOutput() {
    const port = { epoch: 0, onmessage: null as unknown as (event: object) => void, postMessage: (data: { epoch?: number }) => void (port.epoch = data.epoch ?? port.epoch) };
    vi.stubGlobal("AudioWorkletNode", class {
      port = port;
      connect() {}
      disconnect() {}
    });
    const context = { sampleRate: 48_000, currentTime: 0, destination: {}, audioWorklet: { addModule: async () => {} } };
    const output = await SyncedOutput.create(context as unknown as AudioContext, 500);
    const told: number[] = [];
    output.samplesPlayed.on((frames) => told.push(frames));
    return { output, told, play: (frames: number, epoch = port.epoch) => port.onmessage({ data: { cmd: "played", frames, epoch } }), epoch: () => port.epoch };
  }
  const reset = (output: SyncedOutput) => {
    output.resetPending();
    output.resetSamples();
  };

  it("leaves out what plays from a move until its samples are dropped", async () => {
    const { output, told, play, epoch } = await makeOutput();
    output.play();
    play(1);
    output.moving();
    play(2);
    // The reset waits for the fade.
    output.resetPending();
    play(3);
    const before = epoch();
    output.resetSamples();
    play(4, before);
    play(5);
    expect(told).toEqual([1, 5]);
  });

  it("waits for the last of several moves", async () => {
    const { output, told, play } = await makeOutput();
    output.play();
    output.moving();
    output.moving();
    reset(output);
    play(1);
    reset(output);
    play(2);
    // A loop's end moves the music by itself.
    reset(output);
    play(3);
    expect(told).toEqual([2, 3]);
  });

  it("counts a count-in to its end though the music is moved under it", async () => {
    const { output, told, play } = await makeOutput();
    output.countIn = true;
    output.play();
    output.moving();
    play(1);
    reset(output);
    play(2);
    output.moving();
    play(3);
    expect(told).toEqual([1, 2]);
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
    const node = new Processor!({ processorOptions: { bufferMs: 1000, countInLeadMs: 200, holdFadeMs: 20 } });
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

  /** Samples whose level is their number, in ten-thousandths. */
  const numbered = (from: number, frames: number) =>
    Float32Array.from({ length: frames * 2 }, (_, index) => (from + Math.floor(index / 2)) / 10_000);
  const sampleNumbers = (heard: number[]) => heard.map((level) => Math.round(level * 10_000));

  it("stands still on a frame, and goes on from the very next sample, fading out and in", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1 });
    node.send({ cmd: "add", samples: numbered(1, 1000) });
    node.send({ cmd: "start", frame: 0 });
    node.send({ cmd: "hold", frame: 300 });
    node.run(4);
    expect(node.messages.find(({ cmd }) => cmd === "held")).toMatchObject({ frame: 300, epoch: 1 });
    expect(node.played()).toBe(300);
    const before = sampleNumbers(node.heard);
    expect(before.slice(0, 280)).toEqual(Array.from({ length: 280 }, (_, index) => index + 1));
    expect(before[290]).toBeLessThan(291);
    expect(before.slice(300).every((level) => level === 0)).toBe(true);

    node.send({ cmd: "release", frame: 600 });
    node.run(3);
    const after = sampleNumbers(node.heard);
    expect(after.slice(512, 601).every((level) => level === 0)).toBe(true);
    // The 301st sample is the first one, silent as the fade begins.
    expect(after.slice(620, 896)).toEqual(Array.from({ length: 276 }, (_, index) => 321 + index));
    expect(node.played()).toBe(300 + 296);
  });

  it("told to go on before it stopped, stops and goes on by itself, up to the next stop", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1 });
    node.send({ cmd: "add", samples: numbered(1, 1000) });
    node.send({ cmd: "start", frame: 0 });
    node.send({ cmd: "hold", frame: 200 });
    node.send({ cmd: "release", frame: 400 });
    node.send({ cmd: "hold", frame: 500 });
    node.run(8);
    const heard = sampleNumbers(node.heard);
    expect(heard.slice(200, 401).every((level) => level === 0)).toBe(true);
    expect(heard[430]).toBe(231);
    expect(heard.slice(500).every((level) => level === 0)).toBe(true);
    expect(node.messages.filter(({ cmd }) => cmd === "held")).toHaveLength(2);
  });

  it("forgets a stop when the music jumps before it", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1 });
    node.add(1000, 0.25);
    node.send({ cmd: "start", frame: 0 });
    node.send({ cmd: "hold", frame: 300 });
    node.run(1);
    node.send({ cmd: "reset", epoch: 2 });
    node.add(1000, 0.5);
    node.send({ cmd: "start", frame: 256 });
    node.run(4);
    expect(node.heard.slice(256).every((level) => level === 0.5)).toBe(true);
  });

  it("says that it stopped when the music jumps just as it stood still", () => {
    const node = makeNode();
    node.send({ cmd: "clear", epoch: 1 });
    node.add(1000, 0.25);
    node.send({ cmd: "start", frame: 0 });
    node.send({ cmd: "hold", frame: 300 });
    node.run(3);
    // Sent before the page has read "held", which it then takes for an old one.
    node.send({ cmd: "reset", epoch: 2 });
    expect(node.messages.map(({ cmd }) => cmd).slice(-2)).toEqual(["held", "halted"]);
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
