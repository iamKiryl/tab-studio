import { describe, expect, it } from "vitest";
import type { Track } from "../../types/song";
import { isDropSettings, matchTrackTuning, shiftedTuning } from "./dropSettings";

const track = (tuning: string[], instrument: Track["instrument"] = "guitar") =>
  ({ id: "t", name: "T", instrument, tuning }) as Track;

describe("drop pedal settings", () => {
  it("names the strings as they sound", () => {
    expect(shiftedTuning(["E2", "A2", "D3", "G3", "B3", "E4"], -2)).toEqual(["D", "G", "C", "F", "A", "D"]);
  });

  it("matches a tuning lowered evenly", () => {
    expect(matchTrackTuning("guitar-standard", track(["Eb2", "Ab2", "Db3", "Gb3", "Bb3", "Eb4"]))).toEqual({ semitones: -1, retune: [] });
    expect(matchTrackTuning("guitar-standard", track(["E2", "A2", "D3", "G3", "B3", "E4"]))).toEqual({ semitones: 0, retune: [] });
  });

  it("for a drop tuning, says what to tune the low string to", () => {
    // Drop C: a tone down, and the low string another tone lower.
    expect(matchTrackTuning("guitar-standard", track(["C2", "G2", "C3", "F3", "A3", "D4"]))).toEqual({
      semitones: -2,
      retune: [{ from: "E2", to: "D2" }],
    });
    expect(matchTrackTuning("guitar-drop-d", track(["C2", "G2", "C3", "F3", "A3", "D4"]))).toEqual({ semitones: -2, retune: [] });
  });

  it("matches a seven-string part on the six strings there are, and leaves other instruments alone", () => {
    expect(matchTrackTuning("guitar-standard", track(["A1", "D2", "G2", "C3", "F3", "A3", "D4"]))?.semitones).toBe(-2);
    expect(matchTrackTuning("guitar-standard", track(["E1", "A1", "D2", "G2"], "bass"))).toBeNull();
    expect(matchTrackTuning("guitar-standard", undefined)).toBeNull();
  });

  it("checks what was stored", () => {
    expect(isDropSettings({ on: true, semitones: -30, blend: "yes" })).toEqual({ on: true, semitones: -12, blend: false });
    expect(isDropSettings({ on: true })).toBeUndefined();
    expect(isDropSettings(null)).toBeUndefined();
  });
});
