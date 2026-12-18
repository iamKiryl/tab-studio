import { expect, test, type Page } from "@playwright/test";
import { openScore } from "./helpers";

// Taps everything connected to the speakers, so a test can tell sound from silence.
function tapAudioOutput() {
  const analysers: AnalyserNode[] = [];
  const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    if (args[0] instanceof AudioDestinationNode) {
      const analyser = this.context.createAnalyser();
      connect.call(this, analyser);
      analysers.push(analyser);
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
