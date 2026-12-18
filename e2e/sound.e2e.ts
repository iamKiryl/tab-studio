import { expect, test, type Locator, type Page } from "@playwright/test";
import { openScore } from "./helpers";

// Taps everything connected to the speakers, so a test can tell sound from silence and
// when each sound starts. Also counts the click generator's oscillators.
function tapAudioOutput() {
  const analysers: AnalyserNode[] = [];
  const envelope: Array<{ t: number; peak: number }> = [];
  const page = window as unknown as {
    __outputPeak: () => number;
    __envelope: typeof envelope;
    __oscillatorStarts: number;
    __audioContexts: AudioContext[];
    __silenceSteps: number[];
  };
  page.__envelope = envelope;
  page.__oscillatorStarts = 0;
  page.__audioContexts = [];
  page.__silenceSteps = [];
  const NativeAudioContext = window.AudioContext;
  window.AudioContext = class extends NativeAudioContext {
    constructor(...args: ConstructorParameters<typeof AudioContext>) {
      super(...args);
      page.__audioContexts.push(this);
    }
  };
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (this: OscillatorNode, ...args: [number?]) {
    page.__oscillatorStarts += 1;
    return start.apply(this, args);
  };
  const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    if (args[0] instanceof AudioDestinationNode) {
      const analyser = this.context.createAnalyser();
      connect.call(this, analyser);
      analysers.push(analyser);
      // Peak level per 256 samples, stamped with the audio time those samples play at.
      // Also, each time the sound falls to exact silence, how far the last sample was from it:
      // a fade ends near zero, a cut ends wherever the wave was (a click).
      const recorder = this.context.createScriptProcessor(256, 1, 1);
      let previous = 0;
      recorder.onaudioprocess = (event) => {
        let peak = 0;
        for (const sample of event.inputBuffer.getChannelData(0)) {
          peak = Math.max(peak, Math.abs(sample));
          if (sample === 0 && previous !== 0) {
            page.__silenceSteps.push(Math.abs(previous));
          }
          previous = sample;
        }
        envelope.push({ t: event.playbackTime, peak });
      };
      const silent = this.context.createGain();
      silent.gain.value = 0;
      connect.call(this, recorder);
      connect.call(recorder, silent);
      connect.call(silent, args[0]);
    }
    return connect.apply(this, args);
  } as typeof AudioNode.prototype.connect;
  (window as unknown as { __outputPeak: () => number }).__outputPeak = () => {
    let peak = 0;
    for (const analyser of analysers) {
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      for (const sample of samples) {
        peak = Math.max(peak, Math.abs(sample));
      }
    }
    return peak;
  };
}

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

  // Four clicks, then the first note, all one beat (0.5 s) apart. (The notes after it ring
  // into each other, so they do not show as separate onsets.)
  const gaps = intervals(await soundOnsets(page)).slice(0, 4);
  expect(gaps.length, `gaps ${gaps.join(" ")}`).toBe(4);
  for (const gap of gaps) {
    expect(Math.abs(gap - 0.5), `gaps ${gaps.join(" ")}`).toBeLessThan(0.03);
  }
  expect(await oscillatorStarts(page)).toBe(0);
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
  const open = await page.evaluate(() =>
    (window as unknown as { __audioContexts: AudioContext[] }).__audioContexts.filter(
      (context) => context.state !== "closed",
    ).length,
  );
  expect(open).toBe(1);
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
