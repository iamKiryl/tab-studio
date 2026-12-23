import { describe, expect, it, vi } from "vitest";
import { OutputGroup, type GroupMember } from "./syncedOutput";

class Member implements GroupMember {
  playing = false;
  running = false;
  hasSamples = false;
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
  set(change: Partial<Pick<Member, "playing" | "running" | "hasSamples">>) {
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
});
