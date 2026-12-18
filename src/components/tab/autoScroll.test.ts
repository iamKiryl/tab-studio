import { describe, expect, it } from "vitest";
import { measureScrollTarget } from "./autoScroll";

// A narrow window: a 320 px header, a 260 px sticky fretboard, a 58 px footer, 900 px tall.
const band = { visibleTop: 320 + 260 + 12, visibleBottom: 900 - 58 - 8 };

describe("tab auto-scroll target", () => {
  it("leaves a measure alone when it and its system are visible", () => {
    expect(
      measureScrollTarget({ measureTop: 600, systemBottom: 800, scrollY: 400, ...band }),
    ).toBeNull();
  });

  it("puts a measure that went under the header and fretboard right below them", () => {
    // Before the fix the offset was a fixed 128 px, which hid the measure under the header.
    const target = measureScrollTarget({ measureTop: 300, systemBottom: 500, scrollY: 553, ...band });
    expect(target).toBe(553 + 300 - band.visibleTop);
  });

  it("scrolls a measure below the footer up to the visible top", () => {
    const target = measureScrollTarget({ measureTop: 850, systemBottom: 1100, scrollY: 0, ...band });
    expect(target).toBe(850 - band.visibleTop);
  });

  it("keeps the top of a system taller than the visible band without scrolling again", () => {
    expect(
      measureScrollTarget({ measureTop: band.visibleTop + 1, systemBottom: 2000, scrollY: 700, ...band }),
    ).toBeNull();
  });

  it("never scrolls above the page top", () => {
    expect(measureScrollTarget({ measureTop: 100, systemBottom: 300, scrollY: 50, ...band })).toBe(0);
  });
});
