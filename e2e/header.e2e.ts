import { expect, test } from "@playwright/test";

const CONTROLS = [
  "Open a Guitar Pro or MusicXML score",
  "Previous measure",
  "Play",
  "Stop",
  "Next measure",
  "Playback speed",
  "Loop measure 1",
  "Loop section",
  "Loop section selection",
  "Count-in",
  "Metronome",
  "Practice",
  "Timeline",
];

/** Header height and the header controls that are not fully on screen. */
function measureHeader() {
  return (labels: string[]) => {
    const header = document.querySelector("[data-app-header]")!;
    const offScreen = labels.filter((label) => {
      const control = header.querySelector(`[aria-label="${label}"], [title="${label}"]`);
      if (!control) {
        return true;
      }
      const box = control.getBoundingClientRect();
      return box.width === 0 || box.left < 0 || box.right > window.innerWidth;
    });
    return { height: header.getBoundingClientRect().height, offScreen };
  };
}

// 2.1: at desktop widths every control is on screen without scrolling, in a short header.
for (const { width, maxHeight } of [
  { width: 981, maxHeight: 140 },
  { width: 1024, maxHeight: 140 },
  { width: 1400, maxHeight: 120 },
]) {
  test(`the header shows every control at ${width} px and stays short`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    // A loaded score with a long title and file name is the widest case.
    await page.locator('input[type="file"]').setInputFiles("test-fixtures/gp/band.gp");
    await expect(page.getByRole("heading", { name: "Band Check" })).toBeVisible();

    const { height, offScreen } = await page.evaluate(measureHeader(), CONTROLS);
    expect(offScreen).toEqual([]);
    expect(height).toBeLessThanOrEqual(maxHeight);
  });
}

test("an import error stays visible in the compact header", async ({ page }) => {
  await page.setViewportSize({ width: 981, height: 800 });
  await page.goto("/");
  // Not a score: the import fails with a message.
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/README.md");
  const status = page.locator("[data-app-header] [role=status]");
  await expect(status).toBeVisible();
  await expect(status).not.toHaveText("");
  const { offScreen } = await page.evaluate(measureHeader(), CONTROLS);
  expect(offScreen).toEqual([]);
});
