import { describe, expect, it } from "vitest";
import {
  MAX_SAVED_TRACK_EFFECTS,
  TRACK_PRESETS,
  initialTrackEffects,
  parseSongTrackEffects,
  rememberTrackEffects,
} from "./trackEffects";

const guitar = { instrument: "guitar" } as const;
const on = (board: ReturnType<typeof initialTrackEffects>["board"]) =>
  board.filter((effect) => effect.enabled).map((effect) => effect.kind);

describe("track effects", () => {
  it("start from the instrument's preset", () => {
    expect(on(initialTrackEffects(guitar).board)).toEqual(["drive", "eq", "cabinet"]);
    expect(on(initialTrackEffects({ instrument: "bass" }).board)).toEqual(["compressor", "eq"]);
    expect(on(initialTrackEffects({ instrument: "drums" }).board)).toEqual(["compressor", "eq", "reverb"]);
    expect(on(initialTrackEffects({ instrument: "piano" }).board)).toEqual(["chorus", "reverb"]);
    expect(initialTrackEffects({ instrument: "synth" }).presetId).toBe("track-keys");
    expect(TRACK_PRESETS.every((preset) => preset.factory)).toBe(true);
  });

  it("leave a guitar clean when the score says it is", () => {
    expect(initialTrackEffects({ ...guitar, guitarSound: "clean" }).presetId).toBe("track-guitar-clean");
    expect(on(initialTrackEffects({ ...guitar, guitarSound: "clean" }).board)).toEqual(["eq", "cabinet", "reverb"]);
    expect(initialTrackEffects({ ...guitar, guitarSound: "overdrive" }).presetId).toBe("track-guitar");
    expect(initialTrackEffects({ ...guitar, guitarSound: "distortion" }).presetId).toBe("track-guitar");
  });

  it("read back what was saved, leaving out what is broken", () => {
    const saved = { song: { a: initialTrackEffects({ instrument: "bass" }) } };
    expect(parseSongTrackEffects(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(parseSongTrackEffects([])).toBeUndefined();
    expect(
      parseSongTrackEffects({
        song: { a: { enabled: "yes", board: [] }, b: { enabled: true, presetId: 3, board: [{ kind: "drive", enabled: true }] } },
        other: 5,
      }),
    ).toEqual({
      song: { b: expect.objectContaining({ enabled: true, presetId: null }) },
    });
  });

  it("keep the newest songs and forget a song without track effects", () => {
    let saved = {};
    for (let index = 0; index < MAX_SAVED_TRACK_EFFECTS + 2; index += 1) {
      saved = rememberTrackEffects(saved, `song-${index}`, { a: initialTrackEffects(guitar) });
    }
    expect(Object.keys(saved)).toHaveLength(MAX_SAVED_TRACK_EFFECTS);
    expect(Object.keys(saved)[0]).toBe("song-2");
    expect(Object.keys(rememberTrackEffects(saved, "song-5", {}))).not.toContain("song-5");
  });
});
