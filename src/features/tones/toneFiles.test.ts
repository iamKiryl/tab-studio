import { describe, expect, it } from "vitest";
import {
  READY_AMPS,
  ampsToKeepReady,
  byName,
  describeAmp,
  isArchive,
  isToneEntry,
  toneId,
  toneName,
  type ToneEntry,
} from "./toneFiles";

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const model = (change: Record<string, unknown> = {}) =>
  JSON.stringify({ version: "0.5.4", architecture: "WaveNet", config: {}, weights: new Array(13_802).fill(0), ...change });

describe("a file's name and identity", () => {
  it("is called by its file name, without the extension", () => {
    expect(toneName("JCM 800 - G6.5.nam")).toBe("JCM 800 - G6.5");
    expect(toneName("no extension")).toBe("no extension");
    expect(toneName(".nam")).toBe("Untitled");
    expect(toneName(`${"x".repeat(200)}.wav`)).toHaveLength(60);
  });

  it("is the same tone whenever the contents are the same", async () => {
    const id = await toneId(bytes("one"));
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(await toneId(bytes("one"))).toBe(id);
    expect(await toneId(bytes("two"))).not.toBe(id);
  });

  it("is told from an archive of files", () => {
    expect(isArchive(bytes("PK\u0003\u0004…"))).toBe(true);
    expect(isArchive(bytes(model()))).toBe(false);
    expect(isArchive(new ArrayBuffer(0))).toBe(false);
  });
});

describe("what an amp model says of itself", () => {
  it("names the gear and who captured it", () => {
    const metadata = { gear_make: "Marshall", gear_model: "JCM800", modeled_by: "someone", gear_type: "amp" };
    expect(describeAmp(model({ metadata }))?.about).toBe("Marshall JCM800, by someone");
    expect(describeAmp(model({ metadata: { modeled_by: "someone" } }))?.about).toBe("by someone");
    expect(describeAmp(model({ metadata: { gear_make: "T3K-Null", gear_model: " ", modeled_by: 5 } }))?.about).toBeNull();
    expect(describeAmp(model())?.about).toBeNull();
  });

  it("warns of the heavy older kind only", () => {
    expect(describeAmp(model())?.heavy).toBe(true);
    expect(describeAmp(model({ weights: new Array(842).fill(0) }))?.heavy).toBe(false);
    expect(describeAmp(model({ architecture: "SlimmableContainer" }))?.heavy).toBe(false);
  });

  it("says whether the speaker was captured too", () => {
    const withGear = (gear_type: unknown) => describeAmp(model({ metadata: { gear_type } }))?.withCabinet;
    expect(["amp_cab", "amp_pedal_cab", "full-rig"].map(withGear)).toEqual([true, true, true]);
    expect(["amp", "pedal", "preamp", undefined, 3].map(withGear)).toEqual([false, false, false, false, false]);
  });

  it("is null for anything that is no amp model", () => {
    expect(["", "hello", "[]", "{}", "null", '{"architecture":"WaveNet"}', '{"config":{}}'].map(describeAmp)).toEqual(
      new Array(7).fill(null),
    );
  });
});

describe("the tones in this browser", () => {
  const entry = (id: string, usedAt: number, kind: ToneEntry["kind"] = "amp"): ToneEntry => ({
    id,
    kind,
    name: id,
    addedAt: 0,
    usedAt,
    trimDb: 0,
  });

  it("has the amps that play ready, then the ones used last", () => {
    const entries = [entry("old", 1), entry("new", 9), entry("plays", 2), entry("box", 99, "cabinet")];
    expect(ampsToKeepReady(entries, ["plays"])).toEqual(["plays", "new", "old"]);
    // An amp a board asks for that is not in this browser cannot be made ready.
    expect(ampsToKeepReady(entries, ["gone"])).toEqual(["new", "plays", "old"]);
    const many = Array.from({ length: 30 }, (_, index) => entry(`amp ${index}`, index));
    expect(ampsToKeepReady(many, ["amp 0"])).toHaveLength(READY_AMPS);
    expect(ampsToKeepReady(many, ["amp 0"])[0]).toBe("amp 0");
  });

  it("is listed by name, numbers as numbers", () => {
    const names = ["Gain 10", "gain 2", "Crunch"].map((name) => ({ ...entry(name, 0), name }));
    expect(names.sort(byName).map(({ name }) => name)).toEqual(["Crunch", "gain 2", "Gain 10"]);
  });

  it("leaves out what is broken in the storage", () => {
    expect(isToneEntry(entry("a", 1))).toBe(true);
    expect([null, {}, { ...entry("a", 1), kind: "pedal" }, { ...entry("a", 1), trimDb: "0" }].map(isToneEntry)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});
