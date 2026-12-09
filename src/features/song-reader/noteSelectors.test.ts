import { describe, expect, it } from "vitest";
import { demoSong } from "../../data/demoSong";
import { getActiveEventIds, getActiveFrettedNotes } from "./noteSelectors";

describe("note selectors", () => {
  it("reuses active-note results until the sounding events change", () => {
    const track = demoSong.tracks[0];
    const firstNotes = getActiveFrettedNotes(demoSong, track, 0.1);
    const firstEventIds = getActiveEventIds(demoSong, track, 0.1);
    const nextNotes = getActiveFrettedNotes(demoSong, track, 0.2);
    const nextEventIds = getActiveEventIds(demoSong, track, 0.2);

    expect(firstNotes).toBe(nextNotes);
    expect(firstEventIds).toBe(nextEventIds);
    expect(firstNotes).toHaveLength(3);
  });

  it("returns a new result when playback reaches another event", () => {
    const track = demoSong.tracks[0];

    expect(getActiveFrettedNotes(demoSong, track, 0.2)).not.toBe(
      getActiveFrettedNotes(demoSong, track, 2.2),
    );
  });
});
