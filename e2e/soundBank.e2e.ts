import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { tapAudioOutput } from "./audioTap";

/**
 * The high-quality bank (1.3). It is not in the repository, so most tests answer its request
 * with the small one; the last ones use the real bank and are skipped where it is not
 * installed (`npm run sounds:get`).
 */

const BANK = "**/soundbanks/MuseScore_General.sf3";
const REAL_BANK = "/soundbanks/MuseScore_General.sf3";
const SMALL_BANK = "public/alphatab/sonivox.sf3";

/** Node's Buffer: the project has no Node types. */
const nodeBuffer = (globalThis as unknown as { Buffer: { from(text: string): never } }).Buffer;

const press = (button: Locator) => button.press("Enter");
const quality = (page: Page, name: "Standard" | "High") =>
  page.getByRole("group", { name: "Sound quality" }).getByRole("button", { name, exact: true });
const inUse = (page: Page, bank: "standard" | "high") => page.locator(`html[data-audio-backend="soundfont"][data-sound-bank="${bank}"]`);

async function open(page: Page) {
  await page.goto("/");
  await expect(inUse(page, "standard")).toHaveCount(1, { timeout: 20_000 });
}

/** The mean and the greatest peak of what the speakers get over the given time. */
async function listen(page: Page, ms: number) {
  await page.evaluate(() => {
    (window as unknown as { __envelope: unknown[] }).__envelope.length = 0;
  });
  await page.waitForTimeout(ms);
  return page.evaluate(() => {
    const peaks = (window as unknown as { __envelope: Array<{ peak: number }> }).__envelope.map((entry) => entry.peak);
    return { mean: Math.sqrt(peaks.reduce((sum, peak) => sum + peak * peak, 0) / Math.max(1, peaks.length)), max: Math.max(0, ...peaks) };
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
});

test("high quality is fetched once, swapped in while the song plays, and kept for the next visit", async ({ page, browserName }) => {
  let requests = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(BANK, async (route) => {
    requests += 1;
    await held;
    await route.fulfill({ path: SMALL_BANK, contentType: "application/octet-stream" });
  });
  await open(page);
  expect(requests).toBe(0);
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await press(quality(page, "High"));
  await expect(page.getByRole("status", { name: "Sound bank" })).toHaveText(/Loading high-quality sounds/);
  // The standard bank plays meanwhile.
  expect((await listen(page, 1_000)).max).toBeGreaterThan(0.05);
  const contexts = await page.evaluate(() => (window as unknown as { __audioContexts: unknown[] }).__audioContexts.length);

  release();
  await expect(inUse(page, "high")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByRole("status", { name: "Sound bank" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expect((await listen(page, 1_500)).max).toBeGreaterThan(0.05);
  // The same audio context: a connected guitar stays connected.
  expect(await page.evaluate(() => (window as unknown as { __audioContexts: unknown[] }).__audioContexts.length)).toBe(contexts);

  await page.reload();
  await expect(quality(page, "High")).toHaveAttribute("aria-pressed", "true");
  await expect(inUse(page, "high")).toHaveCount(1, { timeout: 20_000 });
  // Playwright's WebKit profile, kept in memory, loses the cache on a reload; Safari's does not.
  if (browserName === "chromium") {
    expect(requests).toBe(1);
  }

  await press(quality(page, "Standard"));
  await expect(inUse(page, "standard")).toHaveCount(1);
});

test("without the bank the standard sounds play on, and High tries again", async ({ page }) => {
  let installed = false;
  await page.route(BANK, (route) =>
    installed ? route.fulfill({ path: SMALL_BANK, contentType: "application/octet-stream" }) : route.fulfill({ status: 404 }),
  );
  await open(page);
  await press(quality(page, "High"));
  await expect(page.getByRole("status", { name: "Sound bank" })).toHaveText(/not installed: run npm run sounds:get/);
  await expect(inUse(page, "standard")).toHaveCount(1);
  installed = true;
  await press(quality(page, "High"));
  await expect(inUse(page, "high")).toHaveCount(1, { timeout: 20_000 });
});

async function skipWithoutRealBank(request: APIRequestContext) {
  const { "content-length": length, "content-type": type } = (await request.head(REAL_BANK)).headers();
  test.skip(!length || Boolean(type?.startsWith("text/html")), "The bank is not installed (npm run sounds:get)");
}

/** Plays from the start and returns the level heard. */
async function playedLevel(page: Page, ms: number) {
  await press(page.locator('button[data-measure="1"]').first());
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await page.waitForTimeout(400);
  const { mean } = await listen(page, ms);
  await press(page.getByRole("button", { name: "Pause", exact: true }));
  return mean;
}

test("the real bank loads quickly and keeps the demo's balance", async ({ page, request }) => {
  await skipWithoutRealBank(request);
  await open(page);
  await page.getByRole("slider", { name: "Room" }).fill("0");
  const measure = async () => {
    const levels: Record<string, number> = {};
    for (const name of ["Rhythm Guitar", "Lead Guitar", "Bass", "Drums"]) {
      const solo = page.getByRole("button", { name: `Solo ${name}` });
      await press(solo);
      // Two measures at 116 BPM.
      levels[name] = await playedLevel(page, 3_700);
      await press(solo);
    }
    return levels;
  };
  const standard = await measure();
  const pressedAt = Date.now();
  await press(quality(page, "High"));
  // Seconds, not the half a minute it takes when React's profiler gets hold of the bytes.
  await expect(inUse(page, "high")).toHaveCount(1, { timeout: 10_000 });
  const swapMs = Date.now() - pressedAt;
  const high = await measure();
  const differences = Object.entries(standard).map(([name, level]) => [name, Number((20 * Math.log10(high[name] / level)).toFixed(1))] as const);
  test.info().annotations.push({ type: "bank", description: `${swapMs} ms, ${JSON.stringify(differences)}` });
  for (const [name, difference] of differences) {
    expect(Math.abs(difference), `${name}: ${difference} dB`).toBeLessThan(7);
  }
});

test("the real bank's piano, recorded in stereo, sounds", async ({ page, request }) => {
  await skipWithoutRealBank(request);
  await open(page);
  const note = (step: string) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>`;
  const measures = [1, 2].map((number) =>
    `<measure number="${number}">${number === 1 ? "<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>" : ""}${["C", "E", "G", "E"].map(note).join("")}</measure>`);
  await page.locator('input[type="file"]').setInputFiles({
    name: "piano.musicxml",
    mimeType: "application/xml",
    buffer: nodeBuffer.from(
      `<?xml version="1.0"?><score-partwise version="3.1"><work><work-title>Piano Check</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name><score-instrument id="I1"><instrument-name>Piano</instrument-name></score-instrument><midi-instrument id="I1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument></score-part></part-list><part id="P1">${measures.join("")}</part></score-partwise>`,
    ),
  });
  await expect(page.getByRole("heading", { name: "Piano Check" })).toBeVisible();
  await expect(inUse(page, "standard")).toHaveCount(1, { timeout: 20_000 });
  await press(quality(page, "High"));
  await expect(inUse(page, "high")).toHaveCount(1, { timeout: 10_000 });
  expect(await playedLevel(page, 2_000)).toBeGreaterThan(0.02);
});
