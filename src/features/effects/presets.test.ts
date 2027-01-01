import { describe, expect, it } from "vitest";
import { effectParams } from "./effects";
import {
  ampInUse,
  chooseTone,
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
    const kinds = parsed.map((effect) => effect.kind);
    expect([...kinds].sort()).toEqual([...DEFAULT_ORDER].sort());
    // The two it had stay in their order, the delay before the drive.
    expect(kinds.filter((kind) => kind === "delay" || kind === "drive")).toEqual(["delay", "drive"]);
    const [delay, drive] = ["delay", "drive"].map((kind) => parsed.find((effect) => effect.kind === kind));
    expect(delay).toEqual({ kind: "delay", enabled: true, params: { ...effectParams("delay"), time: 500, mix: 100 } });
    expect(drive).toEqual({ kind: "drive", enabled: false, params: effectParams("drive") });
    expect(parsed.filter((effect) => effect.enabled)).toEqual([delay]);
    expect(parseBoard("nope")).toBeUndefined();
  });

  it("gives a board stored before there was an amp one in its place, and it still is its preset", () => {
    const crunch = FACTORY_PRESETS[1];
    const old = JSON.parse(JSON.stringify(crunch.board.filter((effect) => effect.kind !== "amp")));
    expect(isModified(parseBoard(old)!, crunch)).toBe(false);
    // In an order of the player's own: still right behind the drive.
    const moved = parseBoard(moveEffect(old, 1, 1))!.map((effect) => effect.kind);
    expect(moved.indexOf("amp")).toBe(moved.indexOf("drive") + 1);
  });

  it("keeps the files of an amp and a cabinet, and of nothing else", () => {
    const file = { id: "0123456789abcdef", name: "JCM" };
    const parsed = parseBoard([
      { kind: "amp", enabled: true, params: {}, file: { ...file, extra: 1 } },
      { kind: "cabinet", enabled: true, params: {}, file: { id: 5, name: "no" } },
      { kind: "drive", enabled: true, params: {}, file },
    ])!;
    const fileOf = (kind: string) => parsed.find((effect) => effect.kind === kind)!.file;
    expect(fileOf("amp")).toEqual(file);
    expect(fileOf("cabinet")).toBeUndefined();
    expect(fileOf("drive")).toBeUndefined();
    expect(isModified(parsed, { id: "x", name: "x", board: parseBoard(JSON.parse(JSON.stringify(parsed)))! })).toBe(false);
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
    expect(presets[0].board.find((effect) => effect.enabled)).toMatchObject({ kind: "reverb" });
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

  it("lets an amp of the player's take over from the built-in drive, through a speaker", () => {
    const on = (current: typeof clean.board) => current.filter((effect) => effect.enabled).map((effect) => effect.kind);
    const crunch = FACTORY_PRESETS[1].board;
    const amp = { id: "a1", name: "Amp" };
    const withAmp = chooseTone(crunch, "amp", amp);
    expect(on(withAmp)).toEqual(["gate", "amp", "eq", "cabinet", "reverb"]);
    expect(ampInUse(withAmp)).toBe("a1");
    // The drive switched on again is a boost: another amp leaves it on.
    const boosted = updateEffect(withAmp, "drive", { enabled: true });
    expect(on(chooseTone(boosted, "amp", { id: "a2", name: "Other" }))).toContain("drive");
    // No amp: it goes off, and the board is as if none had ever been chosen.
    const none = chooseTone(withAmp, "amp", null);
    expect(on(none)).toEqual(["gate", "eq", "cabinet", "reverb"]);
    expect(none.find((effect) => effect.kind === "amp")).toEqual(crunch.find((effect) => effect.kind === "amp"));
  });

  it("switches Cabinet off for an amp captured with its speaker, and back on without it", () => {
    const crunch = FACTORY_PRESETS[1].board;
    const isOn = (current: typeof crunch) => current.find((effect) => effect.kind === "cabinet")!.enabled;
    const amp = { id: "a1", name: "Amp" };
    const rigFile = { id: "a2", name: "Rig", withCabinet: true };
    // As kept between visits: the next one knows it, also when the rig's file is gone by then.
    const kept = (current: typeof crunch) => parseBoard(JSON.parse(JSON.stringify(current)))!;
    const rig = kept(chooseTone(crunch, "amp", rigFile));
    expect(isOn(rig)).toBe(false);
    expect(isOn(chooseTone(rig, "amp", amp))).toBe(true);
    const another = chooseTone(rig, "amp", { ...rigFile, id: "a3" });
    expect(isOn(another)).toBe(false);
    for (const last of [rig, another, updateEffect(rig, "amp", { enabled: false })]) {
      const none = chooseTone(last, "amp", null);
      expect(none).toEqual(updateEffect(crunch, "drive", { enabled: false }));
    }
    // Where it was off before, or was switched on by hand meanwhile, it stays so.
    const without = updateEffect(crunch, "cabinet", { enabled: false });
    expect(isOn(chooseTone(chooseTone(without, "amp", rigFile), "amp", null))).toBe(false);
    const byHand = updateEffect(chooseTone(without, "amp", rigFile), "cabinet", { enabled: true });
    expect(isOn(chooseTone(byHand, "amp", null))).toBe(true);
  });

  it("puts a real speaker in the cabinet and takes it out again", () => {
    const real = chooseTone(clean.board, "cabinet", { id: "c1", name: "4x12" });
    expect(real.find((effect) => effect.kind === "cabinet")).toMatchObject({ enabled: true, file: { id: "c1", name: "4x12" } });
    expect(isModified(real, clean)).toBe(true);
    expect(isModified(chooseTone(real, "cabinet", null), clean)).toBe(false);
  });

  it("makes preset ids that do not clash", () => {
    const first = newPresetId([], 1000);
    expect(newPresetId([{ id: first, name: "a", board: [] }], 1000)).not.toBe(first);
  });
});
