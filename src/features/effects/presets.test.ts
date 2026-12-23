import { describe, expect, it } from "vitest";
import { effectParams } from "./effects";
import {
  DEFAULT_ORDER,
  FACTORY_PRESETS,
  isModified,
  moveEffect,
  newPresetId,
  parseBoard,
  parsePresets,
  updateEffect,
} from "./presets";

describe("factory presets", () => {
  it("are Clean, Crunch, Lead and Bass, each with every effect once and valid settings", () => {
    expect(FACTORY_PRESETS.map((preset) => preset.name)).toEqual(["Clean", "Crunch", "Lead", "Bass"]);
    for (const preset of FACTORY_PRESETS) {
      expect(preset.board.map((effect) => effect.kind)).toEqual(DEFAULT_ORDER);
      expect(parseBoard(JSON.parse(JSON.stringify(preset.board)))).toEqual(preset.board);
    }
  });

  it("drive only on the dirty ones", () => {
    const drive = (name: string) => FACTORY_PRESETS.find((preset) => preset.name === name)!.board.find((effect) => effect.kind === "drive")!.enabled;
    expect([drive("Clean"), drive("Crunch"), drive("Lead"), drive("Bass")]).toEqual([false, true, true, false]);
  });
});

describe("reading a stored board", () => {
  it("drops unknown effects and repeats, checks settings, adds missing effects switched off", () => {
    const parsed = parseBoard([
      { kind: "delay", enabled: true, params: { time: 500, mix: 900, wobble: 3 } },
      { kind: "octaver", enabled: true, params: {} },
      { kind: "delay", enabled: false },
      { kind: "drive", enabled: "yes", params: "loud" },
      "junk",
    ])!;
    expect(parsed.map((effect) => effect.kind)).toEqual(["delay", "drive", "gate", "compressor", "eq", "cabinet", "chorus", "reverb"]);
    expect(parsed[0]).toEqual({ kind: "delay", enabled: true, params: { ...effectParams("delay"), time: 500, mix: 100 } });
    expect(parsed[1]).toEqual({ kind: "drive", enabled: false, params: effectParams("drive") });
    expect(parsed.slice(2).every((effect) => !effect.enabled)).toBe(true);
    expect(parseBoard("nope")).toBeUndefined();
  });

  it("keeps the player's presets that make sense", () => {
    const presets = parsePresets([
      { id: "user-1", name: "  My tone ", board: [{ kind: "reverb", enabled: true }] },
      { id: "user-2", name: "", board: [] },
      { id: 3, name: "x", board: [] },
      { id: "user-4", name: "No board" },
      null,
    ])!;
    expect(presets).toHaveLength(1);
    expect(presets[0].name).toBe("My tone");
    expect(presets[0].board[0]).toMatchObject({ kind: "reverb", enabled: true });
    expect(parsePresets({})).toBeUndefined();
  });
});

describe("changing the board", () => {
  const clean = FACTORY_PRESETS[0];

  it("moves an effect up or down, not past the ends", () => {
    const moved = moveEffect(clean.board, 2, -1);
    expect(moved.slice(0, 3).map((effect) => effect.kind)).toEqual(["gate", "drive", "compressor"]);
    expect(moveEffect(clean.board, 0, -1)).toBe(clean.board);
    expect(moveEffect(clean.board, clean.board.length - 1, 1)).toBe(clean.board);
  });

  it("changes one effect and tells the board from its preset", () => {
    expect(isModified(clean.board, clean)).toBe(false);
    const louder = updateEffect(clean.board, "reverb", { params: { mix: 40 } });
    expect(louder.find((effect) => effect.kind === "reverb")!.params).toMatchObject({ mix: 40, size: 1.6 });
    expect(isModified(louder, clean)).toBe(true);
    expect(isModified(clean.board, undefined)).toBe(true);
  });

  it("makes preset ids that do not clash", () => {
    const first = newPresetId([], 1000);
    expect(newPresetId([{ id: first, name: "a", board: [] }], 1000)).not.toBe(first);
  });
});
