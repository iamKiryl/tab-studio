import { expect, test, type Page } from "@playwright/test";
import { tapAudioOutput } from "./audioTap";
import { fakeCableInput } from "./fakeInput";
import { openScore, timelineBeat } from "./helpers";

/**
 * Play for points (3.11): the notes come along a lane to a line and are judged there. The guitar
 * is a cable that plays what the song plays, a round trip late (see noteCheck.e2e.ts).
 */

const lane = (page: Page) => page.getByTestId("note-lane");
const result = (page: Page) => page.getByTestId("run-result");
const status = (page: Page) => page.getByRole("group", { name: "Play for points" }).getByRole("status");
/** Looked at often: a number that the next note, half a second later, changes. */
const SOON = { timeout: 10_000, intervals: [50] };
const points = async (page: Page) => Number((await lane(page).locator("[data-points]").textContent())!.replace(",", ""));

function press(page: Page, name: string | RegExp) {
  return page.getByRole("button", { name, exact: true }).first().press("Enter");
}

function setCable(page: Page, seconds: number) {
  return page.evaluate((delay) => (window as unknown as { __cable: { setDelay(seconds: number): void } }).__cable.setDelay(delay), seconds);
}

/** Connects the cable, measures it and turns the mode on for the track shown. */
async function turnOn(page: Page) {
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await press(page, "Connect guitar");
  await press(page, "Measure with a cable");
  await expect(page.getByText(/Measured round trip \d+ ms/)).toBeVisible({ timeout: 5_000 });
  await press(page, "Practice");
  await press(page, "Play for points");
  await expect(status(page)).toHaveText("Press Play");
}

/** The built-in song with the bass alone in it, the part the cable plays. */
async function openBass(page: Page) {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await press(page, "Solo Bass");
  await press(page, /^Bass, bass/);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.addInitScript(fakeCableInput);
});

test("a song played right to its end is the best run, after a reload too; a worse one is not", async ({ page }) => {
  await openScore(page, "repeat-tempo.musicxml", "Repeat Tempo Check");
  await turnOn(page);
  await expect(page.getByTestId("fretboard-viewer")).toHaveCount(0);
  await expect(lane(page)).toContainText("No best at 1x yet");
  await press(page, "Play");
  // 1 2 3 2 3 4, four notes each. 100 for a note and 5 more for each before it, up to 100 more.
  await expect(result(page)).toBeVisible({ timeout: 25_000 });
  await expect(result(page)).toContainText("New best3,750 points");
  await expect(result(page)).toContainText("24 of 24 in time · longest streak 24");
  // The note check counts each note of the tab once.
  await expect(page.getByRole("region", { name: "Note check" }).getByRole("status")).toHaveText(/: 16 of 16 in time/);

  // Off the beat all through: half the points of a note, and no streak.
  await setCable(page, 0.145);
  await press(page, "Play again");
  await expect(result(page)).toHaveCount(0);
  await expect(result(page)).toBeVisible({ timeout: 25_000 });
  await expect(result(page)).toContainText(/^1,[12]\d\d points/);
  await expect(result(page)).toContainText("The best at 1x is 3,750");
  await expect(result(page)).not.toContainText("New best");

  await openScore(page, "repeat-tempo.musicxml", "Repeat Tempo Check");
  await press(page, "Play for points");
  await expect(lane(page)).toContainText("Best at 1x: 3,750");
  await page.getByRole("combobox", { name: "Playback speed" }).selectOption("0.75");
  await expect(lane(page)).toContainText("No best at 0.75x yet");
});

test("each note is judged on the lane as it is played; one off the beat ends the streak", async ({ page }) => {
  await openBass(page);
  await turnOn(page);
  await press(page, "Play");
  await expect.poll(() => lane(page).locator("[data-streak]").textContent(), SOON).toBe("4");
  expect(await points(page)).toBe(100 + 105 + 110 + 115);
  await expect(lane(page).locator("[data-last-verdict]")).toHaveText("In time");
  await expect(lane(page).locator('[data-lane-note="hit"]').first()).toHaveClass(/bg-emerald-700/);
  await setCable(page, 0.145);
  await expect(lane(page).locator("[data-last-verdict]")).toHaveText("Late", { timeout: 5_000 });
  await expect(lane(page).locator("[data-streak]")).toHaveText("0");
  await expect(lane(page).locator('[data-lane-note="late"]').first()).toHaveClass(/bg-rose-600/);
  await press(page, "Pause");

  // A run that is broken off: what it came to, the same as the note check says, and no best.
  await expect(result(page)).toContainText("Only a whole song in one go counts as a best");
  const counted = /(\d+ of \d+ in time[^A-Z]*?) · longest/.exec((await result(page).textContent())!)![1];
  await expect(page.getByRole("region", { name: "Note check" }).getByRole("status")).toHaveText(`Pass 1: ${counted}`);
  await press(page, "Close the result");
  await expect(result(page)).toHaveCount(0);
  await expect(lane(page)).toContainText("No best at 1x yet");
});

test("a wrong note earns nothing and ends the streak", async ({ page }) => {
  await openBass(page);
  await turnOn(page);
  await press(page, "Play");
  await expect.poll(() => lane(page).locator("[data-streak]").textContent(), SOON).toBe("3");
  await page.evaluate(() => (window as unknown as { __cable: { wrongNote(hz: number): void } }).__cable.wrongNote(300));
  await expect(lane(page).locator("[data-last-verdict]")).toHaveText("Wrong", { timeout: 5_000 });
  await expect(lane(page).locator("[data-streak]")).toHaveText("0");
  await expect(lane(page).locator('[data-lane-note="wrong"]').first()).toHaveClass(/bg-rose-600/);
  const before = await points(page);
  await expect.poll(() => lane(page).locator('[data-lane-note="wrong"]').count(), { timeout: 5_000 }).toBeGreaterThan(2);
  expect(await points(page)).toBe(before);
});

test("the answer to a single note is on screen within 120 ms, and the lane goes with the sound", async ({ page }) => {
  await openBass(page);
  await turnOn(page);
  await press(page, "Play");
  const seen = await page.evaluate(async () => {
    const mover = document.querySelector<HTMLElement>("[data-lane-mover]")!;
    const contexts = (window as unknown as { __audioContexts: AudioContext[] }).__audioContexts;
    const context = contexts.filter(({ state, destination }) => state === "running" && !(destination instanceof AudioDestinationNode)).at(-1)!;
    const answers = new Map<number, number>();
    const start = performance.now();
    while (performance.now() - start < 8_000) {
      await new Promise(requestAnimationFrame);
      const x = -Number(/\((-?[\d.]+)px/.exec(mover.style.transform)?.[1] ?? 0);
      for (const note of mover.querySelectorAll<HTMLElement>('[data-lane-note="hit"]')) {
        const left = parseFloat(note.style.left);
        if (!answers.has(left)) {
          answers.set(left, x - left);
        }
      }
    }
    return { past: [...answers.values()], latency: (context.baseLatency || 0) + (context.outputLatency || 0) };
  });
  // The lane goes 150 pixels a second here. A note is struck a cable's length (25 ms) after it
  // leaves the synthesizer, and the lane shows it when it is heard, an output latency after that.
  const answers = seen.past.map((pixels) => (pixels / 150 + seen.latency - 0.025) * 1000);
  expect(answers.length).toBeGreaterThan(10);
  expect(Math.min(...answers)).toBeGreaterThan(0);
  expect(answers.sort((a, b) => a - b)[Math.floor(answers.length * 0.9)]).toBeLessThanOrEqual(120);
});

test("in a loop each round starts from nothing, and the last one stays to compare", async ({ page }) => {
  await openBass(page);
  await turnOn(page);
  await press(page, "Loop measure 1");
  // The loop's start comes again after its end.
  await expect(lane(page).locator("[data-lane-mover]")).not.toContainText("2");
  await press(page, "Play");
  await expect(lane(page)).toContainText("Last round 430", { timeout: 10_000 });
  await expect.poll(() => points(page), SOON).toBe(205);
  await expect(result(page)).toHaveCount(0);
});

test("the count-in brings the first notes to the line", async ({ page }) => {
  await openBass(page);
  await turnOn(page);
  await press(page, "Count-in");
  const x = () => lane(page).locator("[data-lane-mover]").evaluate((mover) => Number(/\((-?[\d.]+)px/.exec((mover as HTMLElement).style.transform)![1]));
  await press(page, "Play");
  await expect.poll(x, { timeout: 5_000 }).toBeGreaterThan(100);
  const [first, second] = [await x(), await page.waitForTimeout(300).then(x)];
  expect(second).toBeLessThan(first);
  expect(await timelineBeat(page)).toBe(0);
  // The first note, struck where the count-in ends, is in time.
  await expect(lane(page).locator("[data-streak]")).toHaveText("2", { timeout: 6_000 });
});

test("it takes the place of the neck and of Wait for me, and needs the guitar", async ({ page }) => {
  await openBass(page);
  await press(page, "Practice");
  const waitForMe = page.getByRole("button", { name: "Wait for me" });
  await press(page, "Wait for me");
  await press(page, "Play for points");
  await expect(waitForMe).toHaveAttribute("aria-pressed", "false");
  await expect(status(page)).toHaveText("Connect your guitar first");
  await press(page, "Wait for me");
  await expect(page.getByRole("button", { name: "Play for points" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("fretboard-viewer")).toBeVisible();
  await expect(lane(page)).toHaveCount(0);
});

for (const [name, width, height] of [["upright", 375, 667], ["small", 320, 568], ["on its side", 844, 390]] as const) {
  test(`on a phone ${name} the lane and the result are in view`, async ({ page }) => {
    await openBass(page);
    await turnOn(page);
    await page.setViewportSize({ width, height });
    await press(page, "Play");
    await expect.poll(() => points(page), { timeout: 10_000 }).toBeGreaterThan(400);
    const inView = async () => {
      const box = (await lane(page).boundingBox())!;
      const header = (await page.locator("[data-app-header]").boundingBox())!;
      const footer = (await page.locator("[data-app-footer]").boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
      expect(box.y + box.height).toBeLessThanOrEqual(footer.y + 1);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    };
    await inView();
    await press(page, "Pause");
    await expect(result(page)).toBeVisible();
    await inView();
    // Nothing of the result is cut off.
    expect(await result(page).evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(0);
    for (const button of await result(page).getByRole("button").all()) {
      const [inside, outside] = [(await button.boundingBox())!, (await result(page).boundingBox())!];
      expect(inside.y + inside.height).toBeLessThanOrEqual(outside.y + outside.height);
      expect(inside.y).toBeGreaterThanOrEqual(outside.y);
    }
  });
}
