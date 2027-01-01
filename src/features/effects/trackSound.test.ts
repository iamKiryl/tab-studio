import { describe, expect, it } from "vitest";
import { FACTORY_PRESETS, updateEffect } from "./presets";
import { boardForSound, parseSoundBoards, trackSound } from "./trackSound";

describe("the sound a track asks for", () => {
  it("is the one the score names for a guitar, clean if it names none, and bass for a bass", () => {
    expect(trackSound({ instrument: "guitar", guitarSound: "distortion" })).toBe("distortion");
    expect(trackSound({ instrument: "guitar", guitarSound: "overdrive" })).toBe("overdrive");
    expect(trackSound({ instrument: "guitar" })).toBe("clean");
    expect(trackSound({ instrument: "bass" })).toBe("bass");
  });

  it("is none for what a guitarist does not play", () => {
    expect([{ instrument: "drums" } as const, { instrument: "piano" } as const, undefined].map(trackSound)).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("a board for each kind of sound", () => {
  const nameOf = (presetId: string | null) => FACTORY_PRESETS.find((preset) => preset.id === presetId)?.name;

  it("starts as a built-in preset", () => {
    const starts = (["clean", "overdrive", "distortion", "bass"] as const).map((sound) => boardForSound({}, sound));
    expect(starts.map(({ presetId }) => nameOf(presetId))).toEqual(["Clean", "Crunch", "Lead", "Bass"]);
    expect(starts[2].board).toBe(FACTORY_PRESETS[2].board);
  });

  it("is the player's own once chosen, also after a reload", () => {
    const board = updateEffect(FACTORY_PRESETS[2].board, "reverb", { params: { mix: 50 } });
    const boards = { distortion: { board, presetId: "user-1" } };
    expect(boardForSound(boards, "distortion")).toEqual({ board, presetId: "user-1" });
    expect(nameOf(boardForSound(boards, "overdrive").presetId)).toBe("Crunch");
    expect(parseSoundBoards(JSON.parse(JSON.stringify(boards)))).toEqual(boards);
  });

  it("comes back without what is broken in the storage", () => {
    expect(parseSoundBoards(null)).toBeUndefined();
    expect(parseSoundBoards([])).toBeUndefined();
    expect(parseSoundBoards({ clean: null, bass: { board: "no" }, loud: { board: [] } })).toEqual({});
    expect(parseSoundBoards({ bass: { board: [], presetId: 7 } })?.bass?.presetId).toBeNull();
  });
});
