import { expect, test, type Locator, type Page } from "@playwright/test";
import { tapAudioOutput, unclosedAudioContexts } from "./audioTap";
import { openScore, timelineBeat } from "./helpers";

/** Peak output level every 250 ms over three seconds of playback. */
async function playAndListen(page: Page) {
  // Space is the app's play shortcut and, like a click, a user gesture that may start audio.
  // (Playwright's WebKit sometimes refuses to click the header button, reporting it covered.)
  await page.locator("body").press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  const peaks: number[] = [];
  for (let index = 0; index < 12; index += 1) {
    await page.waitForTimeout(250);
    peaks.push(await page.evaluate(() => (window as unknown as { __outputPeak: () => number }).__outputPeak()));
  }
  return peaks;
}

// Real browsers need a click to start audio; no autoplay flag here, the click is the gesture.
test.use({ launchOptions: { args: [] } });

function describeAudio(page: Page) {
  return page.evaluate(() => ({
    backend: document.documentElement.dataset.audioBackend,
    output: document.documentElement.dataset.audioOutput,
    beat: document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]')?.value,
  }));
}

/** Audio times at which a sound starts: the level jumps up after a quiet moment. */
async function soundOnsets(page: Page) {
  const envelope = await page.evaluate(
    () => (window as unknown as { __envelope: Array<{ t: number; peak: number }> }).__envelope,
  );
  const onsets: number[] = [];
  let quiet = true;
  for (const { t, peak } of [...envelope].sort((left, right) => left.t - right.t)) {
    if (quiet && peak > 0.05 && (onsets.length === 0 || t - onsets.at(-1)! > 0.15)) {
      onsets.push(t);
      quiet = false;
    } else if (peak < 0.02) {
      quiet = true;
    }
  }
  return onsets;
}

function intervals(times: number[]) {
  return times.slice(1).map((time, index) => Number((time - times[index]).toFixed(3)));
}

/** Presses the play shortcut; a focused button would take Space for itself. */
async function pressPlayShortcut(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator("body").press("Space");
}

/**
 * Presses a button with Enter instead of a click: Playwright's WebKit sometimes reports that
 * <html> covers buttons and never clicks them. Enter is a user gesture too.
 */
async function pressButton(button: Locator) {
  await button.press("Enter");
}

function oscillatorStarts(page: Page) {
  return page.evaluate(() => (window as unknown as { __oscillatorStarts: number }).__oscillatorStarts);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
});

test("the demo is audible through the SoundFont synthesizer", async ({ page }) => {
  await page.goto("/");
  // The demo has no source file: it is written as alphaTex for the synthesizer.
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  const peaks = await playAndListen(page);
  const audible = peaks.filter((peak) => peak > 0.05).length;
  expect(audible, `${JSON.stringify(await describeAudio(page))} peaks ${peaks.map((peak) => peak.toFixed(3)).join(" ")}`).toBeGreaterThanOrEqual(10);
});

test("an imported score is audible through the SoundFont synthesizer", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  const peaks = await playAndListen(page);
  const audible = peaks.filter((peak) => peak > 0.05).length;
  expect(audible, `${JSON.stringify(await describeAudio(page))} peaks ${peaks.map((peak) => peak.toFixed(3)).join(" ")}`).toBeGreaterThanOrEqual(10);
});

// tempo-change.musicxml: one guitar, quarter notes, 120 BPM, 60 BPM from beat 16.
test("the metronome clicks every beat from the synthesizer and follows the tempo change", async ({ page }) => {
  await openScore(page, "tempo-change.musicxml", "Tempo Change Check");
  await pressButton(page.getByRole("button", { name: /^Mute / }).first());
  await pressButton(page.getByRole("button", { name: "Metronome" }));
  // Start in measure 4: two seconds at 120 BPM, then 60 BPM.
  await pressButton(page.locator('button[data-measure="4"]').first());
  await pressPlayShortcut(page);
  await page.waitForTimeout(5_500);

  const gaps = intervals(await soundOnsets(page));
  const fast = gaps.filter((gap) => Math.abs(gap - 0.5) < 0.03).length;
  const slow = gaps.filter((gap) => Math.abs(gap - 1) < 0.03).length;
  expect(fast, `gaps ${gaps.join(" ")}`).toBeGreaterThanOrEqual(2);
  expect(slow, `gaps ${gaps.join(" ")}`).toBeGreaterThanOrEqual(2);
  // Only the change from one tempo to the other may fall between the two.
  expect(gaps.length - fast - slow, `gaps ${gaps.join(" ")}`).toBeLessThanOrEqual(1);
  expect(await oscillatorStarts(page)).toBe(0);
});

test("the count-in clicks one measure in time with the music while the cursor waits", async ({ page }) => {
  await openScore(page, "tempo-change.musicxml", "Tempo Change Check");
  await pressButton(page.getByRole("button", { name: "Count-in" }));
  await pressPlayShortcut(page);
  const samples = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
    const out: Array<{ t: number; beat: number; count: string | null }> = [];
    const start = performance.now();
    while (performance.now() - start < 4_000) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      out.push({
        t: (performance.now() - start) / 1000,
        beat: Number(input?.value),
        count: document.querySelector('button[aria-label="Cancel count-in"]')?.textContent?.trim() ?? null,
      });
    }
    return out;
  });

  const counting = samples.filter((sample) => sample.count !== null);
  const shown = counting.map((sample) => sample.count).filter((count, index, all) => count !== all[index - 1]);
  expect(shown).toEqual(["4", "3", "2", "1"]);
  // Four clicks at 120 BPM: two seconds, plus the time the output takes to start.
  const countInSeconds = counting.at(-1)!.t - counting[0].t;
  expect(countInSeconds).toBeGreaterThan(1.6);
  expect(countInSeconds).toBeLessThan(2.4);
  expect(counting.every((sample) => sample.beat === 0)).toBe(true);
  expect(samples.at(-1)!.beat).toBeGreaterThan(0.5);

  // Four clicks, then the first note, all one beat (0.5 s) apart: the note not late either,
  // as it was while the synthesizer made the music only after the count-in. (The notes after
  // it ring into each other, so they do not show as separate onsets.)
  const gaps = intervals(await soundOnsets(page)).slice(0, 4);
  expect(gaps.length, `gaps ${gaps.join(" ")}`).toBe(4);
  for (const gap of gaps) {
    expect(Math.abs(gap - 0.5), `gaps ${gaps.join(" ")}`).toBeLessThan(0.015);
  }
  expect(await oscillatorStarts(page)).toBe(0);
});

test("played from just before its end, the song sounds and stops by itself", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  const timeline = page.getByRole("slider", { name: "Timeline" });
  // The demo's last eighth note, 0.26 s: less than the output's buffer holds.
  await timeline.fill(String(Number(await timeline.getAttribute("max")) - 0.5));
  await pressPlayShortcut(page);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible({ timeout: 4_000 });
  const heard = await page.evaluate(() =>
    Math.max(...(window as unknown as { __envelope: Array<{ peak: number }> }).__envelope.map(({ peak }) => peak)),
  );
  expect(heard).toBeGreaterThan(0.01);
});

test("a count-in shorter than the output's buffer is played, and the song after it", async ({ page }) => {
  // One quarter note to a measure, at 260 BPM: one click, 0.23 s.
  await openScore(page, "short-count-in.musicxml", "Short Count-in Check");
  await pressButton(page.getByRole("button", { name: "Count-in" }));
  await pressPlayShortcut(page);
  await expect.poll(async () => (await soundOnsets(page)).length, { timeout: 4_000 }).toBeGreaterThanOrEqual(2);
  const [gap] = intervals(await soundOnsets(page));
  expect(Math.abs(gap - 60 / 260)).toBeLessThan(0.015);
});

test("cancelling the count-in stops it and leaves the cursor at the start", async ({ page }) => {
  await openScore(page, "tempo-change.musicxml", "Tempo Change Check");
  await pressButton(page.getByRole("button", { name: "Count-in" }));
  await pressPlayShortcut(page);
  await expect(page.getByRole("button", { name: "Cancel count-in" })).toHaveText("3", { timeout: 3_000 });
  await pressPlayShortcut(page);

  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await page.waitForTimeout(2_500);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  expect(Number(await page.getByRole("slider", { name: "Timeline" }).inputValue())).toBe(0);
});

/** Plays for a while, pauses, and returns how sharply the sound fell to silence. */
async function stopAndMeasureSilenceStep(page: Page) {
  await pressPlayShortcut(page);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.waitForTimeout(1_500);
  const before = await page.evaluate(() => (window as unknown as { __outputPeak: () => number }).__outputPeak());
  await page.evaluate(() => {
    (window as unknown as { __silenceSteps: number[] }).__silenceSteps = [];
  });
  await pressPlayShortcut(page);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  const steps = await page.evaluate(() => (window as unknown as { __silenceSteps: number[] }).__silenceSteps);
  return { before, steps };
}

test("pausing the synthesizer fades the sound out instead of cutting it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  // Without the room: its tail rings on after the pause, and this measures the fade before it.
  await page.getByRole("slider", { name: "Room" }).fill("0");
  const { before, steps } = await stopAndMeasureSilenceStep(page);
  expect(before, "the demo was sounding when paused").toBeGreaterThan(0.05);
  expect(steps.length, "the output fell silent").toBeGreaterThan(0);
  expect(Math.max(...steps), `steps ${steps.map((step) => step.toFixed(4)).join(" ")}`).toBeLessThan(0.01);
});

test("playing through the synthesizer uses one audio context", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await playAndListen(page);
  // (In development React mounts twice, so a first session may have opened one and closed it.)
  // Counted are contexts the app never asked to close: WebKit can report a closed one as
  // running for seconds, longer since the song bus has a limiter worklet in it.
  await expect.poll(() => page.evaluate(unclosedAudioContexts), { timeout: 3_000 }).toBe(1);
});

test("the sound source label shows the bank loading, then the SoundFont", async ({ page }) => {
  let releaseBank: () => void = () => {};
  const bankHeld = new Promise<void>((resolve) => {
    releaseBank = resolve;
  });
  await page.route("**/sonivox.sf3", async (route) => {
    await bankHeld;
    await route.continue();
  });
  await page.goto("/");
  await expect(page.getByRole("status", { name: "Sound: Loading sounds" })).toBeVisible();
  releaseBank();
  await expect(page.getByRole("status", { name: "Sound: SoundFont" })).toBeVisible({ timeout: 20_000 });
});

test("the sound source label says when the basic synth plays instead of the SoundFont", async ({ page }) => {
  await page.route("**/sonivox.sf3", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("status", { name: "Sound: Basic synth" })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('html[data-audio-backend="oscillator"]')).toHaveCount(1);
});

/** The page's sound device runs at this rate: contexts get it unless they ask for another. */
function lowRateDevice(rate: number) {
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor(options?: AudioContextOptions) {
      super({ sampleRate: rate, ...options });
    }
  };
}

for (const rate of [16_000, 24_000, 32_000]) {
  test(`the song plays through a ${rate / 1000} kHz device, as a headset in a call is`, async ({ page }) => {
    await page.addInitScript(lowRateDevice, rate);
    await openScore(page, "gp/band.gp", "Band Check");
    const peaks = await playAndListen(page);
    // A broken filter gives samples that are not numbers, or silence once the output drops them.
    expect(peaks.every((peak) => Number.isFinite(peak) && peak < 2), peaks.join(" ")).toBe(true);
    expect(peaks.filter((peak) => peak > 0.01).length, peaks.join(" ")).toBeGreaterThan(8);
    expect(await timelineBeat(page)).toBeGreaterThan(1);
    expect(await page.evaluate(unclosedAudioContexts)).toBe(1);
  });
}
