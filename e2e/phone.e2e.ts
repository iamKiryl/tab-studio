import { expect, test, type Page } from "@playwright/test";
import { openScore } from "./helpers";

/** The app on a phone (2.9): open a score, play it, see the neck and the measure being played. */

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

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
  "Timeline",
];

async function tapPlay(page: Page) {
  await page.getByRole("button", { name: "Play", exact: true }).tap();
  await expect
    .poll(() => page.getByRole("slider", { name: "Timeline" }).inputValue().then(Number), { timeout: 20_000 })
    .toBeGreaterThan(0.05);
}

/**
 * Watches the playing score: how often the cursor, the playing notes on the neck, or the
 * current measure's system were not on screen between the sticky panels.
 */
function watch(page: Page, durationMs: number) {
  return page.evaluate(async (duration) => {
    const problems: string[] = [];
    let seen = 0;
    const box = (element: Element) => element.getBoundingClientRect();
    const start = performance.now();
    // A page scroll to the next system takes a moment: only what stays wrong counts.
    let wrongSince: number | null = null;
    while (performance.now() - start < duration) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const board = box(document.querySelector("[data-instrument-monitor]")!);
      const footer = box(document.querySelector("[data-app-footer]")!);
      const cursor = document.querySelector("[data-cursor]");
      const wrong: string[] = [];
      if (!cursor) {
        wrong.push("no cursor");
      } else {
        seen += 1;
        const { left, right } = box(cursor);
        const system = box(cursor.closest(".score-system")!);
        if (left < 0 || right > window.innerWidth) wrong.push(`cursor at ${Math.round(left)}`);
        if (system.top < board.bottom - 1 || system.bottom > footer.top + 1) wrong.push("system covered");
      }
      for (const note of document.querySelectorAll("[data-instrument-monitor] [data-playing]")) {
        const { left, right } = box(note);
        if (left < 0 || right > window.innerWidth) wrong.push(`neck note at ${Math.round(left)}`);
      }
      if (wrong.length === 0) {
        wrongSince = null;
      } else {
        wrongSince ??= performance.now();
        if (performance.now() - wrongSince > 900) problems.push(...wrong);
      }
    }
    return { seen, problems: [...new Set(problems)] };
  }, durationMs);
}

test("every control is on screen in a short header", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  const { height, offScreen, pageWidth } = await page.evaluate((labels) => {
    const header = document.querySelector("[data-app-header]")!;
    return {
      height: header.getBoundingClientRect().height,
      offScreen: labels.filter((label) => {
        const box = header.querySelector(`[aria-label="${label}"], [title="${label}"]`)?.getBoundingClientRect();
        return !box || box.width === 0 || box.left < 0 || box.right > window.innerWidth;
      }),
      pageWidth: document.documentElement.scrollWidth,
    };
  }, CONTROLS);
  expect(offScreen).toEqual([]);
  expect(height).toBeLessThanOrEqual(140);
  expect(pageWidth).toBe(375);
});

test("the file picker takes any file: iPhone greys out the types it does not know", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("score-file-input")).not.toHaveAttribute("accept");
});

test.describe("with a mouse", () => {
  test.use({ hasTouch: false, isMobile: false });

  test("the file picker offers scores only", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("score-file-input")).toHaveAttribute("accept", /\.gp,.*\.musicxml/);
  });
});

test("the neck, the cursor and the whole system stay in view while playing", async ({ page }) => {
  // Dense measures: two of them side by side are wider than the phone.
  await openScore(page, "gp/rhythm.gp", "Rhythm Check");
  await tapPlay(page);
  const { seen, problems } = await watch(page, 9_000);
  expect(seen).toBeGreaterThan(50);
  expect(problems).toEqual([]);
});

test("a measure wider than the phone scrolls along with the cursor", async ({ page }) => {
  // Measure 2 is 32 notes of a 32nd, between two whole notes.
  await openScore(page, "dense.musicxml", "Dense Check");
  const overflow = await page.locator('[data-system-start="2"]').evaluate((system) => {
    const scroller = system.firstElementChild!;
    return scroller.scrollWidth - scroller.clientWidth;
  });
  expect(overflow).toBeGreaterThan(20);
  await tapPlay(page);
  const { problems } = await watch(page, 6_500);
  expect(problems).toEqual([]);
});

test("the tracks open over the score from the bottom bar", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  const button = page.getByRole("button", { name: "Guitar, tracks & mixer" });
  const mute = page.getByRole("button", { name: "Mute Bass" });
  await expect(button).toHaveCount(1);
  await expect(mute).toBeHidden();
  await tapPlay(page);

  await button.tap();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await mute.tap();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  // The transport stays at hand.
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeInViewport();
  await page.getByRole("button", { name: /^Bass, bass/ }).tap();

  await button.tap();
  await expect(mute).toBeHidden();
  await expect(page.getByTestId("tab-viewer").getByRole("heading", { name: "Bass" })).toBeVisible();
  const { problems } = await watch(page, 2_500);
  expect(problems).toEqual([]);
});

for (const width of [375, 981, 1400]) {
  test(`no measure is cut off at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await openScore(page, "gp/rhythm.gp", "Rhythm Check");
    const cut = await page.getByTestId("tab-viewer").evaluate((viewer) => {
      const { right } = viewer.getBoundingClientRect();
      return [...viewer.querySelectorAll<HTMLElement>("[data-measure]")]
        .filter((measure) => measure.getBoundingClientRect().right > right)
        .map((measure) => measure.dataset.measure);
    });
    expect(cut).toEqual([]);
  });
}
