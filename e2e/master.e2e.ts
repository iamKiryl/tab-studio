import { expect, test, type Page } from "@playwright/test";
import { tapAudioOutput } from "./audioTap";

/**
 * The song's master bus: limiter and room run on test signals in an OfflineAudioContext; the
 * mixer's master volume and track pan are checked on the demo as it plays.
 */

const RATE = 48_000;

interface BusRender {
  /** "loud": a sine at 2.5× full scale with a spike; "quiet": a sine at 0.3; "impulse". */
  signal: "loud" | "quiet" | "impulse";
  room: number;
  seconds: number;
}

/** Renders the signal through the song bus; returns the left channel and the right one. */
async function renderBus(page: Page, request: BusRender) {
  return page.evaluate(
    async ({ request, rate }) => {
      const path = "/src/features/playback/songLevel.ts";
      const bus = await import(/* @vite-ignore */ path);
      bus.setMasterVolume(1);
      bus.setSongLevel(1);
      bus.setMasterRoom(request.room);
      const length = Math.round(request.seconds * rate);
      const context = new OfflineAudioContext(2, length, rate);
      const input = context.createBuffer(2, length, rate);
      for (let channel = 0; channel < 2; channel += 1) {
        const data = input.getChannelData(channel);
        if (request.signal === "impulse") {
          data[Math.round(0.05 * rate)] = 0.5;
          continue;
        }
        const amplitude = request.signal === "loud" ? 2.5 : 0.3;
        for (let index = 0; index < length; index += 1) {
          data[index] = amplitude * Math.sin((2 * Math.PI * 220 * index) / rate);
        }
        if (request.signal === "loud") {
          data[Math.round(0.2 * rate)] = 6;
        }
      }
      const source = new AudioBufferSourceNode(context, { buffer: input });
      source.connect(bus.songBusFor(context, context.destination));
      await bus.songMasterReady(context);
      source.start();
      const rendered = await context.startRendering();
      return {
        ceiling: bus.LIMITER_CEILING as number,
        left: Array.from(rendered.getChannelData(0)),
        right: Array.from(rendered.getChannelData(1)),
      };
    },
    { request, rate: RATE },
  );
}

const peak = (samples: number[]) => samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.goto("/");
  // The app sets the bus up when it mounts (the room is on by default); a render made before
  // that would get the room added halfway.
  await expect(page.getByRole("slider", { name: "Master volume" })).toBeVisible();
});

/** Starts playback with the play shortcut; a focused slider would take Space for itself. */
async function startPlaying(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator("body").press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
}

test("the limiter keeps a song that is far too loud under −1 dBFS", async ({ page }) => {
  const { ceiling, left, right } = await renderBus(page, { signal: "loud", room: 0, seconds: 0.5 });
  expect(peak(left)).toBeLessThanOrEqual(ceiling + 1e-4);
  expect(peak(right)).toBeLessThanOrEqual(ceiling + 1e-4);
  // Turned down, not silenced.
  expect(peak(left.slice(RATE * 0.3))).toBeGreaterThan(ceiling * 0.95);
});

test("a song under the ceiling comes through as it is", async ({ page }) => {
  const { left } = await renderBus(page, { signal: "quiet", room: 0, seconds: 0.5 });
  expect(peak(left.slice(RATE * 0.05))).toBeCloseTo(0.3, 2);
});

test("the room adds a tail after a hit, and none when it is off", async ({ page }) => {
  const tail = (samples: number[]) => Math.sqrt(samples.slice(RATE * 0.15, RATE * 0.6).reduce((sum, sample) => sum + sample * sample, 0));
  const dry = await renderBus(page, { signal: "impulse", room: 0, seconds: 1 });
  const room = await renderBus(page, { signal: "impulse", room: 0.2, seconds: 1 });
  expect(tail(dry.left)).toBeLessThan(1e-6);
  expect(tail(room.left)).toBeGreaterThan(0.01);
  // Light: the hit itself stays much louder than the room.
  expect(peak(room.left.slice(0, RATE * 0.06))).toBeGreaterThan(peak(room.left.slice(RATE * 0.1)) * 5);
});

async function loudestOver(page: Page, seconds: number) {
  let loudest = 0;
  for (let index = 0; index < seconds * 4; index += 1) {
    await page.waitForTimeout(250);
    loudest = Math.max(loudest, await page.evaluate(() => (window as unknown as { __outputPeak: () => number }).__outputPeak()));
  }
  return loudest;
}

test("the master volume turns the whole song down", async ({ page }) => {
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await startPlaying(page);
  const full = await loudestOver(page, 2);
  await page.getByRole("slider", { name: "Master volume" }).fill("-30");
  await page.waitForTimeout(300);
  const down = await loudestOver(page, 2);
  expect(full).toBeGreaterThan(0.05);
  // −30 dB is about 3 %; the room's tail and level changes in the song leave some slack.
  expect(down).toBeLessThan(full * 0.1);
});

test("panning every track left leaves the right side nearly silent, and playback goes on", async ({ page }) => {
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await startPlaying(page);
  await page.waitForTimeout(1_000);
  const channelRms = () => page.evaluate(() => (window as unknown as { __outputChannelRms: () => [number, number] }).__outputChannelRms());
  const [centreLeft, centreRight] = await channelRms();
  expect(centreRight).toBeGreaterThan(centreLeft * 0.3);

  const timeline = page.getByRole("slider", { name: "Timeline" });
  const pans = page.getByRole("slider", { name: / pan$/ });
  for (const pan of await pans.all()) {
    await pan.fill("-100");
  }
  const beatAfterPan = Number(await timeline.inputValue());
  await page.waitForTimeout(1_200);
  const levels: Array<[number, number]> = [];
  for (let index = 0; index < 6; index += 1) {
    await page.waitForTimeout(150);
    levels.push(await channelRms());
  }
  const left = levels.reduce((sum, [value]) => sum + value, 0);
  const right = levels.reduce((sum, [, value]) => sum + value, 0);
  expect(left).toBeGreaterThan(0.01);
  expect(right).toBeLessThan(left * 0.1);
  // The MIDI was loaded again at the same place: the song carried on, it did not start over.
  expect(Number(await timeline.inputValue())).toBeGreaterThan(beatAfterPan + 1);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("every track of a full band at +6 dB stays under −1 dBFS", async ({ page }) => {
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/gp/band.gp");
  await expect(page.getByRole("heading", { name: "Band Check" })).toBeVisible();
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole("slider", { name: "Master volume" }).fill("6");
  for (const volume of await page.locator('input[aria-label$=" volume"]:not([aria-label="Master volume"])').all()) {
    await volume.fill("6");
  }
  await startPlaying(page);
  await page.waitForTimeout(500);
  const loudest = await loudestOver(page, 3);
  // Loud, and held at the ceiling (−1 dBFS is 0.891) instead of clipping.
  expect(loudest).toBeGreaterThan(0.5);
  expect(loudest).toBeLessThanOrEqual(0.9);
});

test("master, room, track volume and pan are kept after a reload", async ({ page }) => {
  await page.getByRole("slider", { name: "Master volume" }).fill("-4.5");
  await page.getByRole("slider", { name: "Room" }).fill("35");
  const trackVolume = page.locator('input[aria-label$=" volume"]:not([aria-label="Master volume"])').first();
  await trackVolume.fill("-12");
  await expect(trackVolume).toHaveAttribute("aria-valuetext", "−12.0 dB");
  const trackPan = page.getByRole("slider", { name: / pan$/ }).first();
  await trackPan.fill("40");
  await expect(trackPan).toHaveAttribute("aria-valuetext", "R40");

  await page.reload();
  await expect(page.getByRole("slider", { name: "Master volume" })).toHaveValue("-4.5");
  await expect(page.getByRole("slider", { name: "Room" })).toHaveValue("35");
  await expect(page.locator('input[aria-label$=" volume"]:not([aria-label="Master volume"])').first()).toHaveValue("-12");
  await expect(page.getByRole("slider", { name: / pan$/ }).first()).toHaveValue("40");
});
