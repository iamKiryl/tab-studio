import { expect, test } from "@playwright/test";
import { beatsPerSecond, openScore, play, sampleTimeline } from "./helpers";

// tempo-change.musicxml: 8 measures of quarter notes, 120 BPM, 60 BPM from measure 5 (beat 16).
test("the cursor follows the synthesizer through a tempo change", async ({ page }) => {
  await openScore(page, "tempo-change.musicxml", "Tempo Change Check");
  await play(page);
  const samples = await sampleTimeline(page, 11_500, 250);

  const before = samples.filter((sample) => sample.beat >= 1 && sample.beat <= 14);
  const after = samples.filter((sample) => sample.beat >= 16.5);
  expect(before.length).toBeGreaterThan(10);
  expect(after.length).toBeGreaterThan(5);
  expect(Math.abs(beatsPerSecond(before) - 2)).toBeLessThan(0.1);
  expect(Math.abs(beatsPerSecond(after) - 1)).toBeLessThan(0.1);

  // The cursor never stalls or steps back while the song plays straight through.
  for (let index = 1; index < samples.length; index += 1) {
    expect(samples[index].beat, `sample ${index} at ${samples[index].t.toFixed(2)} s`).toBeGreaterThan(
      samples[index - 1].beat,
    );
  }
});

// The built-in demo, 116 BPM in 4/4, plays through the synthesizer from alphaTex (1.1).
test("the demo plays through the synthesizer at its tempo, with notes lit", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await play(page);
  const samples = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
    const out: Array<{ t: number; beat: number; tab: boolean; board: boolean }> = [];
    const start = performance.now();
    while (performance.now() - start < 6_000) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      out.push({
        t: (performance.now() - start) / 1000,
        beat: Number(input?.value),
        tab: Boolean(document.querySelector("button[data-playing]")),
        board: Boolean(document.querySelector("[data-playing][data-fret]")),
      });
    }
    return out;
  });

  expect(Math.abs(beatsPerSecond(samples) - 116 / 60)).toBeLessThan(0.1);
  for (let index = 1; index < samples.length; index += 1) {
    expect(samples[index].beat, `sample ${index}`).toBeGreaterThan(samples[index - 1].beat);
  }
  // The rhythm part rests briefly between chords, so most moments, not all, show a note.
  expect(samples.filter((sample) => sample.tab).length / samples.length).toBeGreaterThan(0.6);
  expect(samples.filter((sample) => sample.board).length / samples.length).toBeGreaterThan(0.6);
});

// A Bluetooth speaker wakes up with the first sound, and Chrome learns its latency only then:
// the cursor waits for the sound to catch up and does not jump back to the start (3.6).
test("the cursor does not step back when the output latency becomes known late", async ({ page }) => {
  await page.addInitScript(() => {
    let playedAt = Infinity;
    addEventListener("click", () => { playedAt = performance.now(); }, true);
    Object.defineProperty(AudioContext.prototype, "outputLatency", {
      get: () => (performance.now() - playedAt > 200 ? 0.25 : 0),
    });
  });
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  const beats = await page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
        const shown: number[] = [];
        const start = performance.now();
        document.querySelector<HTMLButtonElement>('button[aria-label="Play"]')?.click();
        const frame = () => {
          shown.push(Number(input?.value));
          if (performance.now() - start < 2_000) {
            requestAnimationFrame(frame);
          } else {
            resolve(shown);
          }
        };
        frame();
      }),
  );

  expect(beats.at(-1)).toBeGreaterThan(2);
  for (let index = 1; index < beats.length; index += 1) {
    expect(beats[index], `frame ${index}`).toBeGreaterThanOrEqual(beats[index - 1]);
  }
});

// repeats.musicxml plays measures 1 2 1 3 4 4 4 5; each measure is one fret on string 5.
const FRET_OF_MEASURE: Record<number, string> = { 1: "0", 2: "2", 3: "3", 4: "5", 5: "7" };

test("the cursor and the playing note follow repeats and alternate endings", async ({ page }) => {
  await openScore(page, "repeats.musicxml", "Repeat Check");
  await play(page);
  const samples = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
    const out: Array<{ beat: number; tabFret: string | null; boardFret: string | null }> = [];
    const start = performance.now();
    while (performance.now() - start < 9_500) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      out.push({
        beat: Number(input?.value),
        tabFret: document.querySelector("button[data-playing]")?.textContent?.trim() ?? null,
        boardFret: document.querySelector("[data-playing][data-fret]")?.getAttribute("data-fret") ?? null,
      });
    }
    return out;
  });

  const order: number[] = [];
  for (const sample of samples) {
    const measure = Math.floor(sample.beat / 4) + 1;
    if (order.at(-1) !== measure) {
      order.push(measure);
    }
    // Skip the moment a measure changes, when the shown note may still be the last one.
    if (sample.beat % 4 > 0.25 && sample.beat % 4 < 3.75) {
      expect(sample.tabFret, `tab note at beat ${sample.beat}`).toBe(FRET_OF_MEASURE[measure]);
      expect(sample.boardFret, `fretboard note at beat ${sample.beat}`).toBe(FRET_OF_MEASURE[measure]);
    }
  }
  expect(order.slice(0, 5)).toEqual([1, 2, 1, 3, 4]);
});

test("playback stops at the song end instead of following the synth back to the start", async ({ page }) => {
  await openScore(page, "repeats.musicxml", "Repeat Check");
  // Start in the last measure, so the end comes quickly.
  await page.locator('button[data-measure="5"]').first().click();
  await play(page);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible({ timeout: 6_000 });
  expect(Number(await page.getByRole("slider", { name: "Timeline" }).inputValue())).toBe(20);
});

for (const width of [981, 1400]) {
  test(`the playing note stays visible and readable at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openScore(page, "tempo-change.musicxml", "Tempo Change Check");
    await play(page);

    const problems = await page.evaluate(async () => {
      const found: string[] = [];
      const start = performance.now();
      while (performance.now() - start < 7_000) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        const beat = Number(document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]')?.value);
        const at = `beat ${beat.toFixed(2)}`;
        const headerBottom = document.querySelector("[data-app-header]")!.getBoundingClientRect().bottom;
        const footerTop = document.querySelector("[data-app-footer]")?.getBoundingClientRect().top ?? innerHeight;
        const monitor = document.querySelector("[data-instrument-monitor]")!.getBoundingClientRect();

        if (monitor.top < headerBottom - 1 || monitor.bottom > footerTop + 1) {
          found.push(`${at}: fretboard ${monitor.top}-${monitor.bottom} outside ${headerBottom}-${footerTop}`);
        }
        const visibleTop = Math.max(headerBottom, monitor.bottom) - 1;
        // Auto-scroll reacts to a measure change; give it the first 0.4 beat of each measure.
        const settled = beat % 4 > 0.4;
        const measure = Math.floor(beat / 4) + 1;
        const header = document.querySelector(`button[data-measure="${measure}"]`)?.getBoundingClientRect();
        if (settled && (!header || header.top < visibleTop || header.bottom > footerTop + 1)) {
          found.push(`${at}: measure ${measure} header not on screen`);
        }

        const tabNote = document.querySelector<HTMLElement>("button[data-playing]");
        if (!tabNote) {
          found.push(`${at}: no playing note in the tab`);
        } else {
          const box = tabNote.getBoundingClientRect();
          const style = getComputedStyle(tabNote);
          if (settled && (box.top < visibleTop || box.bottom > footerTop + 1)) {
            found.push(`${at}: playing tab note at ${box.top}-${box.bottom} is hidden`);
          }
          if (style.backgroundColor === style.color) {
            found.push(`${at}: playing tab note text has its background colour ${style.color}`);
          }
        }
        if (!document.querySelector("[data-playing][data-fret]")) {
          found.push(`${at}: no playing note on the fretboard`);
        }

        // The highlight switches instantly: no animation or transition (2.0.1).
        for (const element of document.querySelectorAll<HTMLElement>("[data-playing]")) {
          const style = getComputedStyle(element);
          const moving =
            style.animationName !== "none" ||
            style.transitionDuration.split(",").some((value) => parseFloat(value) > 0);
          if (moving) {
            found.push(`${at}: ${element.tagName} highlight animates (${style.animationName}, ${style.transitionDuration})`);
          }
        }
      }
      return found;
    });

    expect(problems).toEqual([]);
  });
}
