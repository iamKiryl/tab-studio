import { describe, expect, it } from "vitest";
import {
  isNumberIn,
  isOneOf,
  isSongMixes,
  keptFor,
  MAX_SAVED_MIXES,
  readSetting,
  rememberMix,
  restoreMix,
  writeSetting,
} from "./settings";

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

const speed = isNumberIn(0.25, 2);
const mix = (volume: number, muted = false) => ({ muted, solo: false, volume });

describe("settings storage", () => {
  it("writes a setting and reads it back", () => {
    const storage = memoryStorage();
    writeSetting("speed", 0.75, storage);
    expect(storage.items.get("tab-studio:speed")).toBe("0.75");
    expect(readSetting("speed", speed, 1, storage)).toBe(0.75);
  });

  it("falls back to the default for missing, damaged or wrong values", () => {
    expect(readSetting("speed", speed, 1, memoryStorage())).toBe(1);
    expect(readSetting("speed", speed, 1, memoryStorage({ "tab-studio:speed": "{oops" }))).toBe(1);
    expect(readSetting("speed", speed, 1, memoryStorage({ "tab-studio:speed": "7" }))).toBe(1);
    expect(readSetting("speed", speed, 1, memoryStorage({ "tab-studio:speed": '"fast"' }))).toBe(1);
    expect(readSetting("speed", speed, 1, memoryStorage({ "tab-studio:speed": "null" }))).toBe(1);
    const view = isOneOf("horizontal", "vertical");
    expect(readSetting("view", view, "horizontal", memoryStorage({ "tab-studio:view": '"diagonal"' }))).toBe("horizontal");
  });

  it("survives storage that throws or is missing", () => {
    const broken = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readSetting("speed", speed, 1, broken)).toBe(1);
    expect(() => writeSetting("speed", 0.5, broken)).not.toThrow();
    expect(readSetting("speed", speed, 1, null)).toBe(1);
  });
});

describe("track mixes", () => {
  it("keeps only well-formed track states", () => {
    expect(
      isSongMixes({
        song: { lead: mix(0.5), bass: { muted: "yes" }, drums: mix(3) },
        empty: { lead: null },
        junk: 5,
      }),
    ).toEqual({ song: { lead: mix(0.5) } });
    expect(isSongMixes([])).toBeUndefined();
    expect(isSongMixes("x")).toBeUndefined();
  });

  it("restores a saved mix for the tracks the song has", () => {
    const initial = { lead: mix(0.9), bass: mix(0.9) };
    expect(restoreMix(initial, { lead: mix(0.4, true), gone: mix(0.1) })).toEqual({
      lead: mix(0.4, true),
      bass: mix(0.9),
    });
    expect(restoreMix(initial, undefined)).toBe(initial);
  });

  it("finds what is kept for a song under its former id, until it has its own", () => {
    const song = { id: "song/Дождь", formerId: "song" };
    expect(keptFor({ song: 1, other: 2 }, song)).toBe(1);
    expect(keptFor({ song: 1, "song/Дождь": 3 }, song)).toBe(3);
    expect(keptFor({ other: 2 }, song)).toBeUndefined();
    expect(keptFor({ undefined: 1 }, { id: "song" })).toBeUndefined();
  });

  it("keeps the newest mixes up to the limit", () => {
    let mixes = {};
    for (let index = 0; index < MAX_SAVED_MIXES + 5; index += 1) {
      mixes = rememberMix(mixes, `song-${index}`, { lead: mix(0.5) });
    }
    mixes = rememberMix(mixes, "song-10", { lead: mix(0.2) });
    const ids = Object.keys(mixes);
    expect(ids).toHaveLength(MAX_SAVED_MIXES);
    expect(ids).not.toContain("song-0");
    expect(ids.at(-1)).toBe("song-10");
  });
});
