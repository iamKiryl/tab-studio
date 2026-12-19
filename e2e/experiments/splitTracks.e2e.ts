import { test, type Page } from "@playwright/test";

// The project has no Node type definitions; the few Node pieces used here, typed by hand.
declare const process: { env: Record<string, string | undefined> };
interface Fs {
  existsSync(path: string): boolean;
  mkdirSync(path: string, options: { recursive: boolean }): void;
  readFileSync(path: string, encoding: "utf8"): string;
  writeFileSync(path: string, data: string): void;
}
const FS_MODULE = "node:fs";

/**
 * Experiment 4.6: can each track of a song be played on its own audio node (to put effects on
 * it) while staying in step with the others? Measures, it does not judge: the numbers go to
 * test-results/split-tracks-<browser>.json and into the improvement plan's journal.
 *
 * Slow (a three-minute run in real time), so only with SPLIT_EXPERIMENT=1:
 *   SPLIT_EXPERIMENT=1 npx playwright test e2e/experiments --project=chrome
 */

test.skip(!process.env.SPLIT_EXPERIMENT, "the 4.6 experiment runs only with SPLIT_EXPERIMENT=1");

const MODULE = "/e2e/experiments/splitTracks.ts";
let browser = "unknown";
test.beforeEach(({ browserName }) => {
  browser = browserName;
});

/** Adds a result to the browser's file, keeping those of earlier runs and tests. */
async function save(name: string, entry: unknown) {
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = (await import(/* @vite-ignore */ FS_MODULE)) as Fs;
  mkdirSync("test-results", { recursive: true });
  const file = `test-results/split-tracks-${browser}.json`;
  const all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  all[name] = entry;
  writeFileSync(file, JSON.stringify(all, null, 2));
}

/** For each attack on track 0, the spread (ms) of the matching attacks on all tracks. */
function spreads(attacks: number[][], rate: number) {
  const window = 0.1 * rate;
  const out: Array<{ at: number; spread: number }> = [];
  for (const frame of attacks[0] ?? []) {
    const matched = [frame];
    for (const track of attacks.slice(1)) {
      let best: number | null = null;
      for (const other of track) {
        if (Math.abs(other - frame) <= window && (best === null || Math.abs(other - frame) < Math.abs(best - frame))) {
          best = other;
        }
      }
      if (best === null) break;
      matched.push(best);
    }
    if (matched.length === attacks.length) {
      out.push({ at: frame / rate, spread: ((Math.max(...matched) - Math.min(...matched)) / rate) * 1000 });
    }
  }
  return out;
}

function summary(values: number[]) {
  if (values.length === 0) return { n: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q: number) => Number(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))].toFixed(2));
  return { n: values.length, median: pick(0.5), p95: pick(0.95), max: Number(sorted[sorted.length - 1].toFixed(2)) };
}

/** Attack spread between the tracks of each window, in ms: drift shows as growing numbers. */
function spreadReport(attacks: number[][], rate: number, startFrame: number) {
  const all = spreads(attacks, rate).map((item) => ({ ...item, at: item.at - startFrame / rate }));
  const counts = attacks.map((track) => track.length);
  return {
    attacksPerTrack: counts,
    matched: all.length,
    whole: summary(all.map((item) => item.spread)),
    first20s: summary(all.filter((item) => item.at < 20).map((item) => item.spread)),
    last20s: summary(all.filter((item) => item.at > all[all.length - 1]?.at - 20).map((item) => item.spread)),
  };
}

async function openLab(page: Page) {
  await page.goto("/");
  await page.evaluate(async (path) => {
    (window as unknown as { lab: unknown }).lab = await import(/* @vite-ignore */ path);
  }, MODULE);
}

interface RunRequest {
  source: { tex: string } | { url: string };
  bufferMs: number;
  single?: boolean;
  tracks?: number[];
  playMs: number;
  /** Things to do while playing, at ms after the start. */
  actions?: Array<{ atMs: number; seekTick?: number; speed?: number; reseekAfterSpeed?: boolean }>;
  loop?: { startTick: number; endTick: number };
  regateOnLoop?: boolean;
}

/** Plays with the split player in the page and returns timings, underruns and attacks. */
function run(page: Page, request: RunRequest) {
  return page.evaluate(async (request) => {
    type Lab = typeof import("./splitTracks");
    const lab = (window as unknown as { lab: Lab }).lab;
    const player = await lab.createSplitPlayer({
      source: request.source,
      bufferMs: request.bufferMs,
      single: request.single,
      tracks: request.tracks,
      regateOnLoop: request.regateOnLoop,
    });
    if (request.loop) {
      player.synths.forEach((synth) => {
        synth.playbackRange = request.loop!;
        synth.isLooping = true;
      });
    }
    const begun = performance.now();
    const start = await player.start();
    const events: Array<Record<string, number>> = [];
    const load = lab.frameDelays(request.playMs);
    for (const action of request.actions ?? []) {
      const wait = action.atMs - (performance.now() - begun);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      if (action.speed !== undefined) {
        const before = player.context.currentTime;
        player.synths.forEach((synth) => (synth.playbackSpeed = action.speed!));
        events.push({ speedAt: before });
        if (action.reseekAfterSpeed) {
          // Moving every synth to the same tick and starting them together again puts them back in step.
          const position = await new Promise<number>((resolve) =>
            player.synths[0].positionChanged.on((event) => resolve(event.currentTick)),
          );
          const gate = await player.seek(position);
          events.push({ reseekGateMs: gate.gateMs, reseekFrame: gate.startFrame });
        }
      }
      if (action.seekTick !== undefined) {
        const gate = await player.seek(action.seekTick);
        events.push({ seekGateMs: gate.gateMs, seekFrame: gate.startFrame });
      }
    }
    const left = request.playMs - (performance.now() - begun);
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
    const frames = await load;
    const stats = await player.stats();
    const attacks = await player.takeAttacks();
    const rate = player.context.sampleRate;
    await player.destroy();
    return {
      rate,
      synths: player.synths.length,
      loadMs: Math.round(player.loadMs),
      gateMs: Math.round(start.gateMs),
      startFrame: start.startFrame,
      events,
      loopGapsMs: player.loopGapsMs.map((gap) => Number(gap.toFixed(1))),
      frames,
      underrunMs: stats.map((s) => Number(((s.underrun / rate) * 1000).toFixed(1))),
      playedSeconds: stats.map((s) => Number((s.played / rate).toFixed(2))),
      attacks,
    };
  }, request);
}

type RunResult = Awaited<ReturnType<typeof run>>;

async function report(name: string, result: RunResult, extra: Record<string, unknown> = {}) {
  const { attacks, ...rest } = result;
  const entry = { ...rest, ...extra, spreadMs: spreadReport(attacks, result.rate, result.startFrame) };
  await save(name, entry);
  console.log(`\n### ${name}\n${JSON.stringify(entry, null, 1)}`);
  return entry;
}

const clickTex = (tracks: number, bars: number, tempo: number, repeat = false) =>
  ({ tex: `__click__${tracks}_${bars}_${tempo}_${repeat}` }) as const;

/** The click score is built in the page; this turns the marker into alphaTex there. */
async function resolveSource(page: Page, source: { tex: string } | { url: string }) {
  if (!("tex" in source) || !source.tex.startsWith("__click__")) return source;
  const [tracks, bars, tempo, repeat] = source.tex.replace("__click__", "").split("_");
  const tex = await page.evaluate(
    ([tracks, bars, tempo, repeat]) =>
      (window as unknown as { lab: typeof import("./splitTracks") }).lab.clickScoreTex(
        Number(tracks),
        Number(bars),
        Number(tempo),
        repeat === "true",
      ),
    [tracks, bars, tempo, repeat] as const,
  );
  return { tex };
}

test.beforeEach(async ({ page }) => {
  await openLab(page);
});

test("start, load and step: one synth against one per track (band.gp, 3 tracks)", async ({ page }) => {
  test.setTimeout(120_000);
  const source = { url: "/test-fixtures/gp/band.gp" };
  await report("band single synth", await run(page, { source, bufferMs: 320, single: true, playMs: 15_000 }));
  await report("band split 3 synths", await run(page, { source, bufferMs: 320, playMs: 15_000 }));
});

test("drift over three minutes: 4 tracks, one synth each", async ({ page }) => {
  test.setTimeout(300_000);
  const source = await resolveSource(page, clickTex(4, 92, 120));
  await report("click 4 tracks, 3 min, 320 ms buffer", await run(page, { source, bufferMs: 320, playMs: 182_000 }));
});

test("load: 10 tracks (long.gp), one synth each against one synth", async ({ page }) => {
  test.setTimeout(420_000);
  const source = { url: "/test-fixtures/gp/long.gp" };
  await report("long single synth, 60 s", await run(page, { source, bufferMs: 320, single: true, playMs: 60_000 }));
  await report("long split 10 synths, 320 ms buffer, 60 s", await run(page, { source, bufferMs: 320, playMs: 60_000 }));
  await report("long split 10 synths, 640 ms buffer, 60 s", await run(page, { source, bufferMs: 640, playMs: 60_000 }));
  const clicks = await resolveSource(page, clickTex(10, 40, 120));
  await report("click 10 tracks, 60 s, 320 ms buffer", await run(page, { source: clicks, bufferMs: 320, playMs: 60_000 }));
});

test("seek, loop, repeats and speed with one synth per track", async ({ page }) => {
  test.setTimeout(420_000);
  const repeats = await resolveSource(page, clickTex(4, 24, 120, true));
  // 960 ticks a quarter: bar 10 starts at 9 × 4 × 960.
  await report(
    "repeats + 3 seeks",
    await run(page, {
      source: repeats,
      bufferMs: 320,
      playMs: 30_000,
      actions: [
        { atMs: 8_000, seekTick: 9 * 3840 },
        { atMs: 15_000, seekTick: 2 * 3840 },
        { atMs: 22_000, seekTick: 16 * 3840 },
      ],
    }),
  );
  const loop = { startTick: 3 * 3840, endTick: 5 * 3840 };
  await report("loop bars 4–5 (4 s), one synth (today)", await run(page, { source: repeats, bufferMs: 320, single: true, playMs: 20_000, loop }));
  await report("loop bars 4–5, one synth per track, alphaSynth's jump", await run(page, { source: repeats, bufferMs: 320, playMs: 20_000, loop }));
  await report(
    "loop bars 4–5, one synth per track, all start together after each jump",
    await run(page, { source: repeats, bufferMs: 320, playMs: 20_000, loop, regateOnLoop: true }),
  );
  const plain = await resolveSource(page, clickTex(4, 40, 120));
  await report(
    "speed 1 → 0.7, no re-sync",
    await run(page, { source: plain, bufferMs: 320, playMs: 20_000, actions: [{ atMs: 6_000, speed: 0.7 }] }),
  );
  await report(
    "speed 1 → 0.7, then seek all to one tick",
    await run(page, {
      source: plain,
      bufferMs: 320,
      playMs: 20_000,
      actions: [{ atMs: 6_000, speed: 0.7, reseekAfterSpeed: true }],
    }),
  );
});

test("own render: exporter speed per track (long.gp)", async ({ page }) => {
  test.setTimeout(240_000);
  const timings = await page.evaluate(async () => {
    const lab = (window as unknown as { lab: typeof import("./splitTracks") }).lab;
    const source = { url: "/test-fixtures/gp/long.gp" };
    const one = await lab.renderTrack({ source, track: 0, seconds: 30 });
    const all = await lab.renderTrack({ source, track: "all", seconds: 30 });
    return { oneTrack30s: one, wholeMix30s: all };
  });
  const entry = {
    ...timings,
    realtimeFactorOneTrack: Number((30_000 / timings.oneTrack30s.renderMs).toFixed(1)),
    realtimeFactorMix: Number((30_000 / timings.wholeMix30s.renderMs).toFixed(1)),
  };
  await save("exporter", entry);
  console.log(`\n### exporter\n${JSON.stringify(entry, null, 1)}`);
});

test("the 9th track (MIDI channel 16), each channel's volume set as the app does", async ({ page }) => {
  test.setTimeout(120_000);
  const source = await resolveSource(page, clickTex(10, 10, 120));
  for (const track of [7, 8, 9]) {
    await report(`click 10 tracks, only track ${track + 1} sounding, one synth`, await run(page, { source, bufferMs: 320, single: true, tracks: [track], playMs: 5_000 }));
  }
});
