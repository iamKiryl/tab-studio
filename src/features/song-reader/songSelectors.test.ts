import { describe, expect, it } from "vitest";
import { demoSong } from "../../data/demoSong";
import { createInitialTrackMix, isTrackAudible } from "./songSelectors";

describe("track mix selectors", () => {
  it("keeps all unmuted tracks audible by default", () => {
    const mix = createInitialTrackMix(demoSong);
    expect(demoSong.tracks.every((track) => isTrackAudible(track, mix))).toBe(true);
  });

  it("lets solo override the other tracks", () => {
    const mix = createInitialTrackMix(demoSong);
    mix["lead-guitar"].solo = true;

    expect(isTrackAudible(demoSong.tracks[1], mix)).toBe(true);
    expect(isTrackAudible(demoSong.tracks[0], mix)).toBe(false);
  });

  it("starts every track at 0 dB, the volume the file gives it", () => {
    const mix = createInitialTrackMix(demoSong);
    expect(Object.values(mix).every((state) => state.volume === 1 && state.pan === undefined)).toBe(true);
  });

  it("takes the pan from the mixer, else from the file", async () => {
    const { getTrackPan } = await import("./songSelectors");
    const track = { ...demoSong.tracks[0], pan: -0.5 };
    expect(getTrackPan(track, {})).toBe(-0.5);
    expect(getTrackPan(track, { [track.id]: { muted: false, solo: false, volume: 1, pan: 0.25 } })).toBe(0.25);
    expect(getTrackPan(demoSong.tracks[0], {})).toBe(0);
  });

  it("honors mute when no track is soloed", () => {
    const mix = createInitialTrackMix(demoSong);
    mix["rhythm-guitar"].muted = true;
    expect(isTrackAudible(demoSong.tracks[0], mix)).toBe(false);
  });
});

describe("withPlayAlong", () => {
  it("silences the track the player plays, and takes its solo off", async () => {
    const { withPlayAlong } = await import("./songSelectors");
    const mix = { lead: { muted: false, solo: true, volume: 0.7 }, bass: { muted: false, solo: false, volume: 0.9 } };
    expect(withPlayAlong(mix, null)).toBe(mix);
    expect(withPlayAlong(mix, "lead")).toEqual({
      lead: { muted: true, solo: false, volume: 0.7 },
      bass: { muted: false, solo: false, volume: 0.9 },
    });
    expect(withPlayAlong({}, "keys").keys).toEqual({ muted: true, solo: false, volume: 1 });
  });
});
