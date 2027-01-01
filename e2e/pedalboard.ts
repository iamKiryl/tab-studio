import { expect, type Locator, type Page } from "@playwright/test";
import { outputSamples } from "./audioTap";

/** The guitar's pedalboard, for the tests that play through it. */

export function press(button: Locator) {
  return button.press("Enter");
}

/** Opens the app and connects the guitar (a fake one: see fakeInput.ts). */
export async function openBoard(page: Page, url = "/") {
  await page.goto(url);
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  const panel = page.getByRole("region", { name: "Guitar input" });
  const connect = panel.getByRole("button", { name: "Connect guitar" });
  await expect(connect).toBeEnabled();
  await press(connect);
  const board = panel.getByRole("group", { name: "Effects" });
  await expect(board).toBeVisible();
  return { panel, board };
}

/** Amplitude of one frequency (Goertzel). */
function amplitudeAt(samples: number[], frequency: number, rate: number) {
  const omega = (2 * Math.PI * frequency) / rate;
  let real = 0;
  let imaginary = 0;
  samples.forEach((sample, index) => {
    real += sample * Math.cos(omega * index);
    imaginary += sample * Math.sin(omega * index);
  });
  return (2 * Math.hypot(real, imaginary)) / samples.length;
}

/**
 * How much the sound reaching the speakers has gained above the fake string's own harmonics
 * (it has up to the 6th of 110 Hz): harmonics 8–14 against the fundamental, over several frames.
 */
export async function addedHarmonics(page: Page) {
  let ratio = 0;
  for (let frame = 0; frame < 6; frame += 1) {
    await page.waitForTimeout(120);
    const { samples, sampleRate } = await page.evaluate(outputSamples);
    const fundamental = amplitudeAt(samples, 110, sampleRate);
    const high = [8, 9, 10, 11, 12, 13, 14].reduce((sum, harmonic) => sum + amplitudeAt(samples, 110 * harmonic, sampleRate), 0);
    ratio += fundamental > 0 ? high / fundamental / 6 : 0;
  }
  return ratio;
}
