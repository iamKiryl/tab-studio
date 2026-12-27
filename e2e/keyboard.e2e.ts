import { expect, test, type Page } from "@playwright/test";
import { openScore, timelineBeat } from "./helpers";

/**
 * The app from the keyboard and as a screen reader names it (3.7). In Chrome only: Safari's Tab
 * goes past buttons unless the user turns that on.
 */

/** The accessible name's sources of the element in focus: enough to tell the controls apart. */
function focused(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const inScore = Boolean(element.closest('[data-testid="tab-viewer"] [data-reader-keys]'));
    return { name: element.getAttribute("aria-label") || element.title || element.textContent!.trim(), inScore };
  });
}

/** Presses Tab until the control is in focus. */
async function tabTo(page: Page, name: string | RegExp) {
  for (let presses = 0; presses < 80; presses += 1) {
    await page.keyboard.press("Tab");
    const { name: current } = await focused(page);
    if (typeof name === "string" ? current === name : name.test(current)) {
      return;
    }
  }
  throw new Error(`Tab does not reach ${name}`);
}

test("open a song, loop a measure and play it, with the keyboard only", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });

  await tabTo(page, "Open a Guitar Pro or MusicXML score");
  await page.keyboard.press("Enter");
  // The library opens with this button in focus: a second Enter is enough.
  await expect(page.getByRole("button", { name: "Choose a file" })).toBeFocused();
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles("test-fixtures/gp/band.gp");
  await expect(page.getByRole("heading", { name: "Band Check" })).toBeVisible();
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });

  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("current-measure")).toContainText("Measure 2");
  await tabTo(page, "Loop measure 2");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Loop measure 2" })).toHaveAttribute("aria-pressed", "true");

  // On a button Space presses it; on the timeline it plays.
  await tabTo(page, "Timeline");
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  // Measure 2 is beats 4-8, 2.4 s: it comes round without leaving.
  const beats = new Set<number>();
  let wrapped = false;
  let last = 4;
  await expect.poll(async () => {
    const beat = await timelineBeat(page);
    wrapped ||= beat < last - 1;
    last = beat;
    beats.add(Math.floor(beat));
    return wrapped;
  }, { timeout: 10_000, intervals: [100] }).toBe(true);
  expect([...beats].filter((beat) => beat < 4 || beat > 8)).toEqual([]);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("the score is one stop of Tab; the arrows go by measures and by notes", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  await page.keyboard.press("ArrowRight");
  await tabTo(page, "Measure 2");
  expect((await focused(page)).inScore).toBe(true);

  // The focus goes with the measure, into the next system too.
  for (const measure of [3, 4, 5]) {
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => focused(page).then(({ name }) => name)).toMatch(new RegExp(`^Measure ${measure}\\b`));
  }
  expect((await focused(page)).name).toBe("Measure 5, Chorus");
  await expect(page.locator('button[data-measure][aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="tab-viewer"] [data-reader-keys] button[tabindex="0"]')).toHaveCount(1);

  const start = await timelineBeat(page);
  expect(start).toBe(16);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => timelineBeat(page)).toBeGreaterThan(start);
  expect(await timelineBeat(page)).toBeLessThanOrEqual(start + 1);
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => timelineBeat(page)).toBe(start);
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => timelineBeat(page)).toBeLessThan(start);

  // Out of the score with the next Tab: not note by note.
  await page.keyboard.press("Tab");
  expect((await focused(page)).inScore).toBe(false);
});

test("after a click on a note, Space plays from it", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  await page.getByRole("button", { name: /^Fret \d+, string 6, .*measure 2, beat 3$/ }).click();
  await expect.poll(() => timelineBeat(page)).toBe(6);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect.poll(() => timelineBeat(page), { timeout: 10_000 }).toBeGreaterThan(6.2);
});

// 3.9: the key is found by its place where the layout has no Latin letters.
for (const [layout, key] of [["Latin", "l"], ["Russian", "д"]]) {
  test(`L loops the current section and lets it go, on a ${layout} layout`, async ({ page }) => {
    await page.goto("/");
    const section = page.getByRole("combobox", { name: "Loop section selection" });
    const pressL = () =>
      page.evaluate((key) => window.dispatchEvent(new KeyboardEvent("keydown", { key, code: "KeyL", bubbles: true })), key);
    await expect(section).toHaveValue("");
    await pressL();
    await expect(section.locator("option:checked")).toHaveText("Intro (M1-4)");
    await pressL();
    await expect(section).toHaveValue("");
  });
}

test("notes are named by fret, string, measure and beat; hits by drum", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  const score = page.getByTestId("tab-viewer");
  // Strings as players number them: 6 is the low E.
  await expect(score.getByRole("button", { name: "Fret 0, string 6, measure 1, beat 1", exact: true })).toHaveCount(1);
  await expect(score.getByRole("button", { name: "Fret 0, string 6, measure 1, beat 1.5", exact: true })).toHaveCount(1);
  await expect(page.getByRole("slider", { name: "Timeline" })).toHaveAttribute("aria-valuetext", "Measure 1, beat 1");
  await expect(page.getByRole("group", { name: "Fretboard size" })).toBeVisible();

  await page.getByRole("button", { name: /^Drums, drums/ }).click();
  await expect(score.getByRole("button", { name: "Kick, measure 1, beat 1", exact: true })).toHaveCount(1);
  // One stop for the drum monitor's row of hits as well.
  await expect(page.locator('[data-drum-cue][tabindex="0"]')).toHaveCount(1);
});

test("every control has a name", async ({ page }) => {
  await page.goto("/");
  for (const track of [/^Rhythm Guitar, guitar/, /^Drums, drums/]) {
    await page.getByRole("button", { name: track }).click();
    const nameless = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button, input:not([type=file]), select, [role=radio]")]
        .filter((element) => {
          const label = (element as HTMLInputElement).labels?.[0]?.textContent;
          return !(element.getAttribute("aria-label") || element.title || element.textContent!.trim() || label?.trim());
        })
        .map((element) => element.outerHTML.slice(0, 120)),
    );
    expect(nameless).toEqual([]);
  }
});
