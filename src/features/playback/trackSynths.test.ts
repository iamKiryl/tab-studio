import { describe, expect, it } from "vitest";
import { channelPlan, type TrackChannels } from "./trackSynths";

const track = (channels: number[], audible = true, volume = 1): TrackChannels => ({ channels, audible, volume });
const muted = (settings: Array<{ channel: number; mute: boolean }>) =>
  settings.filter((setting) => setting.mute).map((setting) => setting.channel).sort((a, b) => a - b);

describe("channelPlan", () => {
  const band = [track([0, 1]), track([2, 3], true, 0.5), track([9, 9])];

  it("without effects, the shared synthesizer plays every audible track", () => {
    const plan = channelPlan(band, new Set());
    expect(plan.split).toEqual([]);
    expect(muted(plan.main)).toEqual([]);
    expect(plan.tracks.size).toBe(0);
  });

  it("a track with effects is silent in the shared synthesizer and alone in its own", () => {
    const plan = channelPlan(band, new Set([1]));
    expect(plan.split).toEqual([1]);
    expect(muted(plan.main)).toEqual([2, 3]);
    const own = plan.tracks.get(1)!;
    expect(muted(own)).toEqual([0, 1, 9]);
    expect(own.find((setting) => setting.channel === 2)).toEqual({ channel: 2, mute: false, volume: 0.5 });
  });

  it("mute and solo hold in every synthesizer", () => {
    const plan = channelPlan([track([0, 1]), track([2, 3], false), track([4, 5])], new Set([1, 2]));
    expect(muted(plan.main)).toEqual([2, 3, 4, 5]);
    expect(muted(plan.tracks.get(1)!)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(muted(plan.tracks.get(2)!)).toEqual([0, 1, 2, 3]);
  });

  it("sets a volume on every channel, so none is left at alphaSynth's start value", () => {
    const plan = channelPlan(band, new Set([0]));
    for (const settings of [plan.main, plan.tracks.get(0)!]) {
      expect(settings.map((setting) => setting.channel).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 9]);
    }
  });

  it("does not split a track that shares a channel with another", () => {
    const plan = channelPlan([track([9, 9]), track([9, 10]), track([0, 1])], new Set([0, 2]));
    expect(plan.split).toEqual([2]);
    expect(muted(plan.main)).toEqual([0, 1]);
  });
});
