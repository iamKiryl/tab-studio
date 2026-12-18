import { describe, expect, it } from "vitest";
import { laneHitClassName, tabNoteClassName } from "./tabNoteStyles";

function classes(className: string) {
  return className.split(/\s+/);
}

function backgrounds(className: string) {
  return classes(className).filter((name) => name.startsWith("bg-"));
}

describe("tab note classes", () => {
  it("gives a playing single note one background, blue with white text", () => {
    const className = tabNoteClassName(true, false);
    expect(backgrounds(className)).toEqual(["bg-[#2f80c9]"]);
    expect(classes(className)).toContain("text-white");
    expect(classes(className)).toContain("note-onset");
  });

  it("gives a playing chord one background, amber with dark text", () => {
    const className = tabNoteClassName(true, true);
    expect(backgrounds(className)).toEqual(["bg-[#e9a32f]"]);
    expect(classes(className)).not.toContain("text-white");
  });

  it("keeps idle notes white with dark text and no flash", () => {
    const className = tabNoteClassName(false, true);
    expect(backgrounds(className)).toEqual(["bg-white"]);
    expect(classes(className)).toContain("text-zinc-900");
    expect(classes(className)).not.toContain("note-onset");
  });

  it("does the same for drum and keyboard hits", () => {
    expect(backgrounds(laneHitClassName(true))).toEqual(["bg-[#2f80c9]"]);
    expect(backgrounds(laneHitClassName(false))).toEqual(["bg-white"]);
  });
});
