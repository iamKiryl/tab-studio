import { expect, test, type Page } from "@playwright/test";
import { openScore } from "./helpers";

interface MeasureDrawing {
  stems: number;
  beams: number;
  rests: number[];
  tuplets: number[];
  /** The largest distance from a stem to the middle of the fret number above it, in px. */
  worstOffset: number;
  /** Parts of the row that reach over the strings, below the row, or out of the measure's columns. */
  outside: number;
}

/** What is drawn under a measure, and where. */
function drawing(page: Page, measure: number): Promise<MeasureDrawing> {
  return page.evaluate((measure) => {
    const row = document.querySelector<HTMLElement>(`[data-rhythm="${measure}"]`)!;
    const area = row.getBoundingClientRect();
    const all = (selector: string) => [...row.querySelectorAll<HTMLElement>(selector)];
    const frets = [...row.closest(".score-system")!.querySelectorAll<HTMLElement>("button:not([data-measure])")]
      .map((fret) => fret.getBoundingClientRect())
      .filter((box) => box.left >= area.left - 1 && box.right <= area.right + 1)
      .map((box) => (box.left + box.right) / 2);
    const offsets = all("[data-note-value]").map((stem) => {
      const x = stem.getBoundingClientRect().left;
      return Math.min(...frets.map((fret) => Math.abs(fret - x)));
    });
    const parts = all("[data-note-value] *, [data-beam], [data-rest] svg, [data-tuplet]");
    return {
      stems: all("[data-note-value]").length,
      beams: all("[data-beam]").length,
      rests: all("[data-rest]").map((rest) => Number(rest.dataset.rest)),
      tuplets: all("[data-tuplet]").map((tuplet) => Number(tuplet.dataset.tuplet)),
      worstOffset: Math.max(0, ...offsets),
      outside: parts.filter((part) => {
        const box = part.getBoundingClientRect();
        return box.top < area.top - 0.5 || box.bottom > area.bottom + 0.5 || box.left < area.left - 1 || box.right > area.right + 1;
      }).length,
    };
  }, measure);
}

// rhythm.gp has every value, rest and tuplet; its measures are listed in scripts/generate-fixtures.ts.
for (const width of [981, 1400]) {
  test(`stems, beams, rests and tuplets stand under their notes at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openScore(page, "gp/rhythm.gp", "Rhythm Check");

    const seen: Record<number, MeasureDrawing> = {};
    for (const measure of [1, 2, 3, 4, 5, 6, 7, 8]) {
      await page.locator(`button[data-measure="${measure <= 4 ? 1 : 5}"]`).click();
      await expect(page.locator(`[data-rhythm="${measure}"]`)).toBeVisible();
      seen[measure] = await drawing(page, measure);
      expect(seen[measure].worstOffset, `measure ${measure}`).toBeLessThan(3);
      expect(seen[measure].outside, `measure ${measure}`).toBe(0);
    }

    expect(seen[1]).toMatchObject({ stems: 1, beams: 0, rests: [], tuplets: [] });
    expect(seen[5]).toMatchObject({ tuplets: [3, 3], rests: [8] });
    expect(seen[6].rests).toEqual([2, 4, 8]);
    expect(seen[7].rests).toEqual([16, 8, 32, 16]);
    expect(seen[8]).toMatchObject({ stems: 0, rests: [1] });
  });
}

test("a note held over is in brackets, over its stem, and not shown as the next one", async ({ page }) => {
  await openScore(page, "gp/ties.gp", "Tie Check");
  // From the top string down, system by system.
  await expect(page.locator("[data-tied]")).toHaveText(["(0)", "(12)", "(5)", "(3)", "(7)"]);

  for (const measure of [1, 2, 3, 4, 5]) {
    const { worstOffset, outside } = await drawing(page, measure);
    expect(worstOffset, `measure ${measure}`).toBeLessThan(3);
    expect(outside, `measure ${measure}`).toBe(0);
  }

  // At the start the 5 sounds, and is held for one more beat: the 7 comes next.
  await expect(page.locator('[data-next-step="1"]')).toHaveCount(1);
  await expect(page.locator('[data-next-step="1"]')).toHaveAttribute("data-next-fret", "7");
});

// The demo has palm mutes in measures 1 and 5: the marks used to lie on the bottom line.
test("technique marks have a row of their own", async ({ page }) => {
  await page.goto("/");
  const marks = await page.getByTestId("tab-viewer").evaluate((viewer) =>
    [...viewer.querySelectorAll<HTMLElement>("[data-technique]")].map((mark) => {
      const measure = [...mark.closest(".score-system")!.querySelectorAll<HTMLElement>("[data-rhythm]")];
      const rhythmBottom = Math.max(...measure.map((row) => row.getBoundingClientRect().bottom));
      const lane = mark.parentElement!.getBoundingClientRect();
      const box = mark.getBoundingClientRect();
      return {
        text: mark.textContent,
        clear: box.top >= rhythmBottom - 0.5 && box.bottom <= lane.bottom + 0.5 && box.left >= lane.left - 1 && box.right <= lane.right + 1,
      };
    }),
  );
  expect(marks[0]).toEqual({ text: "P.M.", clear: true });
  expect(marks.filter((mark) => !mark.clear)).toEqual([]);
});
