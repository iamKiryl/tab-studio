import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Replaces the input device with a string-like tone made in the page (fundamental plus
 * harmonics, the second louder), at the frequency the test sets in `__toneHz`. No microphone is
 * involved, so this runs in Chrome too.
 */
function fakeStringInput() {
  const page = window as unknown as { __toneHz: number; __setTone: (hz: number) => void };
  page.__toneHz = 110;
  let oscillator: OscillatorNode | null = null;
  page.__setTone = (hz) => {
    page.__toneHz = hz;
    oscillator?.frequency.setValueAtTime(hz, oscillator.context.currentTime);
  };
  MediaDevices.prototype.getUserMedia = async function () {
    const context = new AudioContext();
    await context.resume();
    oscillator = context.createOscillator();
    oscillator.setPeriodicWave(
      context.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0, 0]), new Float32Array([0, 0.5, 1, 0.6, 0.4, 0.25])),
    );
    oscillator.frequency.value = page.__toneHz;
    const level = new GainNode(context, { gain: 0.25 });
    const output = context.createMediaStreamDestination();
    oscillator.connect(level).connect(output);
    oscillator.start();
    return output.stream;
  };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(fakeStringInput);
});

function press(button: Locator) {
  return button.press("Enter");
}

async function openTuner(page: Page) {
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  await press(panel.getByRole("button", { name: "Tuner" }));
  return panel.getByRole("group", { name: "Tuner" });
}

function tunerCents(tuner: Locator) {
  return tuner.getAttribute("data-tuner-cents").then(Number);
}

test("the tuner shows an in-tune A string", async ({ page }) => {
  await page.goto("/");
  const tuner = await openTuner(page);
  await expect(tuner).toHaveAttribute("data-tuner-string", "A2");
  expect(Math.abs(await tunerCents(tuner))).toBeLessThan(2);
  await expect(tuner).toContainText("In tune");
  await expect(tuner).toContainText("String 5");
});

test("the tuner shows how flat or sharp a string is", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => (window as unknown as { __setTone: (hz: number) => void }).__setTone(110 * 2 ** (-20 / 1200)));
  const tuner = await openTuner(page);
  await expect(tuner).toHaveAttribute("data-tuner-string", "A2");
  await expect.poll(() => tunerCents(tuner)).toBeLessThan(-18);
  expect(await tunerCents(tuner)).toBeGreaterThan(-22);
  await expect(tuner).toContainText("flat");

  await page.evaluate(() => (window as unknown as { __setTone: (hz: number) => void }).__setTone(329.628 * 2 ** (12 / 1200)));
  await expect(tuner).toHaveAttribute("data-tuner-string", "E4");
  await expect.poll(() => tunerCents(tuner)).toBeGreaterThan(10);
  expect(await tunerCents(tuner)).toBeLessThan(14);
  await expect(tuner).toContainText("sharp");
  await expect(tuner).toContainText("String 1");
});

test("the tuner follows the selected bass track's tuning down to a low E", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/gp/band.gp");
  await expect(page.getByRole("heading", { name: "Band Check" })).toBeVisible();
  await page.getByRole("button", { name: /^Bass, bass/ }).press("Enter");
  await page.evaluate(() => (window as unknown as { __setTone: (hz: number) => void }).__setTone(41.203));
  const tuner = await openTuner(page);
  await expect(tuner).toHaveAttribute("data-tuner-string", "E1");
  expect(Math.abs(await tunerCents(tuner))).toBeLessThan(2);
  await expect(tuner).toContainText("String 4");
});
