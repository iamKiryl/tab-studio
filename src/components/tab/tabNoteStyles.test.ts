import { describe, expect, it } from "vitest";
import { laneHitClassName, tabNoteClassName, verdictLabel } from "./tabNoteStyles";

function classes(className: string) {
  return className.split(/\s+/);
}

/** Classes that animate a change; per-note animation flickers in fast passages. */
function motionClasses(className: string) {
  return classes(className).filter((name) => /^(transition|animate-|duration-|ease-)|note-onset|-pulse$|-enter$/.test(name));
}

function backgrounds(className: string) {
  return classes(className).filter((name) => name.startsWith("bg-"));
}

describe("tab note classes", () => {
  it("gives a playing single note one background, blue with white text", () => {
    const className = tabNoteClassName(true, false);
    expect(backgrounds(className)).toEqual(["bg-[#2874ba]"]);
    expect(classes(className)).toContain("text-white");
  });

  it("gives a playing chord one background, amber with dark text", () => {
    const className = tabNoteClassName(true, true);
    expect(backgrounds(className)).toEqual(["bg-[#e9a32f]"]);
    expect(classes(className)).not.toContain("text-white");
  });

  it("keeps idle notes in the colours of the paper", () => {
    const className = tabNoteClassName(false, true);
    expect(backgrounds(className)).toEqual(["bg-paper-note"]);
    expect(classes(className)).toContain("text-paper-ink");
  });

  it("keeps a tied note paler than a struck one, and highlights it the same", () => {
    const idle = tabNoteClassName(false, false, undefined, true);
    expect(backgrounds(idle)).toEqual(["bg-paper-note"]);
    expect(classes(idle)).toContain("text-paper-muted");
    expect(classes(idle)).not.toContain("text-paper-ink");
    expect(backgrounds(tabNoteClassName(true, false, undefined, true))).toEqual(["bg-[#2874ba]"]);
  });

  it("switches the highlight instantly, without animation or transition", () => {
    [
      tabNoteClassName(true, false),
      tabNoteClassName(true, true),
      tabNoteClassName(false, false),
      laneHitClassName(true),
      laneHitClassName(false),
    ].forEach((className) => expect(motionClasses(className)).toEqual([]));
  });

  it("does the same for drum and keyboard hits", () => {
    expect(backgrounds(laneHitClassName(true))).toEqual(["bg-[#2874ba]"]);
    expect(backgrounds(laneHitClassName(false))).toEqual(["bg-paper-note"]);
  });
});

describe("note check colours", () => {
  it("paints a note in time green and any other verdict red, with one background", () => {
    expect(backgrounds(tabNoteClassName(false, false, "hit"))).toEqual(["bg-emerald-700"]);
    for (const kind of ["early", "late", "wrong", "missed"] as const) {
      expect(backgrounds(tabNoteClassName(false, false, kind))).toEqual(["bg-rose-600"]);
    }
  });

  it("lets the playing highlight win over a verdict", () => {
    expect(backgrounds(tabNoteClassName(true, false, "missed"))).toEqual(["bg-[#2874ba]"]);
  });

  it("says what was wrong, with the offset", () => {
    expect(verdictLabel("late", 82.4, "E2")).toBe("Late (+82 ms)");
    expect(verdictLabel("early", -61, "E2")).toBe("Early (-61 ms)");
    expect(verdictLabel("wrong", 3, "F2")).toBe("Wrong note: F2 (+3 ms)");
    expect(verdictLabel("wrong", 3, null)).toBe("No clear note (+3 ms)");
    expect(verdictLabel("missed", null, null)).toBe("Missed");
  });
});
