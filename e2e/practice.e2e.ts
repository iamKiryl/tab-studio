import { expect, test, type Locator, type Page } from "@playwright/test";
import { tapAudioOutput } from "./audioTap";
import { fakeCableInput } from "./fakeInput";
import { openScore, play, sampleTimeline, timelineBeat } from "./helpers";

/**
 * Practice (3.1): a loop from A to B, and the tempo trainer that raises the speed as it goes
 * round. The built-in song is in 4/4 at 116 BPM.
 */

const DEMO_BPM = 116;

function press(button: Locator) {
  return button.press("Enter");
}

const practice = (page: Page) => page.getByRole("region", { name: "Practice" });
const markStart = (page: Page) => practice(page).getByRole("button", { name: /start \(A\)/ });
const markEnd = (page: Page) => practice(page).getByRole("button", { name: /end \(B\)/ });
/** What the tempo trainer says; the strip has another status, of Wait for me. */
const trainerStatus = (page: Page) => practice(page).getByRole("group", { name: "Tempo trainer" }).getByRole("status");
const speedSelect = (page: Page) => page.getByRole("combobox", { name: "Playback speed" });

async function openPractice(page: Page) {
  await press(page.getByRole("button", { name: "Practice", exact: true }));
  await expect(practice(page)).toBeVisible();
}

async function openDemo(page: Page) {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
}

/** Puts the cursor on a beat (0 is the start of the song) and sets the marks there. */
async function loopBeats(page: Page, first: number, last: number) {
  const timeline = page.getByRole("slider", { name: "Timeline" });
  await timeline.fill(String(first));
  await press(markStart(page));
  await timeline.fill(String(last));
  await press(markEnd(page));
}

/** The rounds in a row of samples: where the cursor goes back, a new one begins. */
function roundsOf(samples: Array<{ t: number; beat: number }>) {
  const rounds: Array<Array<{ t: number; beat: number }>> = [[]];
  samples.forEach((sample, index) => {
    if (index > 0 && sample.beat < samples[index - 1].beat - 0.25) {
      rounds.push([]);
    }
    rounds[rounds.length - 1].push(sample);
  });
  return rounds;
}

test("a loop goes from A to B, inside measures too, and is seen on the tab", async ({ page }) => {
  await openDemo(page);
  await openPractice(page);
  await expect(markEnd(page)).toBeDisabled();
  // From beat 2 of measure 2 to the end of beat 3 of measure 3.
  await loopBeats(page, 5, 10.5);
  await expect(markStart(page)).toHaveText("AM2, beat 2");
  await expect(markEnd(page)).toHaveText("BM3, beat 3");
  // The cursor is at A, ready to play.
  expect(await timelineBeat(page)).toBe(5);
  const tab = page.getByTestId("tab-viewer");
  await expect(tab.locator("[data-loop-mark]")).toHaveText(["A", "B"]);
  // Measures 2 and 3, over the number and on each of the six strings.
  await expect(tab.locator("[data-loop-shade]")).toHaveCount(2 * 7);

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => timelineBeat(page), { timeout: 20_000 }).toBeGreaterThan(5.2);
  // A round takes 3.1 s.
  const samples = await sampleTimeline(page, 7_500, 20);
  const beats = samples.map((sample) => sample.beat);
  expect(Math.min(...beats)).toBeGreaterThanOrEqual(4.99);
  expect(Math.max(...beats)).toBeLessThanOrEqual(11.01);
  expect(roundsOf(samples).length).toBeGreaterThanOrEqual(3);
  const [, whole] = roundsOf(samples);
  expect(whole[0].beat).toBeLessThan(5.2);
  expect(whole.at(-1)!.beat).toBeGreaterThan(10.7);

  await press(practice(page).getByRole("button", { name: "Clear" }));
  await expect(tab.locator("[data-loop-mark]")).toHaveCount(0);
  await expect.poll(() => timelineBeat(page), { timeout: 10_000 }).toBeGreaterThan(11.5);
});

test("a measure loop and A–B replace each other", async ({ page }) => {
  await openDemo(page);
  await openPractice(page);
  const measureLoop = page.getByRole("button", { name: "Loop measure 1" });
  await press(measureLoop);
  await loopBeats(page, 0, 1);
  await expect(measureLoop).toHaveAttribute("aria-pressed", "false");
  await expect(markEnd(page)).toHaveText("BM1, beat 2");
  await press(measureLoop);
  await expect(markStart(page)).toHaveText("A");
  await expect(markEnd(page)).toHaveText("B");
});

test("the keys A and B set the loop while the song plays, on any layout", async ({ page }) => {
  await openDemo(page);
  await openPractice(page);
  await play(page);
  await expect.poll(() => timelineBeat(page), { intervals: [10] }).toBeGreaterThan(1.9);
  // The A key on a Russian layout.
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ф", code: "KeyA" })));
  await expect(markStart(page)).toHaveText("AM1, beat 3");
  await expect.poll(() => timelineBeat(page), { intervals: [10] }).toBeGreaterThan(3.9);
  await page.keyboard.press("b");
  // The song goes round at once: to the bar line, which is the nearest beat.
  await expect(markEnd(page)).toHaveText("BM1, beat 4");
  const beats = (await sampleTimeline(page, 2_500, 20)).map((sample) => sample.beat);
  expect(Math.min(...beats)).toBeGreaterThanOrEqual(1.99);
  // The end of the first round may still be heard.
  expect(Math.max(...beats)).toBeLessThanOrEqual(4.3);
});

test("a loop over the end of a repeat plays the measures in a row", async ({ page }) => {
  // Played as 1 2 1 3 4 4 4 5: only the last 4 goes on to 5.
  await openScore(page, "repeats.musicxml", "Repeat Check");
  await openPractice(page);
  await loopBeats(page, 14, 17);
  await expect(markStart(page)).toHaveText("AM4, beat 3");
  await expect(markEnd(page)).toHaveText("BM5, beat 2");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => timelineBeat(page), { timeout: 20_000 }).toBeGreaterThan(14.2);
  const rounds = roundsOf(await sampleTimeline(page, 6_000, 20));
  expect(rounds.length).toBeGreaterThanOrEqual(3);
  for (const round of rounds.slice(1, -1)) {
    expect(round[0].beat).toBeGreaterThanOrEqual(13.99);
    expect(round[0].beat).toBeLessThan(14.3);
    expect(round.at(-1)!.beat).toBeGreaterThan(17.7);
  }
});

test("a loop out of a first ending goes the way the score does, and is not started over and over", async ({ page }) => {
  await openScore(page, "repeats.musicxml", "Repeat Check");
  await openPractice(page);
  // From the first ending (measure 2) to the second (3): measure 1 is played in between.
  await loopBeats(page, 6, 8);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => timelineBeat(page), { timeout: 20_000 }).toBeGreaterThan(6.2);
  const samples = await sampleTimeline(page, 7_000, 20);
  const measures = samples
    // The slider rounds to 0.01: the last moment of a measure reads as the start of the next.
    .filter(({ beat }) => beat % 4 !== 0)
    .map(({ beat }) => Math.floor(beat / 4) + 1)
    .filter((measure, index, all) => measure !== all[index - 1]);
  expect(measures.slice(0, 5)).toEqual([2, 1, 3, 2, 1]);
});

for (const [from, start] of [
  ["the start of the song", 0],
  ["inside it", 2],
  ["the ending it passes over", 5],
] as const) {
  test(`a loop over the endings goes round and round from ${from} (1.15)`, async ({ page }) => {
    await page.addInitScript(tapAudioOutput);
    await openScore(page, "repeats.musicxml", "Repeat Check");
    await openPractice(page);
    // Measures 1 to 3 are played in a row the second time only, as 1 3: eight beats, 4 seconds.
    await loopBeats(page, 0, 11.5);
    await page.getByRole("slider", { name: "Timeline" }).fill(String(start));
    await press(page.getByRole("button", { name: "Play", exact: true }));
    // From the ending that is passed over, the loop goes on at the second one (measure 3).
    await expect.poll(() => timelineBeat(page), { timeout: 20_000 }).toBeGreaterThan(start === 5 ? 8 : start + 0.1);
    const samples = await page.evaluate(async () => {
      const timeline = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]')!;
      const readPeak = (window as unknown as { __outputPeak: () => number }).__outputPeak;
      const taken: Array<{ t: number; beat: number; peak: number }> = [];
      const from = performance.now();
      while (performance.now() - from < 13_000) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        taken.push({ t: (performance.now() - from) / 1000, beat: Number(timeline.value), peak: readPeak() });
      }
      return taken;
    });
    const measures = samples
      // The slider rounds to 0.01: the last moment of a measure reads as the start of the next.
      .filter(({ beat }) => beat % 4 !== 0)
      .map(({ beat }) => Math.floor(beat / 4) + 1)
      .filter((measure, index, all) => measure !== all[index - 1]);
    expect(new Set(measures)).toEqual(new Set([1, 3]));
    // Three times back to the start, and heard all the way.
    expect(roundsOf(samples).length).toBeGreaterThanOrEqual(4);
    let heardAt = 0;
    let longestSilence = 0;
    for (const { t, peak } of samples) {
      longestSilence = Math.max(longestSilence, t - heardAt);
      heardAt = peak > 0.003 ? t : heardAt;
    }
    expect(longestSilence).toBeLessThan(0.5);
  });
}

/** Watches the loop: for each round the speed shown, and the one the cursor really moved at. */
async function watchRounds(page: Page, durationMs: number) {
  const samples = await page.evaluate(async (duration) => {
    const timeline = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]')!;
    const speed = document.querySelector<HTMLSelectElement>('select[aria-label="Playback speed"]')!;
    const taken: Array<{ t: number; beat: number; speed: number }> = [];
    const start = performance.now();
    while (performance.now() - start < duration) {
      await new Promise((resolve) => setTimeout(resolve, 16));
      taken.push({ t: (performance.now() - start) / 1000, beat: Number(timeline.value), speed: Number(speed.value) });
    }
    return taken;
  }, durationMs);
  const rounds = roundsOf(samples) as Array<typeof samples>;
  return rounds.slice(0, -1).map((round) => {
    // Away from the ends: there the cursor waits for the sound.
    const middle = round.slice(Math.ceil(round.length * 0.25), Math.floor(round.length * 0.9));
    const [first, last] = [middle[0], middle.at(-1)!];
    return {
      speed: middle[0].speed,
      moved: (last.beat - first.beat) / (last.t - first.t) / (DEMO_BPM / 60),
      from: round[0].beat,
      to: round.at(-1)!.beat,
    };
  });
}

test("the trainer raises the speed by 5 % after each round, up to the top", async ({ page }) => {
  await openDemo(page);
  await openPractice(page);
  const trainer = practice(page).getByRole("button", { name: "Trainer" });
  await press(trainer);
  await expect(speedSelect(page)).toHaveValue("0.6");
  await expect(trainerStatus(page)).toHaveText("Set a loop: A and B, a measure or a section");
  await practice(page).getByRole("combobox", { name: "Trainer top speed" }).selectOption("0.75");
  await loopBeats(page, 4, 5);
  await expect(trainerStatus(page)).toHaveText("0.6x, +5% after each round");

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => timelineBeat(page), { timeout: 20_000, intervals: [10] }).toBeGreaterThan(4.02);
  // Two beats: 1.7 s at first, 1.4 s at the top.
  const rounds = await watchRounds(page, 9_000);
  expect(rounds.map((round) => round.speed).slice(0, 5)).toEqual([0.6, 0.65, 0.7, 0.75, 0.75]);
  for (const round of rounds) {
    expect(Math.abs(round.moved / round.speed - 1), JSON.stringify(round)).toBeLessThan(0.05);
    expect(round.from).toBeGreaterThanOrEqual(3.99);
    expect(round.to).toBeLessThanOrEqual(6.01);
    expect(round.to).toBeGreaterThan(5.8);
  }
  await expect(trainerStatus(page)).toHaveText("Top speed reached");

  // Off, the speed stays; on again, the training starts over.
  await press(trainer);
  await expect(speedSelect(page)).toHaveValue("0.75");
  await press(trainer);
  await expect(speedSelect(page)).toHaveValue("0.6");
});

test("each round is heard once and without a break, also where the speed goes up", async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await openDemo(page);
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await press(page.getByRole("button", { name: "Solo Drums" }));
  await openPractice(page);
  await press(practice(page).getByRole("button", { name: "Trainer" }));
  await practice(page).getByRole("combobox", { name: "Trainer start speed" }).selectOption("0.8");
  // Measure 2: the drums strike on each eighth, 323 ms apart at 0.8x and 259 ms at 1x.
  await loopBeats(page, 4, 7);
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await expect(speedSelect(page)).toHaveValue("0.95", { timeout: 15_000 });
  await page.waitForTimeout(1_500);
  const strikes = await page.evaluate(() => {
    const { __envelope: envelope } = window as unknown as { __envelope: Array<{ t: number; peak: number }> };
    const loudest = Math.max(...envelope.map((window) => window.peak));
    const found: number[] = [];
    envelope.forEach(({ t, peak }, index) => {
      const before = Math.max(...envelope.slice(Math.max(0, index - 4), index).map((window) => window.peak), loudest * 0.005);
      if (index > 0 && peak > before * 2 && t - (found.at(-1) ?? -1) > 0.03) {
        found.push(t);
      }
    });
    return found;
  });
  const apart = strikes.slice(1).map((t, index) => t - strikes[index]);
  // Three rounds of eight strikes, and the start of the fourth.
  expect(apart.length).toBeGreaterThanOrEqual(26);
  expect(Math.min(...apart), JSON.stringify(apart)).toBeGreaterThan(0.25);
  // The synthesizer fills its buffer again at the new speed: 10-55 ms.
  expect(Math.max(...apart), JSON.stringify(apart)).toBeLessThan(0.42);
});

test("a round not played from A does not count", async ({ page }) => {
  await openDemo(page);
  await openPractice(page);
  await loopBeats(page, 4, 7);
  await press(practice(page).getByRole("button", { name: "Trainer" }));
  await page.getByRole("slider", { name: "Timeline" }).fill("7");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => timelineBeat(page), { timeout: 20_000, intervals: [20] }).toBeLessThan(5);
  await expect.poll(() => timelineBeat(page), { intervals: [20] }).toBeGreaterThan(5);
  await expect(speedSelect(page)).toHaveValue("0.6");
  // The next one is whole.
  await expect(speedSelect(page)).toHaveValue("0.65", { timeout: 8_000 });
});

test.describe("with the note check", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(tapAudioOutput);
    await page.addInitScript(fakeCableInput);
    await openDemo(page);
    // The input hears the bass alone: a player who plays the part right (see noteCheck.e2e.ts).
    await page.getByRole("slider", { name: "Room" }).fill("0");
    await press(page.getByRole("button", { name: "Solo Bass" }));
    await press(page.getByRole("button", { name: /^Bass, bass/ }));
    const panel = page.getByRole("region", { name: "Guitar input" });
    await press(panel.getByRole("button", { name: "Connect guitar" }));
    await press(panel.getByRole("button", { name: "Measure with a cable" }));
    await expect(panel.getByText(/Measured round trip \d+ ms/)).toBeVisible({ timeout: 5_000 });
    await press(panel.getByRole("button", { name: "Check my playing" }));
    await openPractice(page);
    await press(page.getByRole("button", { name: "Loop measure 1" }));
    await press(practice(page).getByRole("button", { name: "Trainer" }));
    await practice(page).getByRole("combobox", { name: "Trainer start speed" }).selectOption("0.9");
    await expect(trainerStatus(page)).toHaveText("0.9x, +5% after a clean round: 9 of 10 notes in time");
  });

  test("the speed goes up after a clean round", async ({ page }) => {
    await press(page.getByRole("button", { name: "Play", exact: true }));
    await expect(speedSelect(page)).toHaveValue("0.95", { timeout: 12_000 });
    await expect(trainerStatus(page)).toHaveText(/^0.95x now\. (\d) of \1 in time: clean$/);
    await expect(speedSelect(page)).toHaveValue("1", { timeout: 12_000 });
  });

  test("the speed stays after a round played late", async ({ page }) => {
    await page.evaluate(() => (window as unknown as { __cable: { setDelay(seconds: number): void } }).__cable.setDelay(0.145));
    await press(page.getByRole("button", { name: "Play", exact: true }));
    // Two rounds of 2.3 s, and the start of the third.
    await expect(trainerStatus(page)).toHaveText(/^\d of \d in time: 0\.9x once more$/, { timeout: 12_000 });
    await page.waitForTimeout(3_500);
    await expect(speedSelect(page)).toHaveValue("0.9");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

  test("the strip fits, and leaves room for a system of the tab", async ({ page }) => {
    await openDemo(page);
    await page.getByRole("button", { name: "Practice", exact: true }).tap();
    await loopBeats(page, 5, 10.5);
    await practice(page).getByRole("button", { name: "Trainer" }).tap();
    const { cut, room, pageWidth } = await page.evaluate(() => {
      const strip = document.querySelector("#practice-panel")!;
      const header = document.querySelector("[data-app-header]")!.getBoundingClientRect();
      const footer = document.querySelector("[data-app-footer]")!.getBoundingClientRect();
      return {
        // What Wait for me would do is left out on a phone while it is off.
        cut: [...strip.querySelectorAll("button, select, p")].filter((element) => {
          if (getComputedStyle(element).display === "none") {
            return false;
          }
          const box = element.getBoundingClientRect();
          return box.width === 0 || box.left < 0 || box.right > window.innerWidth;
        }).length,
        room: footer.top - header.bottom,
        pageWidth: document.documentElement.scrollWidth,
      };
    });
    expect(cut).toBe(0);
    expect(pageWidth).toBe(375);
    expect(room).toBeGreaterThan(300);
  });
});
