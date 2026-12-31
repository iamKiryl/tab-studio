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

// repeat-tempo.musicxml: played 1 2 3 2 3 4; 100 BPM written for measures 1 and 2, 150 from measure 3 (beat 8).
test("back at a repeat start the tempo is the one written there, shown and heard (1.16)", async ({ page }) => {
  await openScore(page, "repeat-tempo.musicxml", "Repeat Tempo Check");
  await play(page);
  const samples = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
    const tempo = Array.from(document.querySelectorAll("span")).find((span) => /^\d+ BPM$/.test(span.textContent ?? ""));
    const out: Array<{ t: number; beat: number; bpm: number }> = [];
    const start = performance.now();
    while (performance.now() - start < 10_500) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      out.push({ t: (performance.now() - start) / 1000, beat: Number(input?.value), bpm: parseInt(tempo?.textContent ?? "") });
    }
    return out;
  });

  const secondRound = samples.slice(samples.findIndex(({ beat }, index) => index > 0 && beat < samples[index - 1].beat - 4));
  for (const { from, to, bpm } of [{ from: 4, to: 8, bpm: 100 }, { from: 8, to: 12, bpm: 150 }]) {
    const measure = secondRound.filter(({ beat }) => beat > from + 0.2 && beat < to - 0.2);
    expect(measure.length).toBeGreaterThan(8);
    expect(new Set(measure.map((sample) => sample.bpm))).toEqual(new Set([bpm]));
    expect(beatsPerSecond(measure) * 60).toBeGreaterThan(bpm - 8);
    expect(beatsPerSecond(measure) * 60).toBeLessThan(bpm + 8);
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

// Wired headphones, a quick and a slow Bluetooth speaker. Measure 2 of band.gp is beats 4-8 at 100 BPM, 2.4 s.
for (const latencyMs of [20, 126, 250]) {
  test(`a loop plays round with an output latency of ${latencyMs} ms (1.14)`, async ({ page }) => {
    await page.addInitScript((seconds) => {
      Object.defineProperty(AudioContext.prototype, "outputLatency", { get: () => seconds });
      const counted = window as unknown as { seeks: number };
      counted.seeks = 0;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, message: { cmd?: string }, ...rest: never[]) {
        if (message?.cmd?.endsWith("setTickPosition")) {
          counted.seeks += 1;
        }
        return post.call(this, message, ...rest);
      } as typeof post;
    }, latencyMs / 1000);
    await openScore(page, "gp/band.gp", "Band Check");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("current-measure")).toContainText("Measure 2");

    const playFor = (ms: number) =>
      page.evaluate(
        (ms) =>
          new Promise<{ beats: number[]; seeks: number }>((resolve) => {
            const counted = window as unknown as { seeks: number };
            const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
            const beats: number[] = [];
            const start = performance.now();
            counted.seeks = 0;
            document.querySelector<HTMLButtonElement>('button[aria-label="Play"]')?.click();
            const frame = () => {
              beats.push(Number(input?.value));
              if (performance.now() - start < ms) {
                requestAnimationFrame(frame);
              } else {
                resolve({ beats, seeks: counted.seeks });
              }
            };
            frame();
          }),
        ms,
      );

    // Without a loop: the cursor waits at the start for the first sound, never before it.
    const straight = await playFor(1_000);
    expect(Math.min(...straight.beats)).toBeGreaterThanOrEqual(4);
    expect(straight.beats.at(-1)).toBeGreaterThan(4.5);

    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await page.keyboard.press("ArrowRight");
    await page.getByRole("button", { name: "Loop measure 2" }).click();
    const { beats, seeks } = await playFor(6_500);
    const wraps = beats.flatMap((beat, index) => (index > 0 && beat < beats[index - 1] - 1 ? [index] : []));
    expect(wraps.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...beats)).toBeGreaterThanOrEqual(4);
    expect(Math.max(...beats)).toBeLessThan(8.1);
    // Each pass is shown to its end, while the last of it is still heard.
    for (const wrap of wraps) {
      expect(beats[wrap - 1]).toBeGreaterThan(7.7);
    }
    // The app moves the synthesizer once, on Play; the loop goes round by itself.
    expect(seeks).toBe(1);
  });
}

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
    // The slider rounds to 0.01: the last moment of a measure reads as the start of the next.
    if (sample.beat > 0 && sample.beat % 4 === 0) {
      continue;
    }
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
