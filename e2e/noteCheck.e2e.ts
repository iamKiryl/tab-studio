import { expect, test, type Locator, type Page } from "@playwright/test";
import { tapAudioOutput } from "./audioTap";
import { fakeCableInput } from "./fakeInput";
import { openScore, timelineBeat } from "./helpers";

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

// A Bluetooth speaker tells how late it sounds only once it does (3.6): here after the guitar was connected.
test("the part played right is in time on speakers whose latency becomes known late (4.21)", async ({ page }) => {
  await page.evaluate(() => {
    let playedAt = Infinity;
    document.querySelector('button[aria-label="Play"]')!.addEventListener("click", () => {
      playedAt = performance.now();
    });
    Object.defineProperty(AudioContext.prototype, "outputLatency", { get: () => (performance.now() - playedAt > 200 ? 0.25 : 0) });
  });
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  await press(panel.getByRole("button", { name: "Check my playing" }));
  await page.evaluate(() => (window as unknown as { __cable: { setDelay(seconds: number): void } }).__cable.setDelay(0.25));
  const verdicts = await playAndRead(page);
  expect(verdicts.total).toBeGreaterThanOrEqual(9);
  // The first note may be over before the latency is known.
  expect(verdicts.hit).toBeGreaterThanOrEqual(verdicts.total - 1);
});

const SOON = { timeout: 10_000, intervals: [50] };

test("a place moved to while the song plays is kept time from exactly", async ({ page }) => {
  await startCheck(page);
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await expect.poll(() => timelineBeat(page), { timeout: 10_000 }).toBeGreaterThan(1);
  for (const measure of [3, 2]) {
    await press(page.getByRole("button", { name: new RegExp(`^Fret .*, measure ${measure}, beat 1`) }).first());
    const from = (measure - 1) * 4;
    await expect.poll(() => timelineBeat(page), { ...SOON, message: "moved" }).toBeLessThan(from + 2);
    await expect.poll(() => timelineBeat(page), { ...SOON, message: "played" }).toBeGreaterThan(from + 4.5);
    // The output fades out what it held at the move: none of that is counted from the new place.
    const titles = await page
      .getByTestId("tab-viewer")
      .locator(`[data-verdict][aria-label*="measure ${measure},"]`)
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("title") ?? ""));
    const offsets = titles.map((title) => Number(/\(([+-]?\d+) ms\)/.exec(title)?.[1] ?? NaN));
    expect(offsets.length).toBeGreaterThan(2);
    expect(offsets.filter((offset) => !(Math.abs(offset) <= 10))).toEqual([]);
  }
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

test.describe("chords", () => {
  test.beforeEach(async ({ page }) => {
    await press(page.getByRole("button", { name: "Solo Bass" }));
    await press(page.getByRole("button", { name: "Solo Rhythm Guitar" }));
    await press(page.getByRole("button", { name: /^Rhythm Guitar, guitar/ }));
  });

  test("played right are green, every string of them", async ({ page }) => {
    const check = await startCheck(page);
    const verdicts = await playAndRead(page);
    // About 7 chords in six seconds, two strings or more each.
    expect(verdicts.total).toBeGreaterThanOrEqual(12);
    expect(verdicts.hit).toBe(verdicts.total);
    await expect(check.getByRole("status")).toHaveText(/Pass 1: (\d+) of \1 in time/);
  });

  test("another sound in their place is red", async ({ page }) => {
    await startCheck(page);
    await page.evaluate(() => (window as unknown as { __cable: { wrongNote(hz: number): void } }).__cable.wrongNote(300));
    const verdicts = await playAndRead(page);
    expect(verdicts.total).toBeGreaterThanOrEqual(12);
    expect(verdicts.hit).toBe(0);
    const wrong = page.getByTestId("tab-viewer").locator('[data-verdict="wrong"]').first();
    await expect(wrong).toHaveAttribute("title", /Another chord, or strings missing/);
  });
});

test.describe("a song with repeats", () => {
  /** The verdicts by fret: in these scores each measure is one fret, four times. */
  const verdictsByFret = (page: Page) =>
    page.getByTestId("tab-viewer").locator("[data-verdict]").evaluateAll((nodes) => {
      const byFret: Record<string, string> = {};
      nodes.forEach((node) => {
        const fret = node.textContent!.trim();
        byFret[fret] = `${byFret[fret] ?? ""} ${node.getAttribute("data-verdict")}`.trim();
      });
      return byFret;
    });
  const fourTimes = (kind: string) => Array(4).fill(kind).join(" ");

  test("played right is green to the end, endings and measures played again included", async ({ page }) => {
    await openScore(page, "repeats.musicxml", "Repeat Check");
    const check = await startCheck(page);
    await press(page.getByRole("button", { name: "Play", exact: true }));
    // 1 2 1 3 4 4 4 5: 16 seconds.
    await expect(check.getByRole("status")).toHaveText(/Pass 1: 20 of 20 in time/, { timeout: 25_000 });
    expect(await verdictsByFret(page)).toEqual(Object.fromEntries([0, 2, 3, 5, 7].map((fret) => [fret, fourTimes("hit")])));
  });

  test("a tempo that changes inside the repeat is kept up with", async ({ page }) => {
    await openScore(page, "repeat-tempo.musicxml", "Repeat Tempo Check");
    const check = await startCheck(page);
    await press(page.getByRole("button", { name: "Play", exact: true }));
    await expect(check.getByRole("status")).toHaveText(/Pass 1: 16 of 16 in time/, { timeout: 25_000 });
  });

  test("a measure played again shows how it went the last time", async ({ page }) => {
    await openScore(page, "repeats.musicxml", "Repeat Check");
    const check = await startCheck(page);
    const setDelay = (seconds: number) =>
      page.evaluate((delay) => (window as unknown as { __cable: { setDelay(seconds: number): void } }).__cable.setDelay(delay), seconds);
    // 120 ms late the first time, then in time.
    await setDelay(0.145);
    await press(page.getByRole("button", { name: "Play", exact: true }));
    await expect.poll(async () => (await verdictsByFret(page))["0"], { timeout: 10_000 }).toBe(fourTimes("late"));
    await setDelay(0.025);
    await expect.poll(async () => (await verdictsByFret(page))["0"], { timeout: 10_000 }).toBe(fourTimes("hit"));
    await expect(check.getByRole("list", { name: "Measures of the pass" }).getByText("1: 4/4")).toBeVisible();
  });

  test("the tempo trainer counts the notes a loop goes through, not those of an ending it leaves out", async ({ page }) => {
    await openScore(page, "repeats.musicxml", "Repeat Check");
    await startCheck(page);
    await press(page.getByRole("button", { name: "Practice", exact: true }));
    const practice = page.locator("#practice-panel");
    const timeline = page.getByRole("slider", { name: "Timeline" });
    // Measures 1 to 3: played as 1 3, eight notes of the twelve.
    await timeline.fill("0");
    await press(practice.getByRole("button", { name: /start \(A\)/ }));
    await timeline.fill("11.5");
    await press(practice.getByRole("button", { name: /end \(B\)/ }));
    await press(practice.getByRole("button", { name: "Trainer" }));
    await practice.getByRole("combobox", { name: "Trainer start speed" }).selectOption("0.9");
    await press(page.getByRole("button", { name: "Play", exact: true }));
    await expect(practice.getByRole("group", { name: "Tempo trainer" }).getByRole("status")).toHaveText(
      /^0.95x now\. 8 of 8 in time: clean$/,
      { timeout: 20_000 },
    );
  });
});

test("a track with nothing to pick says so, and offers the tracks that can be checked", async ({ page }) => {
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(page.getByRole("button", { name: /^Drums, drums/ }));
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  const check = panel.getByRole("region", { name: "Note check" });
  await expect(check).toContainText("Drums has none.");
  await expect(check.getByRole("button", { name: "Check my playing" })).toHaveCount(0);
  await expect(check.getByRole("group", { name: "Tracks that can be checked" }).getByRole("button")).toHaveText([
    "Rhythm Guitar",
    "Lead Guitar",
    "Bass",
  ]);

  await press(check.getByRole("button", { name: "Bass" }));
  await expect(page.getByTestId("tab-viewer").getByRole("heading", { name: "Bass" })).toBeVisible();
  await expect(check.getByRole("status")).toHaveText(/^Checks the \d+ notes and chords of Bass as you play along\.$/);

  // Turned on, it stays on while a track without such notes is looked at.
  await press(check.getByRole("button", { name: "Check my playing" }));
  await press(page.getByRole("button", { name: /^Drums, drums/ }));
  await expect(check).toContainText("Drums has none");
  await press(check.getByRole("button", { name: "Bass" }));
  await expect(check.getByRole("button", { name: "Check my playing" })).toHaveAttribute("aria-pressed", "true");
});
