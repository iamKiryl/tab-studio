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

  it("honors mute when no track is soloed", () => {
    const mix = createInitialTrackMix(demoSong);
    mix["rhythm-guitar"].muted = true;
    expect(isTrackAudible(demoSong.tracks[0], mix)).toBe(false);
  });
});
