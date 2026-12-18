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
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const peaks: number[] = [];
  for (let index = 0; index < 12; index += 1) {
    await page.waitForTimeout(250);
    peaks.push(await page.evaluate(() => (window as unknown as { __outputPeak: () => number }).__outputPeak()));
  }
  return peaks;
}

// Real browsers need a click to start audio; no autoplay flag here, the click is the gesture.
test.use({ launchOptions: { args: [] } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
});

test("the demo is audible", async ({ page }) => {
  await page.goto("/");
  const peaks = await playAndListen(page);
  await expect(page.locator('html[data-audio-backend="oscillator"]')).toHaveCount(1);
  // The demo intro is short muted chords, so only some moments are loud.
  expect(Math.max(...peaks), `peaks ${peaks.map((peak) => peak.toFixed(3)).join(" ")}`).toBeGreaterThan(0.05);
});

test("an imported score is audible through the SoundFont synthesizer", async ({ page }) => {
  await openScore(page, "gp/band.gp", "Band Check");
  const peaks = await playAndListen(page);
  const audible = peaks.filter((peak) => peak > 0.05).length;
  expect(audible, `peaks ${peaks.map((peak) => peak.toFixed(3)).join(" ")}`).toBeGreaterThanOrEqual(10);
});
