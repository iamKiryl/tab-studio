import { expect, test, type Page } from "@playwright/test";
import { openScore, play } from "./helpers";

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

// 2.4: one label per note, readable at any width. The demo opens on a chord on strings 4, 5, 6.
test("chord notes have one label each and do not overlap at 981 px", async ({ page }) => {
  await page.setViewportSize({ width: 981, height: 800 });
  await page.goto("/");
  const panel = page.getByTestId("fretboard-viewer");
  const readNotes = () =>
    panel.locator("[data-playing]").evaluateAll((notes) =>
      notes.map((note) => {
        const { top, bottom, left, right } = note.getBoundingClientRect();
        return { text: note.textContent, top, bottom, clipped: note.scrollWidth > note.clientWidth, width: right - left };
      }),
    );

  const notes = await readNotes();
  expect(notes.map((note) => note.text)).toEqual(["E", "B", "E"]);
  for (let index = 1; index < notes.length; index += 1) {
    expect(notes[index].top).toBeGreaterThanOrEqual(notes[index - 1].bottom);
  }
  expect(notes.some((note) => note.clipped)).toBe(false);
  // Strings are numbered as players do: 6 is the low E.
  await expect(panel.getByText("S6 E F0")).toBeVisible();

  await page.getByLabel("Note display").getByRole("button", { name: "Fret" }).click();
  expect((await readNotes()).map((note) => note.text)).toEqual(["2", "2", "0"]);
});

// repeats.musicxml plays measures 1 2 1 3 4 4 4 5; each measure is one fret on string 5.
test("the next note is shown while playing, through repeats", async ({ page }) => {
  await openScore(page, "repeats.musicxml", "Repeat Check");
  await play(page);
  const samples = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
    const out: Array<{ beat: number; playing: string; next: string; again: boolean; moving: boolean }> = [];
    const start = performance.now();
    while (performance.now() - start < 9_500) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const playing = document.querySelector<HTMLElement>("[data-playing][data-fret]");
      const next = document.querySelector<HTMLElement>('[data-next-step="1"]');
      const style = next && getComputedStyle(next);
      out.push({
        beat: Number(input?.value),
        playing: playing?.dataset.fret ?? "",
        next: next?.dataset.nextFret ?? "",
        again: playing?.dataset.again !== undefined,
        moving: Boolean(style && (style.animationName !== "none" || parseFloat(style.transitionDuration) > 0)),
      });
    }
    return out;
  });

  expect(samples.some((sample) => sample.moving)).toBe(false);
  // The last note of each measure: what is shown is the fret of the measure played next.
  const changes: string[] = [];
  for (const { beat, playing, next } of samples) {
    if (beat % 4 > 3.2 && beat % 4 < 3.8 && next) {
      const change = `${playing}>${next}`;
      if (changes.at(-1) !== change) {
        changes.push(change);
      }
    }
  }
  expect(changes.slice(0, 4)).toEqual(["0>2", "2>0", "0>3", "3>5"]);
  // Before that the same fret is played again: the playing note says so, and nothing else does.
  const middle = samples.filter(({ beat, playing }) => playing && beat % 4 > 0.3 && beat % 4 < 2.7);
  expect(middle.length).toBeGreaterThan(10);
  expect(middle.filter(({ again, next }) => !again || next)).toEqual([]);
});

// 2.14: "playing > next, second..."; "-" where a nearer or a playing note has the place.
test("the notes ahead are shown in order, five of them", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Lead Guitar, guitar/ }).click();
  const neck = () =>
    page.getByTestId("fretboard-viewer").evaluate((panel) => {
      const frets = (selector: string) =>
        [...panel.querySelectorAll<HTMLElement>(selector)]
          .map((note) => note.dataset.fret ?? note.dataset.nextFret)
          .join("+") || "-";
      const ahead = [1, 2, 3, 4, 5].map((step) => frets(`[data-next-step="${step}"]`));
      return `${frets("[data-playing][data-fret]")} > ${ahead.join(", ")}`;
    });

  for (const [index, expected] of [
    "0 > 3, 0, 3, 2, -",
    "3 > 0, 3, 2, -, -",
    "0 > 3, 2, -, 3, 5",
    "3 > 2, -, 3, 5, 5",
    "2 > 3, 3, 5, 5, 4",
    "3 > 3, 5, 5, 4, 7",
    "3 > 5, 5, 4, 7, -",
    "5 > 5, 4, 7, -, -",
    "5 > 4, 7, 5, 3, -",
    "4 > 7, 5+5, 3, -, -",
    "7 > 5+5, 3, -, 5, -",
    "5+5 > 3, -, 5, 4, -",
  ].entries()) {
    if (index > 0) {
      await page.keyboard.press("Shift+ArrowRight");
    }
    await expect.poll(neck, `note ${index + 1}`).toBe(expected);
  }
});

test("the notes ahead fit their row, the nearer the clearer", async ({ page }) => {
  for (const size of [{ width: 1400, height: 900 }, { width: 375, height: 667 }, { width: 844, height: 340 }]) {
    await page.setViewportSize(size);
    await page.goto("/");
    const lead = page.getByRole("button", { name: /^Lead Guitar, guitar/ });
    if (!(await lead.isVisible())) {
      await page.getByRole("button", { name: "Tracks", exact: false }).last().click();
    }
    await lead.click();
    const notes = await page.locator("[data-next-step]").evaluateAll((all) =>
      all
        .map((note) => ({
          step: Number((note as HTMLElement).dataset.nextStep),
          height: note.getBoundingClientRect().height,
          row: note.parentElement!.getBoundingClientRect().height,
        }))
        .sort((left, right) => left.step - right.step),
    );
    expect(notes.map((note) => note.step), `${size.width}`).toEqual([1, 2, 3, 4]);
    for (const { height, row } of notes) {
      expect(height).toBeLessThan(row);
    }
    expect(notes[0].height).toBeGreaterThan(notes[3].height);
  }
});

/** Whether the system with a measure is wholly between the fretboard and the footer. */
function systemInView(page: Page, measure: number) {
  return page.evaluate((measure) => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const board = box("[data-instrument-monitor]");
    const system = document
      .querySelector(`button[data-measure="${measure}"]`)
      ?.closest(".score-system")
      ?.getBoundingClientRect();
    return {
      boardOnScreen: board.top >= box("[data-app-header]").bottom - 1,
      systemOnScreen: Boolean(system && system.top >= board.bottom && system.bottom <= box("[data-app-footer]").top),
    };
  }, measure);
}

// 2.6: a small window shows the fretboard and a whole system of the tab under it.
test("981x729 shows the fretboard and a whole system, at the start and while playing", async ({ page }) => {
  await page.setViewportSize({ width: 981, height: 729 });
  await page.goto("/");
  const inView = { boardOnScreen: true, systemOnScreen: true };
  expect(await systemInView(page, 1)).toEqual(inView);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole("button", { name: /^Verse/ }).first().click();
  await play(page);
  // The verse is measures 5-8, the second system. Chords, single notes and rests go by.
  await expect.poll(() => systemInView(page, 5)).toEqual(inView);
  const heights = await page.evaluate(async () => {
    const seen = new Set<number>();
    const start = performance.now();
    while (performance.now() - start < 5_000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      seen.add(document.querySelector("[data-instrument-monitor]")!.getBoundingClientRect().height);
    }
    return [...seen];
  });
  // What is playing does not change the panel's height, so the tab does not jump.
  expect(heights).toHaveLength(1);
  expect(await systemInView(page, 5)).toEqual(inView);
});

test("the side panel folds into a bar on a narrow window only", async ({ page }) => {
  await page.setViewportSize({ width: 981, height: 729 });
  await page.goto("/");
  const bar = page.getByRole("button", { name: /Guitar, tracks & mixer/ });
  const mute = page.getByRole("button", { name: "Mute Bass" });
  await expect(bar).toHaveAttribute("aria-expanded", "false");
  await expect(bar).toContainText("Rhythm Guitar");
  await expect(mute).toBeHidden();

  await bar.click();
  await expect(mute).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect guitar" })).toBeVisible();
  await page.reload();
  await expect(mute).toBeVisible();
  await bar.click();
  await expect(mute).toBeHidden();

  // Beside the score there is room: always open, whatever was chosen on a narrow window.
  await page.setViewportSize({ width: 1400, height: 800 });
  await expect(bar).toBeHidden();
  await expect(mute).toBeVisible();
});
