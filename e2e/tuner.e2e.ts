import { expect, test, type Locator, type Page } from "@playwright/test";
import { fakeStringInput } from "./fakeInput";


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
  await expect(tuner).toHaveAttribute("data-tuner-direction", "in-tune");
  await expect(tuner).toContainText("String 5");
});

function setTone(page: Page, hz: number) {
  return page.evaluate((value) => (window as unknown as { __setTone: (hz: number) => void }).__setTone(value), hz);
}

test("tuning a low E string down to Drop C: the chosen string, how far, and which way", async ({ page }) => {
  await page.goto("/");
  await setTone(page, 82.407);
  const tuner = await openTuner(page);
  await tuner.getByRole("combobox", { name: "Tuning" }).selectOption({ label: "Drop C (C G C F A D)" });
  // Found automatically, an E2 is nearest to G2 of Drop C: the wrong string.
  await expect(tuner).toHaveAttribute("data-tuner-string", "G2");

  await press(tuner.getByRole("radio", { name: "String 6, C2" }));
  await expect(tuner).toHaveAttribute("data-tuner-string", "C2");
  await expect.poll(() => tunerCents(tuner)).toBeGreaterThan(398);
  expect(await tunerCents(tuner)).toBeLessThan(402);
  await expect(tuner).toContainText("Tune down · 4.0 semitones high");

  // Down to C2, a little flat, then in tune.
  await setTone(page, 65.406 * 2 ** (-8 / 1200));
  await expect(tuner).toHaveAttribute("data-tuner-direction", "up");
  await expect(tuner).toContainText("Tune up · 8 cents low");
  await setTone(page, 65.406);
  await expect(tuner).toHaveAttribute("data-tuner-direction", "in-tune");
  await expect(tuner).toContainText("String 6");
});

test("the tuner shows how flat or sharp a string is", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => (window as unknown as { __setTone: (hz: number) => void }).__setTone(110 * 2 ** (-20 / 1200)));
  const tuner = await openTuner(page);
  await expect(tuner).toHaveAttribute("data-tuner-string", "A2");
  await expect.poll(() => tunerCents(tuner)).toBeLessThan(-18);
  expect(await tunerCents(tuner)).toBeGreaterThan(-22);
  await expect(tuner).toHaveAttribute("data-tuner-direction", "up");
  await expect(tuner).toContainText("Tune up");

  await page.evaluate(() => (window as unknown as { __setTone: (hz: number) => void }).__setTone(329.628 * 2 ** (12 / 1200)));
  await expect(tuner).toHaveAttribute("data-tuner-string", "E4");
  await expect.poll(() => tunerCents(tuner)).toBeGreaterThan(10);
  expect(await tunerCents(tuner)).toBeLessThan(14);
  await expect(tuner).toHaveAttribute("data-tuner-direction", "down");
  await expect(tuner).toContainText("Tune down");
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
  // The very first reading may still have the silence before the tone in it.
  await expect.poll(async () => Math.abs(await tunerCents(tuner)), { timeout: 3_000 }).toBeLessThan(2);
  await expect(tuner).toContainText("String 4");
});
