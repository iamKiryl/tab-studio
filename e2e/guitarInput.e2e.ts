import { expect, test, type Locator, type Page } from "@playwright/test";
import { openAudioContextOrigins, outputPeak, tapAudioOutput, unclosedAudioContexts } from "./audioTap";

// Runs in WebKit (see playwright.config.ts): its mock input device stands in for the guitar.
test.use({ permissions: ["microphone"] });

function recordInputRequests() {
  const requests: MediaStreamConstraints[] = [];
  (window as unknown as { __inputRequests: typeof requests }).__inputRequests = requests;
  const getUserMedia = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = function (this: MediaDevices, constraints?: MediaStreamConstraints) {
    requests.push(JSON.parse(JSON.stringify(constraints ?? {})));
    return getUserMedia.call(this, constraints);
  };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.addInitScript(recordInputRequests);
});

/** Loudest level on the input meters over `ms`, in dBFS. */
async function loudestMeter(page: Page, ms: number) {
  let loudest = -Infinity;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const levels = await page
      .getByRole("meter", { name: /^Input \d level$/ })
      .evaluateAll((meters) => meters.map((meter) => Number(meter.getAttribute("data-level"))));
    loudest = Math.max(loudest, ...levels);
    await page.waitForTimeout(100);
  }
  return loudest;
}

/** Loudest sample reaching the speakers over `ms`. */
async function loudestOutput(page: Page, ms: number) {
  let loudest = 0;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    loudest = Math.max(loudest, await page.evaluate(outputPeak));
    await page.waitForTimeout(50);
  }
  return loudest;
}

/**
 * Presses a button with Enter: Playwright's WebKit sometimes reports that <html> covers
 * buttons and never clicks them.
 */
function press(button: Locator) {
  return button.press("Enter");
}

async function connectGuitar(page: Page) {
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  await expect(panel.getByRole("combobox", { name: "Input device" })).toBeVisible();
  return panel;
}

test("the guitar input opens the raw signal, shows its level and plays it only when listening", async ({ page }) => {
  await page.goto("/");
  const panel = await connectGuitar(page);

  const requests = await page.evaluate(
    () => (window as unknown as { __inputRequests: MediaStreamConstraints[] }).__inputRequests,
  );
  expect(requests.length).toBeGreaterThan(0);
  for (const request of requests) {
    expect(request.audio).toMatchObject({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
  }

  expect(await loudestMeter(page, 2500)).toBeGreaterThan(-40);
  // Not listening yet, and the song is paused: nothing reaches the speakers.
  expect(await loudestOutput(page, 1500)).toBeLessThan(0.001);

  await press(panel.getByRole("button", { name: "Listen" }));
  expect(await loudestOutput(page, 2500)).toBeGreaterThan(0.01);
  await expect(panel.getByTestId("guitar-latency")).toContainText("Reported round trip");

  // The input joined the synthesizer's context instead of opening another.
  // The one a discarded session opened must have been closed.
  await expect.poll(() => page.evaluate(unclosedAudioContexts), { timeout: 3_000 }).toBe(1).catch(async (error) => {
    throw new Error(`${error.message}\n${await page.evaluate(openAudioContextOrigins)}`);
  });
});

test("the guitar input keeps playing after another score is opened", async ({ page }) => {
  await page.goto("/");
  const panel = await connectGuitar(page);
  await press(panel.getByRole("button", { name: "Listen" }));
  expect(await loudestOutput(page, 2500)).toBeGreaterThan(0.01);

  // A new score brings a new synthesizer and audio context; the input moves with it.
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/gp/band.gp");
  await expect(page.getByRole("heading", { name: "Band Check" })).toBeVisible();
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  expect(await loudestMeter(page, 2500)).toBeGreaterThan(-40);
  expect(await loudestOutput(page, 2500)).toBeGreaterThan(0.01);
  await expect(panel.getByRole("button", { name: "Listen" })).toHaveAttribute("aria-pressed", "true");
});

test("disconnecting the guitar stops the input", async ({ page }) => {
  await page.goto("/");
  const panel = await connectGuitar(page);
  await press(panel.getByRole("button", { name: "Listen" }));
  await press(panel.getByRole("button", { name: "Disconnect" }));
  await expect(panel.getByRole("button", { name: "Connect guitar" })).toBeVisible();
  // The last blocks of sound are still on their way out for some 30 ms; after them, silence.
  await expect.poll(() => page.evaluate(outputPeak), { timeout: 500, intervals: [20] }).toBeLessThan(0.001);
  expect(await loudestOutput(page, 2000)).toBeLessThan(0.001);
});
