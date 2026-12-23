import { expect, test, type Locator, type Page } from "@playwright/test";
import { tapAudioOutput } from "../audioTap";
import { fakeCableInput } from "../fakeInput";

/** The pictures in README.md. They show the built-in song, which is free of anyone's rights. */

const picture = (name: string) => `docs/images/${name}.png`;

const press = (button: Locator) => button.press("Enter");

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
}

/** Plays from a measure on, for as long as it takes to have something to show. */
async function playFrom(page: Page, measure: number, seconds: number) {
  await page.getByTestId("tab-viewer").locator(`[data-measure="${measure}"]`).click();
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(seconds * 1000);
}

test("the app while a song plays", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 850 });
  await openApp(page);
  await playFrom(page, 1, 5);
  await page.screenshot({ path: picture("player") });
});

test("the mixer with a track's effects", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 1000 });
  await openApp(page);
  await press(page.getByRole("button", { name: "Effects on Rhythm Guitar" }));
  await press(page.getByRole("button", { name: "Drive", exact: true }));
  await playFrom(page, 1, 5);
  await page.locator("aside").screenshot({ path: picture("mixer") });
});

test("the guitar plugged in, and its notes checked", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 850 });
  await page.addInitScript(tapAudioOutput);
  await page.addInitScript(fakeCableInput);
  await openApp(page);
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await press(page.getByRole("button", { name: "Solo Bass" }));
  await press(page.getByRole("button", { name: /^Bass, bass/ }));
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  await press(panel.getByRole("button", { name: "Measure with a cable" }));
  await expect(panel.getByText(/Measured round trip \d+ ms/)).toBeVisible({ timeout: 5_000 });
  await press(panel.getByRole("button", { name: "Check my playing" }));
  await playFrom(page, 1, 6);
  // The input is the song itself, a cable's delay late: a longer cable makes a player who drags.
  await page.evaluate(() => (window as unknown as { __cable: { setDelay(seconds: number): void } }).__cable.setDelay(0.145));
  await page.waitForTimeout(2_500);
  await press(page.getByRole("button", { name: "Pause", exact: true }));
  await expect(page.locator('[data-verdict="hit"]')).not.toHaveCount(0);
  await expect(page.locator('[data-verdict="late"]')).not.toHaveCount(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await panel.getByRole("region", { name: "Note check" }).evaluate((node) => {
    node.scrollIntoView({ block: "end" });
    node.closest("aside")!.scrollTop += 24;
  });
  await page.screenshot({ path: picture("note-check") });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });

  test("the phone", async ({ page }) => {
    await openApp(page);
    await playFrom(page, 1, 3);
    await page.screenshot({ path: picture("phone") });
  });
});
