import { expect, test, type Locator, type Page } from "@playwright/test";
import { tapAudioOutput } from "./audioTap";
import { fakeCableInput } from "./fakeInput";

/**
 * The note check (4.9). The input is a cable from the speakers back to the input, measured
 * with "Measure with a cable": with the bass alone in the song, the input plays the bass part
 * exactly, a round trip late, as a player who plays it right. A longer cable than measured
 * plays it late; its envelope on a steady 300 Hz tone, every note at the wrong pitch.
 */

function press(button: Locator) {
  return button.press("Enter");
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.addInitScript(fakeCableInput);
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await press(page.getByRole("button", { name: "Solo Bass" }));
  await press(page.getByRole("button", { name: /^Bass, bass/ }));
});

async function startCheck(page: Page) {
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  await press(panel.getByRole("button", { name: "Measure with a cable" }));
  await expect(panel.getByText(/Measured round trip \d+ ms/)).toBeVisible({ timeout: 5_000 });
  const check = panel.getByRole("region", { name: "Note check" });
  await press(check.getByRole("button", { name: "Check my playing" }));
  await expect(check.getByRole("status")).toHaveText(/Listening/);
  return check;
}

/** Plays the first measures and returns the verdicts the tab shows. */
async function playAndRead(page: Page, seconds = 6) {
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.waitForTimeout(seconds * 1000);
  await press(page.getByRole("button", { name: "Pause", exact: true }));
  await page.waitForTimeout(500);
  const kinds = await page.getByTestId("tab-viewer").locator("[data-verdict]").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-verdict")!),
  );
  const count = (kind: string) => kinds.filter((candidate) => candidate === kind).length;
  return { total: kinds.length, hit: count("hit"), early: count("early"), late: count("late"), wrong: count("wrong"), missed: count("missed") };
}

test("the part played right is green, note for note and in time", async ({ page }) => {
  const check = await startCheck(page);
  const verdicts = await playAndRead(page);
  // About 12 bass notes in six seconds at 116 BPM.
  expect(verdicts.total).toBeGreaterThanOrEqual(9);
  expect(verdicts.hit).toBe(verdicts.total);
  await expect(check.getByRole("status")).toHaveText(new RegExp(`Pass 1: ${verdicts.total} of ${verdicts.total} in time`));
  // Measure 1's first note is on the beat the song starts at.
  await expect(check.getByRole("list", { name: "Measures of the pass" }).getByText("1: 4/4")).toBeVisible();
  const hits = page.getByTestId("tab-viewer").locator('[data-verdict="hit"]');
  await expect(hits.first()).toHaveClass(/bg-emerald-700/);
  // Placed to within a few ms: the round trip taken off, on the run's frame clock.
  const offsets = await hits.evaluateAll((nodes) =>
    nodes.map((node) => Number(/In time \(([+-]?\d+) ms\)/.exec(node.getAttribute("title") ?? "")?.[1] ?? NaN)),
  );
  expect(offsets.every((offset) => Math.abs(offset) <= 10)).toBe(true);
});

test("played late, the notes are red and late", async ({ page }) => {
  await startCheck(page);
  // 120 ms more than the measured round trip: past the 50 ms tolerance.
  await page.evaluate(() => (window as unknown as { __cable: { setDelay(seconds: number): void } }).__cable.setDelay(0.145));
  const verdicts = await playAndRead(page);
  expect(verdicts.total).toBeGreaterThanOrEqual(9);
  expect(verdicts.late).toBeGreaterThanOrEqual(verdicts.total - 1);
  const late = page.getByTestId("tab-viewer").locator('[data-verdict="late"]').first();
  await expect(late).toHaveClass(/bg-rose-600/);
  await expect(late).toHaveAttribute("title", /Late \(\+1[0-4]\d ms\)/);
});

test("with the drop pedal on, the notes are checked as they sound, not as they are fretted", async ({ page }) => {
  await startCheck(page);
  const drop = page.getByRole("group", { name: "Drop", exact: true });
  await press(drop.getByRole("button", { name: "Drop on" }));
  await expect(drop.getByRole("status")).toHaveText(/^2 semitones down/);
  // The right strings and frets, sounding a tone lower than the part.
  const verdicts = await playAndRead(page);
  expect(verdicts.total).toBeGreaterThanOrEqual(9);
  expect(verdicts.hit).toBe(0);
  expect(verdicts.wrong).toBeGreaterThanOrEqual(verdicts.total - 1);
});

test("played at the wrong pitch, the notes are red and wrong", async ({ page }) => {
  await startCheck(page);
  await page.evaluate(() => (window as unknown as { __cable: { wrongNote(hz: number): void } }).__cable.wrongNote(300));
  const verdicts = await playAndRead(page);
  expect(verdicts.total).toBeGreaterThanOrEqual(9);
  expect(verdicts.hit).toBe(0);
  expect(verdicts.wrong).toBeGreaterThanOrEqual(verdicts.total - 1);
  const wrong = page.getByTestId("tab-viewer").locator('[data-verdict="wrong"]').first();
  await expect(wrong).toHaveClass(/bg-rose-600/);
  await expect(wrong).toHaveAttribute("title", /Wrong note: D4/);
});

test("a track of chords only says so, and offers the tracks that can be checked", async ({ page }) => {
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(page.getByRole("button", { name: /^Rhythm Guitar, guitar/ }));
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  const check = panel.getByRole("region", { name: "Note check" });
  await expect(check).toContainText("Only single notes are checked, not chords, and Rhythm Guitar has none.");
  await expect(check.getByRole("button", { name: "Check my playing" })).toHaveCount(0);
  await expect(check.getByRole("group", { name: "Tracks with single notes" }).getByRole("button")).toHaveText(["Lead Guitar", "Bass"]);

  await press(check.getByRole("button", { name: "Bass" }));
  await expect(page.getByTestId("tab-viewer").getByRole("heading", { name: "Bass" })).toBeVisible();
  await expect(check.getByRole("status")).toHaveText(/^Checks the \d+ single notes of Bass as you play along\.$/);

  // Turned on, it stays on while a track without such notes is looked at.
  await press(check.getByRole("button", { name: "Check my playing" }));
  await press(page.getByRole("button", { name: /^Rhythm Guitar, guitar/ }));
  await expect(check).toContainText("Rhythm Guitar has none");
  await press(check.getByRole("button", { name: "Bass" }));
  await expect(check.getByRole("button", { name: "Check my playing" })).toHaveAttribute("aria-pressed", "true");
});
