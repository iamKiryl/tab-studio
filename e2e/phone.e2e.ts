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
  "Practice",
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

/** What is under the header, neck, tab and footer of the page as it is now, from the top. */
function layout(page: Page) {
  return page.evaluate(() => {
    const box = (element: Element | null | undefined) => element!.getBoundingClientRect();
    const system = box(document.querySelector("[data-cursor]")?.closest(".score-system"));
    const neck = box(document.querySelector("[data-instrument-monitor]"));
    const header = box(document.querySelector("[data-app-header]"));
    return {
      header: Math.round(header.height),
      /** The neck, or drum monitor, is wholly under the header. */
      neckInView: neck.top >= header.bottom - 1,
      systemTop: Math.round(system.top - Math.max(header.bottom, neck.top >= header.bottom - 1 ? neck.bottom : 0)),
      systemBottom: Math.round(box(document.querySelector("[data-app-footer]")).top - system.bottom),
    };
  });
}

// 2.12: Safari's bars take a phone's height: 667x331 is an iPhone SE on its side, 844x340 an iPhone 14.
for (const [width, height] of [[844, 340], [667, 331]]) {
  for (const instrument of ["guitar", "drums"]) {
    test(`on its side, ${width}x${height}, the phone shows the whole system being played: ${instrument}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openScore(page, "gp/band.gp", "Band Check");
      if (instrument === "drums") {
        const bar = page.getByRole("button", { name: /Guitar, tracks & mixer/ });
        await bar.tap();
        await page.getByRole("button", { name: /^Drums, drums/ }).tap();
        await bar.tap();
      }
      // The neck is at the top of the page; Play takes the reader to the tab, in the first measure too.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await tapPlay(page);
      await expect.poll(() => layout(page).then((now) => Math.min(now.systemTop, now.systemBottom))).toBeGreaterThanOrEqual(0);
      const { problems } = await watchSystem(page, 9_000);
      expect(problems).toEqual([]);
      const offScreen = await page.evaluate((labels) => {
        const header = document.querySelector("[data-app-header]")!;
        return labels.filter((label) => {
          const box = header.querySelector(`[aria-label^="${label}"], [title="${label}"]`)?.getBoundingClientRect();
          return !box || box.width === 0 || box.left < 0 || box.right > window.innerWidth || box.bottom > 80;
        });
      }, CONTROLS.filter((label) => label !== "Play" && label !== "Loop measure 1").concat("Pause", "Loop measure"));
      expect(offScreen).toEqual([]);
      const title = await page.getByRole("heading", { name: "Band Check" }).boundingBox();
      expect(title!.width).toBeGreaterThan(40);
    });
  }
}

/** Like `watch`, for a window where the neck is not kept on screen. */
function watchSystem(page: Page, durationMs: number) {
  return page.evaluate(async (duration) => {
    const problems = new Set<string>();
    const start = performance.now();
    let wrongSince: number | null = null;
    while (performance.now() - start < duration) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const system = document.querySelector("[data-cursor]")?.closest(".score-system")?.getBoundingClientRect();
      const inView = system && system.top >= box("[data-app-header]").bottom - 1 && system.bottom <= box("[data-app-footer]").top + 1;
      wrongSince = inView ? null : (wrongSince ?? performance.now());
      if (wrongSince !== null && performance.now() - wrongSince > 900) {
        problems.add(system ? `system at ${Math.round(system.top)}-${Math.round(system.bottom)}` : "no cursor");
      }
    }
    return { problems: [...problems] };
  }, durationMs);
}

test("375x553, a small phone with Safari's bars open, shows the neck and the whole system", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 553 });
  // Six strings and a row for techniques: the tallest system there is for a guitar.
  await openScore(page, "gp/rhythm.gp", "Rhythm Check");
  await tapPlay(page);
  const { seen, problems } = await watch(page, 9_000);
  expect(seen).toBeGreaterThan(50);
  expect(problems).toEqual([]);
  // The notes of a chord do not touch on the lower strings' rows.
  const rows = await page.locator("[data-string-line]").evaluateAll((lines) => [
    ...new Set(lines.map((line) => Math.round(line.getBoundingClientRect().top))),
  ]);
  const note = await page.locator("[data-instrument-monitor] [data-playing]").first().evaluate((node) => node.getBoundingClientRect().height);
  expect(Math.min(...rows.slice(1).map((top, index) => top - rows[index]))).toBeGreaterThan(note);
});

test("turning the phone keeps the measure being played on screen", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  await page.getByRole("button", { name: /^Chorus/ }).first().tap();
  for (const [width, height] of [[812, 340], [375, 812]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => {
      const now = await layout(page);
      return Math.min(now.systemTop, now.systemBottom);
    }).toBeGreaterThanOrEqual(0);
  }
});

/**
 * An iPhone stops the page's own scroll when a finger touches the screen. Here the scroll itself is
 * cut short after 10 px, as if by the finger, which is then lifted, dragged first or not.
 */
function touchWhileScrolling(page: Page, drag: boolean) {
  return page.evaluate(async (drag) => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const touch = (type: string) => document.querySelector("main")!.dispatchEvent(new Event(type, { bubbles: true }));
    const scrollTo = window.scrollTo.bind(window);
    const from = window.scrollY;
    window.scrollTo = (() => {
      window.scrollTo = scrollTo;
      scrollTo({ top: from + 10, behavior: "instant" });
    }) as typeof window.scrollTo;
    [...document.querySelectorAll<HTMLButtonElement>("footer button")].find((button) => /^Chorus/.test(button.textContent!))!.click();
    await wait(300);
    const held = window.scrollY - from;
    touch("touchstart");
    if (drag) touch("touchmove");
    touch("touchend");
    await wait(1_000);
    return { held, movedOn: window.scrollY - from - held };
  }, drag);
}

test("a tap that stops the scroll to a section lets it go on; a drag is left alone", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  const tapped = await touchWhileScrolling(page, false);
  expect(tapped.held).toBe(10);
  expect(tapped.movedOn).toBeGreaterThan(50);

  await openScore(page, "gp/band.gp", "Band Check");
  const dragged = await touchWhileScrolling(page, true);
  expect(dragged).toEqual({ held: 10, movedOn: 0 });
});
