import { describe, expect, it } from "vitest";
import { demoSong } from "../../data/demoSong";
import { getActiveDrumHits, getDrumCueWindow } from "./drumSelectors";

const drumTrack = demoSong.tracks.find((track) => track.instrument === "drums");

if (!drumTrack) {
  throw new Error("Demo drum track is required for selector tests.");
}

describe("drum selectors", () => {
  it("groups simultaneous events into one cue", () => {
    const window = getDrumCueWindow(demoSong, drumTrack, 1, 2);
    const downbeat = window.cues[0];

    expect(window.startMeasure).toBe(1);
    expect(window.endMeasure).toBe(2);
    expect(downbeat.absoluteBeat).toBe(0);
    expect(downbeat.eventIds).toHaveLength(3);
    expect(downbeat.hits.map((hit) => hit.piece)).toEqual([
      "crash",
      "closed_hat",
      "kick",
    ]);
  });

  it("returns only hits sounding at the requested beat", () => {
    expect(getActiveDrumHits(demoSong, drumTrack, 0).map((hit) => hit.piece)).toEqual([
      "crash",
      "closed_hat",
      "kick",
    ]);
    expect(getActiveDrumHits(demoSong, drumTrack, 0.4).map((hit) => hit.piece)).toEqual([
      "crash",
    ]);
  });

  it("clamps the cue window at the end of the song", () => {
    const window = getDrumCueWindow(demoSong, drumTrack, 16, 2);

    expect(window.startMeasure).toBe(16);
    expect(window.endMeasure).toBe(16);
    expect(window.endBeat).toBeGreaterThan(window.startBeat);
  });
});
