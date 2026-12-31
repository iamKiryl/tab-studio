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

/** Connects the cable, measures it (`seconds` long) and turns the mode on for the track shown. */
async function turnOn(page: Page, seconds?: number) {
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await press(page, "Connect guitar");
  if (seconds !== undefined) {
    await setCable(page, seconds);
  }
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

test("in a loop a first note struck a little early is the new round's", async ({ page }) => {
  await openBass(page);
  // The cable is 35 ms shorter than it was measured: every note comes that much early, in time.
  await turnOn(page, 0.06);
  await setCable(page, 0.025);
  await press(page, "Loop measure 1");
  await press(page, "Play");
  // Four notes a round, all of them each time, and none from past the loop's end.
  const last = lane(page).getByText(/^Last round/);
  await expect(last).toHaveText("Last round 430", { timeout: 10_000 });
  const seen = await last.evaluate(async (element) => {
    const texts = new Set<string>();
    // Three more rounds.
    for (const from = performance.now(); performance.now() - from < 6_600; await new Promise(requestAnimationFrame)) {
      texts.add(element.textContent!);
    }
    return { texts: [...texts], shown: element.isConnected };
  });
  expect(seen).toEqual({ texts: ["Last round 430"], shown: true });
  await expect(page.locator('[data-verdict][aria-label*="measure 1,"]')).toHaveCount(4);
  await expect(page.locator('[data-verdict][aria-label*="measure 2,"]')).toHaveCount(0);
});

test("a loop longer than the lane is ahead shows its start after its end", async ({ page }) => {
  await openScore(page, "gp/long.gp", "Long Check");
  await press(page, "Practice");
  // A score this long takes the synthesizer a moment.
  await expect(page.getByRole("button", { name: "Play for points" })).toBeEnabled({ timeout: 20_000 });
  await press(page, "Play for points");
  await expect(lane(page)).toBeVisible();
  await page.keyboard.press("a");
  for (let measure = 1; measure < 21; measure += 1) {
    await page.keyboard.press("ArrowRight");
  }
  await page.keyboard.press("b");
  await expect.poll(() => timelineBeat(page)).toBe(0);
  for (let measure = 1; measure < 20; measure += 1) {
    await page.keyboard.press("ArrowRight");
  }
  const bars = () => lane(page).locator("[data-lane-mover] > div > span").allTextContents();
  await expect.poll(async () => (await bars()).slice(0, 4)).toEqual(["20", "21", "1", "2"]);
});

test("another track, and a cable measured again, go on being judged while the song plays", async ({ page }) => {
  await openBass(page);
  await press(page, /^Lead Guitar, guitar/);
  await turnOn(page);
  await press(page, "Play");
  await expect.poll(() => timelineBeat(page), { timeout: 10_000 }).toBeGreaterThan(2);
  await press(page, /^Bass, bass/);
  await expect.poll(() => lane(page).locator("[data-streak]").textContent(), SOON).toBe("4");
  await press(page, "Measure with a cable");
  await expect(page.getByText(/Measured round trip \d+ ms|No click came back/)).toBeVisible({ timeout: 5_000 });
  const before = await points(page);
  await expect.poll(() => points(page), SOON).not.toBe(before);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("a shorter song opens with the mode on, and it can be turned off without the synthesizer", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openBass(page);
  await press(page, "Practice");
  await press(page, "Play for points");
  await expect(lane(page)).toBeVisible();
  // 16 measures, then 4: right after opening, the synthesizer still has the 16.
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/repeat-tempo.musicxml");
  await expect(page.getByRole("heading", { name: "Repeat Tempo Check" })).toBeVisible();
  await expect(lane(page).locator("[data-lane-mover]")).toContainText("4");
  expect(errors).toEqual([]);

  // The next song plays through an output that cannot say when each note sounds.
  await page.evaluate(() => Object.defineProperty(window, "AudioWorkletNode", { value: undefined, configurable: true }));
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/basic.musicxml");
  await expect(page.locator('html[data-audio-output="script-processor"]')).toHaveCount(1, { timeout: 20_000 });
  await expect(status(page)).toHaveText("This song's sound cannot be followed now");
  await press(page, "Play for points");
  await expect(page.getByTestId("fretboard-viewer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Play for points" })).toBeDisabled();
});

test("turned off, it leaves no colours in the tab", async ({ page }) => {
  await openBass(page);
  await turnOn(page);
  await press(page, "Play");
  const judged = page.locator('[data-verdict="hit"]');
  await expect.poll(() => judged.count(), SOON).toBeGreaterThan(2);
  await press(page, "Pause");
  await expect(result(page)).toBeVisible();
  await expect.poll(() => judged.count()).toBeGreaterThan(2);
  await press(page, "Play for points");
  await expect(page.locator("[data-verdict]")).toHaveCount(0);
});

test("Play again wakes the sound after a call or a locked phone", async ({ page }) => {
  await openBass(page);
  await turnOn(page);
  await press(page, "Play");
  await expect.poll(() => points(page), SOON).toBeGreaterThan(0);
  await press(page, "Pause");
  await expect(result(page)).toBeVisible();
  // As Safari leaves it: "interrupted", not "suspended", until it is resumed.
  await page.evaluate(async () => {
    const contexts = (window as unknown as { __audioContexts: AudioContext[] }).__audioContexts;
    const context = contexts.filter(({ state, destination }) => state === "running" && !(destination instanceof AudioDestinationNode)).at(-1)!;
    await context.suspend();
    let interrupted = true;
    const resume = context.resume.bind(context);
    context.resume = () => {
      interrupted = false;
      return resume();
    };
    const read = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "state")!.get!;
    Object.defineProperty(context, "state", { get: () => (interrupted ? "interrupted" : read.call(context)) });
  });
  await press(page, "Play again");
  await expect.poll(() => timelineBeat(page), { timeout: 5_000 }).toBeGreaterThan(1);
  await expect.poll(() => points(page), SOON).toBeGreaterThan(0);
});

test("turned on while a take plays, it lets the take play on", async ({ page }) => {
  await openBass(page);
  await turnOn(page);
  await press(page, "Play for points");
  await press(page, "Record take");
  await expect.poll(() => timelineBeat(page), { timeout: 10_000 }).toBeGreaterThan(8);
  await press(page, "Stop recording");
  await expect(page.getByRole("button", { name: "Play take" })).toBeEnabled({ timeout: 5_000 });
  await press(page, "Play take");
  await expect(page.getByRole("button", { name: "Stop take" })).toBeVisible();
  await expect.poll(() => timelineBeat(page), { timeout: 10_000 }).toBeGreaterThan(1);
  await press(page, "Play for points");
  await expect(status(page)).toHaveText("Off while a take plays");
  const peak = await page.evaluate(async (useTake) => {
    const { takeOutputNode } = await import(/* @vite-ignore */ useTake);
    const node = takeOutputNode() as AudioNode;
    const analyser = new AnalyserNode(node.context, { fftSize: 2048 });
    node.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let loudest = 0;
    // Past the moment it was turned on.
    await new Promise((resolve) => setTimeout(resolve, 300));
    for (const start = performance.now(); performance.now() - start < 1_200; ) {
      await new Promise(requestAnimationFrame);
      analyser.getFloatTimeDomainData(samples);
      loudest = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), loudest);
    }
    return loudest;
  }, "/src/features/recording/useTake.ts");
  expect(peak).toBeGreaterThan(0.02);
  // The song stops with the take, and the mode is ready again.
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(status(page)).toHaveText("Press Play");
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
  // The lane stays, for the other mode; with neither, the neck is back.
  await expect(page.getByRole("region", { name: "Wait for me" })).toBeVisible();
  await press(page, "Wait for me");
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
