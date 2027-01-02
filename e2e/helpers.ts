import { expect, type Page } from "@playwright/test";
import { textFile } from "./toneFiles";

const FS_MODULE = "node:fs";
const SYNCED_OUTPUT = "/src/features/playback/syncedOutput.ts";

export interface Sample {
  /** Seconds since sampling started. */
  t: number;
  /** Timeline value: the score beat the cursor shows. */
  beat: number;
}

/** Opens a score from test-fixtures and waits until the SoundFont synthesizer is the audio source. */
export async function openScore(page: Page, fileName: string, title: string) {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(`test-fixtures/${fileName}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
}

/**
 * Opens a score of one track with this title, until it can sound: all of these are of the same
 * size. `change` rewrites its MusicXML.
 */
export async function openTitled(page: Page, title: string, change = (score: string) => score) {
  const fs = (await import(/* @vite-ignore */ FS_MODULE)) as { readFileSync(path: string, encoding: "utf8"): string };
  const score = fs.readFileSync("test-fixtures/basic.musicxml", "utf8").replace("Import Smoke Test", title);
  const readContext = async (path: string) => (await import(/* @vite-ignore */ path)).liveSyncedOutputs()[0]?.context;
  const before = await page.evaluateHandle(readContext, SYNCED_OUTPUT);
  await page.locator('input[type="file"]').setInputFiles(textFile("score.musicxml", change(score)));
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  // For a moment it is still the song before it that is ready to sound.
  const isNew = async () => {
    const now = await page.evaluateHandle(readContext, SYNCED_OUTPUT);
    return page.evaluate(([now, before]) => Boolean(now) && now !== before, [now, before]);
  };
  await expect.poll(isNew, { timeout: 20_000 }).toBe(true);
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
}

export function timelineBeat(page: Page) {
  return page.getByRole("slider", { name: "Timeline" }).inputValue().then(Number);
}

/** Presses Play and waits until the cursor moves, which means the synthesizer is sounding. */
export async function play(page: Page) {
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => timelineBeat(page), { timeout: 20_000 }).toBeGreaterThan(0.05);
}

/** Reads the timeline in the page every `stepMs` for `durationMs`, without round trips. */
export function sampleTimeline(page: Page, durationMs: number, stepMs: number): Promise<Sample[]> {
  return page.evaluate(
    async ({ durationMs, stepMs }) => {
      const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
      const samples: Array<{ t: number; beat: number }> = [];
      const start = performance.now();
      while (performance.now() - start < durationMs) {
        await new Promise((resolve) => setTimeout(resolve, stepMs));
        samples.push({ t: (performance.now() - start) / 1000, beat: Number(input?.value ?? NaN) });
      }
      return samples;
    },
    { durationMs, stepMs },
  );
}

/** Least-squares slope of beat over time: the cursor speed in beats per second. */
export function beatsPerSecond(samples: Sample[]) {
  const n = samples.length;
  const meanT = samples.reduce((sum, sample) => sum + sample.t, 0) / n;
  const meanBeat = samples.reduce((sum, sample) => sum + sample.beat, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (const sample of samples) {
    numerator += (sample.t - meanT) * (sample.beat - meanBeat);
    denominator += (sample.t - meanT) ** 2;
  }
  return numerator / denominator;
}
