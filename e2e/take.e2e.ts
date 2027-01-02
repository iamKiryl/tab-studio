import { expect, test, type Locator, type Page } from "@playwright/test";
import { tapAudioOutput } from "./audioTap";
import { fakeCableInput } from "./fakeInput";
import { openTitled } from "./helpers";

/**
 * A take over the song (4.8). The input is a cable from the speakers back to the input, so the
 * take records the song itself, a round trip late; "Measure with a cable" measures that round
 * trip. Kept in time, the take then lines up with the song sample for sample: checked by
 * cross-correlating the two, recorded and on playback.
 */

const SYNCED_OUTPUT = "/src/features/playback/syncedOutput.ts";
const USE_TAKE = "/src/features/recording/useTake.ts";
const TAKE_STORE = "/src/features/recording/takeStore.ts";
const TOLERANCE_MS = 10;
const FS_MODULE = "node:fs";

function press(button: Locator) {
  return button.press("Enter");
}

/**
 * In the page: records nodes of the song's context with the frame of their first sample, and
 * finds the lag between two recordings by cross-correlating their envelopes.
 */
function installCapture() {
  type Capture = { frame: number; chunks: Array<{ frame: number; samples: Float32Array }> };
  const page = window as unknown as {
    __capture: {
      start(nodes: Record<string, AudioNode>): Promise<void>;
      stop(): Record<string, { frame: number; samples: Float32Array }>;
      lagMs(a: { frame: number; samples: Float32Array }, b: { frame: number; samples: Float32Array }, rate: number): number;
    };
  };
  // What feeds the speakers: the song's bus is the one gain node among them that is not silent.
  const feeds: AudioNode[] = [];
  (window as unknown as { __songFeed: (context: BaseAudioContext) => AudioNode }).__songFeed = (context) =>
    feeds.filter((node) => node.context === context && node instanceof GainNode && node.gain.value > 0).at(-1)!;
  const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    if (args[0] instanceof AudioDestinationNode && !feeds.includes(this)) {
      feeds.push(this);
    }
    return connect.apply(this, args);
  } as typeof AudioNode.prototype.connect;
  let running: Array<{ name: string; node: AudioWorkletNode; capture: Capture; sink: GainNode }> = [];
  const loaded = new WeakMap<BaseAudioContext, Promise<void>>();
  page.__capture = {
    async start(nodes) {
      const context = Object.values(nodes)[0].context as AudioContext;
      if (!loaded.has(context)) {
        const source = `registerProcessor("test-capture", class extends AudioWorkletProcessor {
          process(inputs) {
            const samples = inputs[0] && inputs[0][0];
            if (samples) this.port.postMessage({ frame: currentFrame, samples: samples.slice() });
            return true;
          }
        });`;
        const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        loaded.set(context, context.audioWorklet.addModule(url));
      }
      await loaded.get(context);
      running = Object.entries(nodes).map(([name, from]) => {
        const node = new AudioWorkletNode(context, "test-capture", { channelCount: 1, channelCountMode: "explicit" });
        const capture: Capture = { frame: -1, chunks: [] };
        node.port.onmessage = (event: MessageEvent<{ frame: number; samples: Float32Array }>) => {
          if (capture.frame < 0) {
            capture.frame = event.data.frame;
          }
          capture.chunks.push(event.data);
        };
        const sink = new GainNode(context, { gain: 0 });
        from.connect(node);
        node.connect(sink).connect(context.destination);
        return { name, node, capture, sink };
      });
    },
    stop() {
      const result: Record<string, { frame: number; samples: Float32Array }> = {};
      for (const { name, node, capture, sink } of running) {
        node.disconnect();
        sink.disconnect();
        // Each piece goes at its own frame: a node with nothing playing into it (a take between
        // two passes) sends nothing, and joined end to end the rest would come out early.
        const last = capture.chunks.at(-1);
        const samples = new Float32Array(last ? last.frame + last.samples.length - capture.frame : 0);
        capture.chunks.forEach((chunk) => samples.set(chunk.samples, chunk.frame - capture.frame));
        result[name] = { frame: capture.frame, samples };
      }
      running = [];
      return result;
    },
    /** How much later `b` is than `a` on the context's frames, in ms. */
    lagMs(a, b, rate) {
      const step = 8;
      const envelope = (signal: { frame: number; samples: Float32Array }) => {
        const out = new Float32Array(Math.floor(signal.samples.length / step));
        for (let index = 0; index < out.length; index += 1) {
          let peak = 0;
          for (let k = 0; k < step; k += 1) {
            peak = Math.max(peak, Math.abs(signal.samples[index * step + k]));
          }
          out[index] = peak;
        }
        return out;
      };
      const ea = envelope(a);
      const eb = envelope(b);
      // b's envelope index i is a's index i + shift, before any lag.
      const shift = Math.round((b.frame - a.frame) / step);
      const maxLag = Math.round((0.1 * rate) / step);
      let best = { lag: 0, score: -Infinity };
      for (let lag = -maxLag; lag <= maxLag; lag += 1) {
        let score = 0;
        for (let index = 0; index < eb.length; index += 1) {
          const at = index + shift - lag;
          if (at >= 0 && at < ea.length) {
            score += ea[at] * eb[index];
          }
        }
        if (score > best.score) {
          best = { lag, score };
        }
      }
      return (best.lag * step * 1000) / rate;
    },
  };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.addInitScript(fakeCableInput);
  await page.addInitScript(installCapture);
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole("slider", { name: "Room" }).fill("0");
  // Drums alone: sharp attacks to line up.
  await press(page.getByRole("button", { name: "Solo Drums" }));
});

async function connectAndMeasure(page: Page) {
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  await press(panel.getByRole("button", { name: "Measure with a cable" }));
  await expect(panel.getByText(/Measured round trip \d+ ms/)).toBeVisible({ timeout: 5_000 });
  return panel;
}

/** Starts capturing the song (its fader) and, if given, the take's output. */
function startCapture(page: Page, withTake: boolean) {
  return page.evaluate(
    async ({ synced, useTake, withTake }) => {
      const outputs = await import(/* @vite-ignore */ synced);
      const context = outputs.liveSyncedOutputs()[0].context as AudioContext;
      // The song as heard: past its bus (and its limiter's look-ahead).
      const songFeed = (window as unknown as { __songFeed: (context: BaseAudioContext) => AudioNode }).__songFeed(context);
      const nodes: Record<string, AudioNode> = { song: songFeed };
      if (withTake) {
        const take = await import(/* @vite-ignore */ useTake);
        nodes.take = take.takeOutputNode();
      }
      await (window as unknown as { __capture: { start(nodes: Record<string, AudioNode>): Promise<void> } }).__capture.start(nodes);
    },
    { synced: SYNCED_OUTPUT, useTake: USE_TAKE, withTake },
  );
}

test("a take recorded over the song lines up with it, recorded and played back", async ({ page }) => {
  const panel = await connectAndMeasure(page);
  const takePanel = panel.getByRole("region", { name: "Take" });

  await startCapture(page, false);
  await press(takePanel.getByRole("button", { name: "Record take" }));
  await expect(takePanel.getByText("Recording…", { exact: false })).toBeVisible();
  await page.waitForTimeout(4_000);
  await press(takePanel.getByRole("button", { name: "Stop recording" }));
  await expect(takePanel.getByText(/recorded/)).toBeVisible({ timeout: 5_000 });

  // The recorded take against the song as it was rendered, from the run's start frame.
  const recorded = await page.evaluate(
    async ({ synced }) => {
      const capture = (window as unknown as {
        __capture: {
          stop(): Record<string, { frame: number; samples: Float32Array }>;
          lagMs(a: unknown, b: unknown, rate: number): number;
        };
      }).__capture;
      const song = capture.stop().song;
      const outputs = await import(/* @vite-ignore */ synced);
      const context = outputs.liveSyncedOutputs()[0].context as AudioContext;
      const starts = outputs.outputGroupFor(context).starts as Array<{ frame: number }>;
      const runStart = starts.at(-1)!.frame;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("tab-studio-takes");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const take = await new Promise<{ segments: Array<{ samples: Float32Array }>; sampleRate: number }>((resolve, reject) => {
        const request = db.transaction("takes").objectStore("takes").getAll();
        request.onsuccess = () => resolve(request.result[0]);
        request.onerror = () => reject(request.error);
      });
      db.close();
      const segment = take.segments[0].samples;
      let peak = 0;
      segment.forEach((sample) => (peak = Math.max(peak, Math.abs(sample))));
      return {
        segments: take.segments.length,
        seconds: segment.length / take.sampleRate,
        peak,
        lagMs: capture.lagMs(song, { frame: runStart, samples: segment }, context.sampleRate),
        latency: [(take as unknown as { roundTripMs: number }).roundTripMs, (take as unknown as { effectsLatencyMs: number }).effectsLatencyMs],
      };
    },
    { synced: SYNCED_OUTPUT },
  );
  // The fake cable is 25 ms; the Clean preset's effects add (next to) nothing.
  expect(recorded.latency[0]).toBe(25);
  expect(recorded.latency[1]).toBeLessThan(1);
  expect(recorded.segments).toBe(1);
  expect(recorded.seconds).toBeGreaterThan(3);
  expect(recorded.peak).toBeGreaterThan(0.05);
  expect(Math.abs(recorded.lagMs)).toBeLessThanOrEqual(TOLERANCE_MS);

  // Played back: the take's output against the song playing with it.
  await press(takePanel.getByRole("button", { name: "Play take" }));
  await expect(takePanel.getByRole("button", { name: "Stop take" })).toBeVisible();
  await startCapture(page, true);
  await page.waitForTimeout(2_500);
  const played = await page.evaluate(async (synced) => {
    const outputs = await import(/* @vite-ignore */ synced);
    const rate = (outputs.liveSyncedOutputs()[0].context as AudioContext).sampleRate;
    const capture = (window as unknown as {
      __capture: {
        stop(): Record<string, { frame: number; samples: Float32Array }>;
        lagMs(a: unknown, b: unknown, rate: number): number;
      };
    }).__capture;
    const { song, take } = capture.stop();
    let peak = 0;
    take.samples.forEach((sample) => (peak = Math.max(peak, Math.abs(sample))));
    return { peak, lagMs: capture.lagMs(song, take, rate) };
  }, SYNCED_OUTPUT);
  expect(played.peak).toBeGreaterThan(0.05);
  expect(Math.abs(played.lagMs)).toBeLessThanOrEqual(TOLERANCE_MS);

  // The take ends by itself, and the song stops with it.
  await expect(takePanel.getByRole("button", { name: "Play take" })).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("a take recorded over a loop plays each pass on its pass", async ({ page }) => {
  const panel = await connectAndMeasure(page);
  const takePanel = panel.getByRole("region", { name: "Take" });
  await press(page.getByRole("button", { name: "Loop measure 1" }));
  await press(takePanel.getByRole("button", { name: "Record take" }));
  // A measure at 116 BPM is about 2.1 s: three passes and the start of a fourth.
  await page.waitForTimeout(6_600);
  await press(takePanel.getByRole("button", { name: "Stop recording" }));
  await expect(takePanel.getByText(/recorded/)).toBeVisible({ timeout: 5_000 });

  await press(takePanel.getByRole("button", { name: "Play take" }));
  await expect(takePanel.getByRole("button", { name: "Stop take" })).toBeVisible();
  await startCapture(page, true);
  // Across two loop ends.
  await page.waitForTimeout(4_500);
  const played = await page.evaluate(async (synced) => {
    const outputs = await import(/* @vite-ignore */ synced);
    const context = outputs.liveSyncedOutputs()[0].context as AudioContext;
    const capture = (window as unknown as {
      __capture: {
        stop(): Record<string, { frame: number; samples: Float32Array }>;
        lagMs(a: unknown, b: unknown, rate: number): number;
      };
    }).__capture;
    const { song, take } = capture.stop();
    // Each pass on its own: a second's window after each start of the loop.
    const starts = (outputs.outputGroupFor(context).starts as Array<{ frame: number }>).map((start) => start.frame);
    const lags: number[] = [];
    for (const start of starts) {
      const from = start - take.frame;
      const length = context.sampleRate;
      if (from >= 0 && from + length <= take.samples.length) {
        lags.push(capture.lagMs(song, { frame: start, samples: take.samples.slice(from, from + length) }, context.sampleRate));
      }
    }
    return lags;
  }, SYNCED_OUTPUT);
  expect(played.length).toBeGreaterThanOrEqual(2);
  for (const lag of played) {
    expect(Math.abs(lag)).toBeLessThanOrEqual(TOLERANCE_MS);
  }
});

/** The next measurement of the effects' delay takes a second, as with an amp to load for it. */
function slowMeasuring() {
  const render = OfflineAudioContext.prototype.startRendering;
  OfflineAudioContext.prototype.startRendering = async function () {
    OfflineAudioContext.prototype.startRendering = render;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    return render.call(this);
  };
}

test("what is pressed while a recording starts neither stops the song nor starts another", async ({ page }) => {
  const panel = await connectAndMeasure(page);
  const takePanel = panel.getByRole("region", { name: "Take" });
  const record = takePanel.getByRole("button", { name: "Record take" });
  const song = (state: "Play" | "Pause") => expect(page.getByRole("button", { name: state, exact: true })).toBeVisible();
  const records = async () => {
    await expect(takePanel.getByText("Recording…", { exact: false })).toBeVisible({ timeout: 5_000 });
    await page.waitForTimeout(1_500);
    await song("Pause");
    await press(takePanel.getByRole("button", { name: "Stop recording" }));
    await expect(takePanel.getByText(/recorded/)).toBeVisible({ timeout: 5_000 });
    await expect(takePanel.getByRole("alert")).toHaveCount(0);
    await song("Play");
  };

  // Record pressed twice.
  await page.evaluate(slowMeasuring);
  await press(record);
  await expect(record).toHaveText("Starting…");
  await press(record);
  await song("Play");
  await records();

  // Record, then Play. Another preset: the delay of this one is known by now.
  await panel.getByRole("combobox", { name: "Preset" }).selectOption({ label: "Crunch" });
  await page.evaluate(slowMeasuring);
  await press(record);
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await records();

  // Record, then the guitar is unplugged: nothing starts.
  await panel.getByRole("combobox", { name: "Preset" }).selectOption({ label: "Lead" });
  await page.evaluate(slowMeasuring);
  await press(record);
  await press(panel.getByRole("button", { name: "Disconnect" }));
  await page.waitForTimeout(1_500);
  await expect(record).toBeDisabled();
  await expect(record).toHaveText("Record");
  await song("Play");
});

/** Records a take for a moment; returns how long it is, as the panel tells: "3.5 s". */
async function recordFor(page: Page, takePanel: Locator, ms: number) {
  await press(takePanel.getByRole("button", { name: "Record take" }));
  await expect(takePanel.getByText("Recording…", { exact: false })).toBeVisible();
  await page.waitForTimeout(ms);
  await press(takePanel.getByRole("button", { name: "Stop recording" }));
  await expect(takePanel.getByText(/recorded/)).toBeVisible({ timeout: 5_000 });
  return (await takePanel.getByText(/recorded/).textContent())!.split(" recorded")[0];
}

test("another song opened while recording leaves the panel ready for its own take", async ({ page }) => {
  const panel = await connectAndMeasure(page);
  const takePanel = panel.getByRole("region", { name: "Take" });
  const record = takePanel.getByRole("button", { name: "Record take" });
  const empty = takePanel.getByText(/^Records from the cursor/);
  await press(record);
  await expect(takePanel.getByText("Recording…", { exact: false })).toBeVisible();
  await page.waitForTimeout(1_000);
  await openTitled(page, "Second");
  await expect(empty).toBeVisible();
  await expect(record).toBeEnabled();
  const second = await recordFor(page, takePanel, 1_200);

  // Opened while the last notes of a take are still on their way: the take is the song's it was played to.
  await press(record);
  await expect(takePanel.getByText("Recording…", { exact: false })).toBeVisible();
  await page.waitForTimeout(3_000);
  await page.evaluate(() => {
    const later = window.setTimeout.bind(window);
    // The wait for them, a little longer each time.
    window.setTimeout = ((work: () => void, ms?: number) => later(work, ms === 50 ? 500 : ms)) as typeof window.setTimeout;
  });
  await press(takePanel.getByRole("button", { name: "Stop recording" }));
  await expect(takePanel.getByText("Saving the take…")).toBeVisible();
  await openTitled(page, "Third");
  await expect(empty).toBeVisible();
  await openTitled(page, "Second");
  await expect(takePanel.getByText(/recorded/)).toBeVisible();
  expect(await takePanel.getByText(/recorded/).textContent()).not.toContain(`${second} recorded`);
});

test("a take the browser has no room for stays with its song until the page is closed", async ({ page }) => {
  const panel = await connectAndMeasure(page);
  const takePanel = panel.getByRole("region", { name: "Take" });
  const empty = takePanel.getByText(/^Records from the cursor/);
  const keepIt = takePanel.getByText("The take could not be kept in the browser; export it to keep it.");
  await openTitled(page, "First");
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    const changed = window as unknown as { __roomAgain: () => void };
    changed.__roomAgain = () => (IDBObjectStore.prototype.put = put);
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("No room left.", "QuotaExceededError");
    };
    const later = window.setTimeout.bind(window);
    // The wait for the last notes, a little longer each time: another song is opened in it.
    window.setTimeout = ((work: () => void, ms?: number) => later(work, ms === 50 ? 500 : ms)) as typeof window.setTimeout;
  });
  await press(takePanel.getByRole("button", { name: "Record take" }));
  await expect(takePanel.getByText("Recording…", { exact: false })).toBeVisible();
  await page.waitForTimeout(2_000);
  await press(takePanel.getByRole("button", { name: "Stop recording" }));
  await expect(takePanel.getByText("Saving the take…")).toBeVisible();
  await openTitled(page, "Second");
  await expect(takePanel.getByText(/The take of “First” could not be kept in the browser/)).toBeVisible();
  await expect(empty).toBeVisible();

  // It is there, and says that it is not kept; the next song has neither.
  await openTitled(page, "First");
  await expect(takePanel.getByText(/recorded/)).toBeVisible();
  await expect(keepIt).toBeVisible();
  await expect(takePanel.getByRole("button", { name: "Download WAV" })).toBeEnabled();
  await openTitled(page, "Second");
  await expect(empty).toBeVisible();
  await expect(keepIt).toHaveCount(0);

  // With room again, a new take is kept and takes its place.
  await page.evaluate(() => (window as unknown as { __roomAgain: () => void }).__roomAgain());
  await openTitled(page, "First");
  await expect(keepIt).toBeVisible();
  const next = await recordFor(page, takePanel, 3_500);
  await openTitled(page, "Second");
  await openTitled(page, "First");
  await expect(takePanel.getByText(new RegExp(`^${next} recorded`))).toBeVisible();
  await expect(keepIt).toHaveCount(0);
});

test("songs of one size with titles in another alphabet keep their own takes", async ({ page }) => {
  const panel = await connectAndMeasure(page);
  const takePanel = panel.getByRole("region", { name: "Take" });
  const shows = (length: string) => expect(takePanel.getByText(new RegExp(`^${length} recorded`))).toBeVisible();
  await openTitled(page, "Дождь");
  const first = await recordFor(page, takePanel, 3_500);
  // The same take, as it was kept before such songs were told apart: under an id without the title.
  await page.evaluate(async (path) => {
    const store = await import(/* @vite-ignore */ path);
    // It is stored just after it is shown.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const request = indexedDB.open("tab-studio-takes");
    const db = await new Promise<IDBDatabase>((resolve) => (request.onsuccess = () => resolve(request.result)));
    const all = db.transaction("takes").objectStore("takes").getAll();
    const [take] = await new Promise<Array<{ songId: string }>>((resolve) => (all.onsuccess = () => resolve(all.result)));
    db.close();
    await store.deleteTake(take.songId);
    await store.saveTake({ ...take, songId: take.songId.split("/")[0] });
  }, TAKE_STORE);

  await openTitled(page, "Ветер");
  await shows(first);
  const second = await recordFor(page, takePanel, 1_200);
  expect(second).not.toBe(first);
  await openTitled(page, "Дождь");
  await shows(first);
  await openTitled(page, "Ветер");
  await shows(second);
  // Deleted here, and only here.
  const remove = () => press(takePanel.getByRole("button", { name: "Delete take" }));
  await remove();
  await openTitled(page, "Дождь");
  await shows(first);
  // And the one from before can be deleted too.
  await remove();
  await openTitled(page, "Third");
  await openTitled(page, "Дождь");
  await expect(takePanel.getByText(/^Records from the cursor/)).toBeVisible();
});

test("a take is kept after a reload and downloads as a WAV file", async ({ page }) => {
  const panel = await connectAndMeasure(page);
  const takePanel = panel.getByRole("region", { name: "Take" });
  await press(takePanel.getByRole("button", { name: "Record take" }));
  await page.waitForTimeout(2_000);
  await press(takePanel.getByRole("button", { name: "Stop recording" }));
  await expect(takePanel.getByText(/recorded/)).toBeVisible({ timeout: 5_000 });

  await page.reload();
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  // Without the guitar connected, the take is still there to play and download.
  const reloaded = page.getByRole("region", { name: "Take" });
  await expect(reloaded.getByText(/recorded/)).toBeVisible();
  await expect(reloaded.getByRole("button", { name: "Play take" })).toBeEnabled();
  await expect(reloaded.getByRole("button", { name: "Record take" })).toBeDisabled();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    press(reloaded.getByRole("button", { name: "Download WAV" })),
  ]);
  expect(download.suggestedFilename()).toMatch(/take\.wav$/);
  // Node's fs, typed here: the project has no Node types.
  const fs = (await import(/* @vite-ignore */ FS_MODULE)) as { readFileSync(path: string): Uint8Array };
  const bytes = new Uint8Array(fs.readFileSync(await download.path()));
  const view = new DataView(bytes.buffer);
  const text = (from: number) => String.fromCharCode(...bytes.slice(from, from + 4));
  expect(text(0)).toBe("RIFF");
  expect(text(8)).toBe("WAVE");
  expect(view.getUint16(20, true)).toBe(1);
  expect(view.getUint16(22, true)).toBe(1);
  const rate = view.getUint32(24, true);
  const dataBytes = view.getUint32(40, true);
  expect(dataBytes + 44).toBe(bytes.length);
  expect(dataBytes / 2 / rate).toBeGreaterThan(1.5);

  await press(reloaded.getByRole("button", { name: "Delete take" }));
  await expect(page.getByRole("region", { name: "Take" })).toHaveCount(0);
});
