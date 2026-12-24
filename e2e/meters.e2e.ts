import { expect, test, type Locator, type Page } from "@playwright/test";
import { outputPeak, tapAudioOutput } from "./audioTap";
import { openScore } from "./helpers";

/** The mixer's level meters (2.8): each shows its own track as it is heard. Checked on the demo. */

const FLOOR_DB = -60;

function press(button: Locator) {
  return button.press("Enter");
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole("slider", { name: "Room" }).fill("0");
});

function meter(page: Page, track: string) {
  return page.getByRole("meter", { name: `${track} level` });
}

async function playFromStart(page: Page) {
  await press(page.getByRole("button", { name: "Stop", exact: true }));
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await expect.poll(() => page.evaluate(outputPeak), { timeout: 20_000 }).toBeGreaterThan(0.01);
}

/** The highest each meter shows, and the highest peak at the speakers (in dB), over some time. */
async function highest(page: Page, durationMs = 2_000) {
  return page.evaluate(async (duration) => {
    const read = (window as unknown as { __outputPeak: () => number }).__outputPeak;
    const levels: Record<string, number> = {};
    let peak = 0;
    const end = performance.now() + duration;
    while (performance.now() < end) {
      document.querySelectorAll('[aria-label="Tracks"] [role="meter"]').forEach((element) => {
        const name = element.getAttribute("aria-label")!.replace(/ level$/, "");
        levels[name] = Math.max(levels[name] ?? -Infinity, Number(element.getAttribute("aria-valuenow")));
      });
      peak = Math.max(peak, read());
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return { levels, speakersDb: 20 * Math.log10(peak) };
  }, durationMs);
}

test("the meters follow the tracks that are heard and are empty when the song stops", async ({ page }) => {
  const meters = page.getByRole("meter");
  await expect(meters).toHaveCount(4);
  await playFromStart(page);
  const playing = await highest(page);
  for (const [track, level] of Object.entries(playing.levels)) {
    expect(level, track).toBeGreaterThan(-45);
    expect(level, track).toBeLessThan(0);
  }

  await press(page.getByRole("button", { name: "Pause", exact: true }));
  for (const name of Object.keys(playing.levels)) {
    await expect(meter(page, name)).toHaveAttribute("aria-valuenow", String(FLOOR_DB));
  }
  expect(Object.values((await highest(page, 500)).levels)).toEqual([FLOOR_DB, FLOOR_DB, FLOOR_DB, FLOOR_DB]);
});

test("a muted track's meter is empty, and so are all but the soloed one's", async ({ page }) => {
  await playFromStart(page);
  await press(page.getByRole("button", { name: "Mute Bass" }));
  await expect(meter(page, "Bass")).toHaveAttribute("aria-valuenow", String(FLOOR_DB), { timeout: 5_000 });
  const muted = await highest(page);
  expect(muted.levels.Bass).toBe(FLOOR_DB);
  expect(muted.levels["Rhythm Guitar"]).toBeGreaterThan(-45);
  await press(page.getByRole("button", { name: "Mute Bass" }));
  await expect.poll(async () => (await highest(page, 300)).levels.Bass, { timeout: 5_000 }).toBeGreaterThan(-45);

  await press(page.getByRole("button", { name: "Solo Rhythm Guitar" }));
  await expect(meter(page, "Drums")).toHaveAttribute("aria-valuenow", String(FLOOR_DB), { timeout: 5_000 });
  await expect(meter(page, "Bass")).toHaveAttribute("aria-valuenow", String(FLOOR_DB), { timeout: 5_000 });
  const soloed = await highest(page);
  expect(soloed.levels["Rhythm Guitar"]).toBeGreaterThan(-45);
  expect(soloed.levels["Lead Guitar"]).toBe(FLOOR_DB);
  expect(soloed.levels.Drums).toBe(FLOOR_DB);
  // The one track heard is as loud on its meter as at the speakers.
  expect(Math.abs(soloed.levels["Rhythm Guitar"] - soloed.speakersDb)).toBeLessThan(6);
});

test("the meter of a track with effects shows its sound after them", async ({ page }) => {
  await playFromStart(page);
  const dry = (await highest(page)).levels["Rhythm Guitar"];
  const fx = page.getByRole("button", { name: "Effects on Rhythm Guitar" });
  await press(fx);
  await expect(fx).toHaveAttribute("aria-pressed", "true");
  const board = page.getByRole("group", { name: "Rhythm Guitar effects" });
  await press(board.getByRole("list", { name: "Effect chain" }).getByRole("button", { name: "Drive", exact: true }));
  await board.getByRole("slider", { name: "Drive level" }).fill("6");
  await page.waitForTimeout(1_500);
  await playFromStart(page);
  expect((await highest(page)).levels["Rhythm Guitar"]).toBeGreaterThan(dry + 3);

  await press(page.getByRole("button", { name: "Mute Rhythm Guitar" }));
  await expect(meter(page, "Rhythm Guitar")).toHaveAttribute("aria-valuenow", String(FLOOR_DB), { timeout: 8_000 });
  await press(page.getByRole("button", { name: "Pause", exact: true }));
});

test("two drum tracks have mute, solo, volume and effects of their own", async ({ page }) => {
  await openScore(page, "gp/drums.gp", "Drum Check");
  // The song is 16 s long: a loop keeps it going.
  await press(page.getByRole("button", { name: "Loop measure 1" }));
  await playFromStart(page);
  const both = await highest(page);
  expect(both.levels.Kit).toBeGreaterThan(-45);
  expect(both.levels.Cymbals).toBeGreaterThan(-45);

  await press(page.getByRole("button", { name: "Mute Kit" }));
  await expect(meter(page, "Kit")).toHaveAttribute("aria-valuenow", String(FLOOR_DB), { timeout: 5_000 });
  const muted = await highest(page);
  expect(muted.levels.Kit).toBe(FLOOR_DB);
  expect(Math.abs(muted.levels.Cymbals - both.levels.Cymbals)).toBeLessThan(3);
  await press(page.getByRole("button", { name: "Mute Kit" }));
  await expect.poll(async () => (await highest(page, 300)).levels.Kit, { timeout: 5_000 }).toBeGreaterThan(-45);

  await press(page.getByRole("button", { name: "Solo Cymbals" }));
  await expect(meter(page, "Guitar")).toHaveAttribute("aria-valuenow", String(FLOOR_DB), { timeout: 5_000 });
  const soloed = await highest(page);
  expect(soloed.levels.Kit).toBe(FLOOR_DB);
  expect(soloed.levels.Guitar).toBe(FLOOR_DB);
  // What is heard is the cymbals, as loud as their meter says.
  expect(Math.abs(soloed.levels.Cymbals - soloed.speakersDb)).toBeLessThan(6);
  await press(page.getByRole("button", { name: "Solo Cymbals" }));

  await page.getByRole("slider", { name: "Kit volume" }).fill("0");
  await expect(meter(page, "Kit")).toHaveAttribute("aria-valuenow", String(FLOOR_DB), { timeout: 5_000 });
  expect((await highest(page)).levels.Cymbals).toBeGreaterThan(-45);

  // Effects need a track on channels of its own: a second drum track had none.
  const fx = page.getByRole("button", { name: "Effects on Cymbals" });
  await press(fx);
  await expect(fx).toHaveAttribute("aria-pressed", "true");
  const board = page.getByRole("group", { name: "Cymbals effects" });
  const chain = board.getByRole("list", { name: "Effect chain" });
  await press(chain.getByRole("button", { name: "Drive on", exact: true }));
  await press(chain.getByRole("button", { name: "Drive", exact: true }));
  const level = board.getByRole("slider", { name: "Drive level" });
  await level.fill((await level.getAttribute("min"))!);
  await expect
    .poll(async () => (await highest(page, 600)).levels.Cymbals, { timeout: 10_000 })
    .toBeLessThan(both.levels.Cymbals - 6);
  await press(page.getByRole("button", { name: "Pause", exact: true }));
});
