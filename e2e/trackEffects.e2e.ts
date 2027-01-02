import { expect, test, type Locator, type Page } from "@playwright/test";
import { outputChannelRms, tapAudioOutput } from "./audioTap";
import { beatsPerSecond, openTitled, sampleTimeline, timelineBeat } from "./helpers";

/**
 * Effects on song tracks (4.7): a track with effects plays from a synthesizer of its own, in
 * step with the shared one. Checked on the demo, as it plays.
 */

const SYNCED_OUTPUT = "/src/features/playback/syncedOutput.ts";

function press(button: Locator) {
  return button.press("Enter");
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  // The room's tail would carry one measurement into the next.
  await page.getByRole("slider", { name: "Room" }).fill("0");
});

/** How many synthesizers play into the song's outputs: 1 plus one per track with effects. */
function outputCount(page: Page) {
  return page.evaluate(async (path) => {
    const module = await import(/* @vite-ignore */ path);
    return module.liveSyncedOutputs().length as number;
  }, SYNCED_OUTPUT);
}

function outputStats(page: Page) {
  return page.evaluate(async (path) => {
    const module = await import(/* @vite-ignore */ path);
    const outputs = module.liveSyncedOutputs() as Array<{ stats(): Promise<{ underrun: number; played: number; startFrame: number }> }>;
    return Promise.all(outputs.map((output) => output.stats()));
  }, SYNCED_OUTPUT);
}

/** Each start of the song's outputs: when, and how many synthesizers started together. */
function runs(page: Page) {
  return page.evaluate(async (path) => {
    const module = await import(/* @vite-ignore */ path);
    const { context } = module.liveSyncedOutputs()[0] as { context: AudioContext };
    const { starts } = module.outputGroupFor(context) as { starts: Array<{ frame: number; members: number }> };
    return starts.map(({ frame, members }) => ({ seconds: frame / context.sampleRate, members }));
  }, SYNCED_OUTPUT);
}

/** One measure of count-in at the demo's 116 BPM. */
const COUNT_IN_SECONDS = (4 * 60) / 116;

/** Plays the first two seconds from the start and returns the mean output level, left and right. */
async function channelsFromStart(page: Page) {
  await press(page.getByRole("button", { name: "Stop", exact: true }));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator("body").press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  const mean = [0, 0];
  for (let index = 0; index < 16; index += 1) {
    await page.waitForTimeout(100);
    (await page.evaluate(outputChannelRms)).forEach((level, side) => (mean[side] += level / 16));
  }
  await press(page.getByRole("button", { name: "Pause", exact: true }));
  return mean;
}

async function levelFromStart(page: Page) {
  const [left, right] = await channelsFromStart(page);
  return left + right;
}

async function turnEffectsOn(page: Page, track: string) {
  const fx = page.getByRole("button", { name: `Effects on ${track}` });
  await press(fx);
  await expect(fx).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => outputCount(page), { timeout: 10_000 }).toBe(2);
}

test("an effect on a track changes that track and no other", async ({ page }) => {
  // Only the lead guitar is heard; the rhythm guitar gets loud effects.
  await press(page.getByRole("button", { name: "Solo Lead Guitar" }));
  const leadBefore = await levelFromStart(page);
  await turnEffectsOn(page, "Rhythm Guitar");
  const board = page.getByRole("group", { name: "Rhythm Guitar effects" });
  await press(board.getByRole("list", { name: "Effect chain" }).getByRole("button", { name: "Drive", exact: true }));
  await board.getByRole("slider", { name: "Drive level" }).fill("6");
  const leadAfter = await levelFromStart(page);
  expect(leadBefore).toBeGreaterThan(0.005);
  // Same notes from the same start: the lead sounds as it did.
  expect(Math.abs(leadAfter / leadBefore - 1)).toBeLessThan(0.15);

  // Now only the rhythm guitar: its effects are heard, and switching them off brings it back.
  await press(page.getByRole("button", { name: "Solo Lead Guitar" }));
  await press(page.getByRole("button", { name: "Solo Rhythm Guitar" }));
  const rhythmWithEffects = await levelFromStart(page);
  await press(page.getByRole("button", { name: "Effects on Rhythm Guitar" }));
  await expect.poll(() => outputCount(page)).toBe(1);
  const rhythmDry = await levelFromStart(page);
  expect(rhythmDry).toBeGreaterThan(0.005);
  expect(rhythmWithEffects).toBeGreaterThan(rhythmDry * 2);
});

test("a pan set while a track is still getting its effects is heard", async ({ page }) => {
  // The sound bank takes its time to get into the track's own synthesizer, as on a slow phone.
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage as (...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const isBank = (args[0] as { cmd?: string } | null)?.cmd === "alphaSynth.loadSoundFontBytes";
      if (isBank) {
        window.setTimeout(() => post.apply(this, args), 1_000);
      } else {
        post.apply(this, args);
      }
    };
  });
  await press(page.getByRole("button", { name: "Solo Bass" }));
  await turnEffectsOn(page, "Bass");
  await page.getByRole("slider", { name: "Bass pan" }).fill("-60");
  await page.waitForTimeout(2_000);
  const [left, right] = await channelsFromStart(page);
  expect((await runs(page)).at(-1)!.members).toBe(2);
  // The synthesizer pans with square roots: 60 to the left is twice as much on the left.
  expect(left / right).toBeCloseTo(2, 1);
});

test("the drive leaves a panned track where it is", async ({ page }) => {
  await press(page.getByRole("button", { name: "Solo Bass" }));
  await turnEffectsOn(page, "Bass");
  await page.getByRole("slider", { name: "Bass pan" }).fill("-60");
  const board = page.getByRole("group", { name: "Bass effects" });
  await press(board.getByRole("list", { name: "Effect chain" }).getByRole("button", { name: "Drive", exact: true }));
  const on = board.getByRole("button", { name: "Drive on", exact: true });
  const ratioWith = async (drive: boolean) => {
    if ((await on.getAttribute("aria-pressed")) !== String(drive)) {
      await press(on);
    }
    await expect(on).toHaveAttribute("aria-pressed", String(drive));
    const [left, right] = await channelsFromStart(page);
    expect(right).toBeGreaterThan(0.002);
    return left / right;
  };
  const without = await ratioWith(false);
  await board.getByRole("slider", { name: "Drive drive" }).fill("40");
  const driven = await ratioWith(true);
  expect(without).toBeGreaterThan(1.8);
  expect(Math.abs(driven / without - 1)).toBeLessThan(0.1);
});

test("a track that the score moves to the other side is heard there through the drive", async ({ page }) => {
  // All the way on the left, and in the second measure all the way on the right.
  await openTitled(page, "Moving", (score) =>
    score
      .replace("</midi-program>", "</midi-program><pan>-90</pan>")
      .replace('<measure number="2">', '<measure number="2"><sound pan="90"/>'),
  );
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await turnEffectsOn(page, "Electric Guitar");
  const board = page.getByRole("group", { name: "Electric Guitar effects" });
  await press(board.getByRole("list", { name: "Effect chain" }).getByRole("button", { name: "Drive", exact: true }));
  await expect(board.getByRole("button", { name: "Drive on", exact: true })).toHaveAttribute("aria-pressed", "true");
  const playFromStart = async () => {
    await press(page.getByRole("button", { name: "Stop", exact: true }));
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.locator("body").press("Space");
  };
  // Its own synthesizer joins in on the way, and a note held then is not struck again.
  await playFromStart();
  await expect.poll(async () => (await runs(page)).at(-1)?.members, { timeout: 10_000 }).toBe(2);
  /** The level in each measure, left and right, at its loudest. */
  const measures = async () => {
    await playFromStart();
    const levels: number[][] = [];
    for (const [from, to] of [[0.5, 3.5], [4.5, 6.5]]) {
      await expect.poll(() => timelineBeat(page), { timeout: 10_000, intervals: [50] }).toBeGreaterThan(from);
      const loudest = [0, 0];
      while ((await timelineBeat(page)) < to) {
        (await page.evaluate(outputChannelRms)).forEach((level, side) => (loudest[side] = Math.max(loudest[side], level)));
      }
      levels.push(loudest);
    }
    await press(page.getByRole("button", { name: "Pause", exact: true }));
    return levels;
  };
  const [first, second] = await measures();
  expect(first[0]).toBeGreaterThan(0.01);
  expect(first[1]).toBeLessThan(0.001);
  expect(second[1]).toBeGreaterThan(0.01);
  expect(second[1]).toBeGreaterThan(second[0] * 2);

  // The mixer's pan holds all through: the drive leaves it in its place, as any other.
  await page.getByRole("slider", { name: "Electric Guitar pan" }).fill("-60");
  await page.waitForTimeout(1_000);
  for (const [left, right] of await measures()) {
    expect(Math.abs(left / right / 2 - 1)).toBeLessThan(0.1);
  }
});

test("a track with effects plays in step with the rest, and the cursor follows", async ({ page }) => {
  await turnEffectsOn(page, "Bass");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator("body").press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  const samples = await sampleTimeline(page, 4_000, 100);
  // The demo is at 116 BPM.
  expect(beatsPerSecond(samples)).toBeCloseTo(116 / 60, 1);
  const stats = await outputStats(page);
  expect(stats).toHaveLength(2);
  // Started on one frame, nothing missing since: the two synthesizers are sample for sample in step.
  expect(stats[0].startFrame).toBe(stats[1].startFrame);
  expect(stats.map((item) => item.underrun)).toEqual([0, 0]);
  expect(Math.abs(stats[0].played - stats[1].played)).toBeLessThanOrEqual(128);

  // A seek and a speed change restart both together.
  await page.getByRole("slider", { name: "Timeline" }).fill("20");
  await page.waitForTimeout(800);
  await page.getByRole("combobox", { name: "Playback speed" }).selectOption("0.75");
  await page.waitForTimeout(1_500);
  const after = await outputStats(page);
  expect(after[0].startFrame).toBe(after[1].startFrame);
  expect(after.map((item) => item.underrun)).toEqual([0, 0]);
  expect(Math.abs(after[0].played - after[1].played)).toBeLessThanOrEqual(128);
  const slower = await sampleTimeline(page, 3_000, 100);
  expect(beatsPerSecond(slower)).toBeCloseTo((116 / 60) * 0.75, 1);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("a loop with a track with effects stays in step on every pass", async ({ page }) => {
  await turnEffectsOn(page, "Drums");
  await press(page.getByRole("button", { name: "Loop measure 1" }));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator("body").press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  // One measure at 116 BPM is about 2.1 s: four passes.
  await page.waitForTimeout(8_500);
  const stats = await outputStats(page);
  expect(stats[0].startFrame).toBe(stats[1].startFrame);
  expect(Math.abs(stats[0].played - stats[1].played)).toBeLessThanOrEqual(128);
  const beat = Number(await page.getByRole("slider", { name: "Timeline" }).inputValue());
  expect(beat).toBeLessThan(4);
});

test("after a count-in, a track with effects starts its music on the beat with the rest", async ({ page }) => {
  await turnEffectsOn(page, "Drums");
  // Played once without the count-in: then the track's synthesizer has loaded its bank.
  await levelFromStart(page);
  await press(page.getByRole("button", { name: "Stop", exact: true }));
  const before = (await runs(page)).length;
  expect(before).toBeGreaterThan(0);
  await press(page.getByRole("button", { name: "Count-in" }));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator("body").press("Space");
  await expect.poll(async () => (await runs(page)).length, { timeout: 8_000 }).toBe(before + 2);
  const [countIn, music] = (await runs(page)).slice(before);
  expect([countIn.members, music.members]).toEqual([2, 2]);
  expect(Math.abs(music.seconds - countIn.seconds - COUNT_IN_SECONDS)).toBeLessThan(0.005);
});

test("Play with a count-in does not wait for an effect just turned on", async ({ page }) => {
  await press(page.getByRole("button", { name: "Count-in" }));
  await turnEffectsOn(page, "Drums");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator("body").press("Space");
  // The track's synthesizer is still loading: the shared one counts in and starts the music on
  // the beat, and the track moves to its own once the music plays.
  await expect.poll(async () => (await runs(page)).slice(1).at(-1)?.members, { timeout: 8_000 }).toBe(2);
  const [countIn, music] = await runs(page);
  expect(Math.abs(music.seconds - countIn.seconds - COUNT_IN_SECONDS)).toBeLessThan(0.005);
  await page.waitForTimeout(500);
  const stats = await outputStats(page);
  expect(stats[0].startFrame).toBe(stats[1].startFrame);
  expect(stats.map((item) => item.underrun)).toEqual([0, 0]);
});

test("track effects are kept after a reload", async ({ page }) => {
  await turnEffectsOn(page, "Bass");
  await page.getByRole("group", { name: "Bass effects" }).getByRole("combobox", { name: "Bass effects preset" }).selectOption({
    label: "Keys: chorus + reverb",
  });
  await page.reload();
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Effects on Bass" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Edit effects of Bass" })).toContainText("Keys: chorus + reverb");
  await expect.poll(() => outputCount(page), { timeout: 10_000 }).toBe(2);
});
