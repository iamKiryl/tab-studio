import { expect, test } from "@playwright/test";
import { openScore, play } from "./helpers";

// The Guitar Pro set from scripts/generate-fixtures.ts; what each one checks is in test-fixtures/README.md.
const SCORES = [
  { file: "gp/jumps.gp", title: "Jump Check", maxBpm: 120 },
  { file: "gp/meter.gp", title: "Meter Check", maxBpm: 100 },
  { file: "gp/techniques.gp", title: "Technique Check", maxBpm: 160 },
  { file: "gp/rhythm.gp", title: "Rhythm Check", maxBpm: 90 },
  { file: "gp/ties.gp", title: "Tie Check", maxBpm: 90 },
  { file: "gp/band.gp", title: "Band Check", maxBpm: 140 },
  { file: "gp/drums.gp", title: "Drum Check", maxBpm: 120 },
  { file: "gp/long.gp", title: "Long Check", maxBpm: 132 },
];

for (const score of SCORES) {
  test(`${score.file} opens and plays with the cursor in step`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      // The dev server's live-reload socket and the missing tab icon are not part of playback.
      const location = message.location().url;
      if (message.type() === "error" && !message.text().includes("WebSocket") && !location.endsWith("/favicon.ico")) {
        errors.push(message.text());
      }
    });
    page.on("pageerror", (error) => errors.push(error.message));

    const openedAt = Date.now();
    await openScore(page, score.file, score.title);
    await play(page);
    const startupSeconds = (Date.now() - openedAt) / 1000;

    const samples = await page.evaluate(async () => {
      const input = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]');
      const out: Array<{ t: number; beat: number; noted: boolean }> = [];
      const start = performance.now();
      while (performance.now() - start < 6_000) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        out.push({
          t: (performance.now() - start) / 1000,
          beat: Number(input?.value),
          noted: Boolean(document.querySelector("[data-playing]")),
        });
      }
      return out;
    });

    // Forward steps never exceed the fastest tempo: a measure-length mismatch shows up as a jump.
    const maxBeatsPerSecond = score.maxBpm / 60;
    for (let index = 1; index < samples.length; index += 1) {
      const step = samples[index].beat - samples[index - 1].beat;
      const elapsed = samples[index].t - samples[index - 1].t;
      expect(step, `jump at ${samples[index].t.toFixed(2)} s to beat ${samples[index].beat}`).toBeLessThan(
        maxBeatsPerSecond * elapsed * 1.5 + 0.05,
      );
    }
    expect(samples.at(-1)!.beat - samples[0].beat).toBeGreaterThan(4);
    expect(samples.filter((sample) => sample.noted).length / samples.length).toBeGreaterThan(0.8);
    expect(errors).toEqual([]);
    test.info().annotations.push({ type: "startup", description: `${startupSeconds.toFixed(1)} s to sound` });
  });
}
