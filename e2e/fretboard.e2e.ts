import { expect, test, type Page } from "@playwright/test";

/** The frets whose number is fully inside the fretboard panel, without scrolling it. */
function fretsOnScreen(page: Page) {
  return page.getByTestId("fretboard-viewer").evaluate((panel) => {
    const { left, right } = panel.getBoundingClientRect();
    return [...panel.querySelectorAll<HTMLElement>("[data-fret-number]")]
      .filter((label) => {
        const box = label.getBoundingClientRect();
        return box.left >= left && box.right <= right;
      })
      .map((label) => Number(label.dataset.fretNumber));
  });
}

const ALL_FRETS = Array.from({ length: 25 }, (_, fret) => fret);

// 2.3: the neck is seen whole; the larger one is a choice, kept between visits.
for (const width of [981, 1400]) {
  test(`the whole neck fits the panel at ${width} px, and Large makes it bigger`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    expect(await fretsOnScreen(page)).toEqual(ALL_FRETS);

    const size = page.getByLabel("Fretboard size");
    await size.getByRole("button", { name: "Large" }).click();
    const large = await fretsOnScreen(page);
    expect(large.length).toBeGreaterThan(10);
    expect(large.length).toBeLessThan(ALL_FRETS.length);

    await page.reload();
    await expect(size.getByRole("button", { name: "Large" })).toHaveAttribute("aria-pressed", "true");
    await size.getByRole("button", { name: "Fit" }).click();
    expect(await fretsOnScreen(page)).toEqual(ALL_FRETS);
  });
}

// 2.2: dots lie between the strings, not on them.
test("the position dots are between the strings", async ({ page }) => {
  await page.goto("/");
  const dots = await page.getByTestId("fretboard-viewer").evaluate((panel) => {
    const rows = [...panel.querySelectorAll<HTMLElement>("[data-string-line]")].map((line) => {
      const box = line.getBoundingClientRect();
      return (box.top + box.bottom) / 2;
    });
    return [...panel.querySelectorAll<HTMLElement>("[data-fret-marker]")].map((dot) => {
      const box = dot.getBoundingClientRect();
      const toString = Math.min(...rows.map((row) => Math.abs(row - (box.top + box.bottom) / 2)));
      return { fret: Number(dot.dataset.fretMarker), clear: toString > box.height / 2 };
    });
  });
  expect(dots.map((dot) => dot.fret)).toEqual([3, 5, 7, 9, 12, 12, 15, 17, 19, 21, 24, 24]);
  expect(dots.every((dot) => dot.clear)).toBe(true);
});
