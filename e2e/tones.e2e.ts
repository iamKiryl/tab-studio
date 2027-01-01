import { expect, test, type Locator, type Page } from "@playwright/test";
import { deviceAt, outputChannelRms, tapAudioOutput } from "./audioTap";
import { fakeStringInput } from "./fakeInput";
import { addedHarmonics, openBoard, press } from "./pedalboard";
import { ampFile, brokenAmpFile, darkSpeaker, heavyAmpModel, textFile, wavFile } from "./toneFiles";

/**
 * The player's own amps (.nam) and speakers (impulse responses) on the pedalboard (4.15), with
 * files made for the tests.
 */

const row = (board: Locator, effect: string) =>
  board.getByRole("list", { name: "Effect chain" }).getByRole("button", { name: new RegExp(`^${effect}( ·|$)`) });

async function openFiles(board: Locator, effect: "Amp" | "Cabinet", files: Parameters<Locator["setInputFiles"]>[0]) {
  if ((await row(board, effect).getAttribute("aria-expanded")) !== "true") {
    await press(row(board, effect));
  }
  await board.getByTestId(`${effect.toLowerCase()}-file-input`).setInputFiles(files);
  await expect(board.getByRole("button", { name: /^Open \.(nam|wav) files…$/ })).toBeEnabled({ timeout: 10_000 });
}

async function savePreset(board: Locator, name: string) {
  await press(board.getByRole("button", { name: "Save as new preset…" }));
  await board.getByRole("textbox", { name: "Preset name" }).fill(name);
  await board.getByRole("textbox", { name: "Preset name" }).press("Enter");
  await expect(board.getByRole("combobox", { name: "Preset" }).locator("option:checked")).toHaveText(name);
}

const isOn = (board: Locator, effect: string, on: boolean) =>
  expect(board.getByRole("button", { name: `${effect} on`, exact: true })).toHaveAttribute("aria-pressed", String(on));

test.describe("on the guitar", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(tapAudioOutput);
    await page.addInitScript(fakeStringInput);
  });

  test("an amp of my own changes the sound, and comes back with its preset after a reload", async ({ page }) => {
    let { panel, board } = await openBoard(page);
    await press(panel.getByRole("button", { name: "Listen" }));
    const clean = await addedHarmonics(page);

    // There is no amp to switch on yet: its light opens the place to choose one.
    await press(board.getByRole("button", { name: "Amp on", exact: true }));
    await isOn(board, "Amp", false);
    await openFiles(board, "Amp", ampFile("My loud amp.nam", 40, { gear_make: "Acme", gear_model: "50", modeled_by: "me" }));
    await expect(board.getByRole("combobox", { name: "Amp model" }).locator("option:checked")).toHaveText("My loud amp");
    await expect(board.getByText("Acme 50, by me")).toBeVisible();
    await isOn(board, "Amp", true);
    await page.waitForTimeout(400);
    const loud = await addedHarmonics(page);
    expect(loud).toBeGreaterThan(clean * 5 + 0.02);
    await savePreset(board, "My amp");

    await page.reload();
    ({ panel, board } = await openBoard(page));
    await expect(board.getByRole("combobox", { name: "Preset" }).locator("option:checked")).toHaveText("My amp");
    await expect(row(board, "Amp")).toHaveText("Amp · My loud amp");
    await press(panel.getByRole("button", { name: "Listen" }));
    await page.waitForTimeout(400);
    expect(await addedHarmonics(page)).toBeGreaterThan(loud / 2);

    await press(row(board, "Amp"));
    await board.getByRole("combobox", { name: "Amp model" }).selectOption({ label: "No amp" });
    await isOn(board, "Amp", false);
    await page.waitForTimeout(400);
    expect(await addedHarmonics(page)).toBeLessThan(loud / 5);
  });

  test("a speaker of my own takes the place of the built-in one", async ({ page }) => {
    const { panel, board } = await openBoard(page);
    await press(panel.getByRole("button", { name: "Listen" }));
    await board.getByRole("combobox", { name: "Preset" }).selectOption({ label: "Lead" });
    await page.waitForTimeout(400);
    const builtIn = await addedHarmonics(page);

    await openFiles(board, "Cabinet", darkSpeaker("Dark.wav", 60));
    await expect(row(board, "Cabinet")).toHaveText("Cabinet · Dark");
    // A real speaker has its own size and brightness.
    await expect(board.getByRole("slider", { name: "Cabinet level" })).toBeVisible();
    await expect(board.getByRole("slider", { name: "Cabinet size" })).toHaveCount(0);
    await page.waitForTimeout(400);
    expect(await addedHarmonics(page)).toBeLessThan(builtIn / 2);

    await board.getByRole("combobox", { name: "Cabinet speaker" }).selectOption({ label: "Built in" });
    await expect(board.getByRole("slider", { name: "Cabinet size" })).toBeVisible();
    await page.waitForTimeout(400);
    expect(await addedHarmonics(page)).toBeGreaterThan(builtIn / 1.5);
  });

  test("changing amps stops neither the guitar nor the song", async ({ page }) => {
    // The engine reads a model on the audio thread: every sound waits for it. So it has to be done before.
    await page.addInitScript(() => {
      const counter = window as unknown as { __modelsRead: number };
      counter.__modelsRead = 0;
      const post = MessagePort.prototype.postMessage as (...args: unknown[]) => void;
      MessagePort.prototype.postMessage = function (this: MessagePort, ...args: unknown[]) {
        counter.__modelsRead += (args[0] as { type?: unknown } | null)?.type === "load-model" ? 1 : 0;
        post.apply(this, args);
      };
    });
    const modelsRead = () => page.evaluate(() => (window as unknown as { __modelsRead: number }).__modelsRead);
    /** The quietest and the usual level of what came out in the last seconds, in steps of 25 ms. */
    const levels = (seconds: number) =>
      page.evaluate((seconds) => {
        const { __envelope: envelope } = window as unknown as { __envelope: Array<{ t: number; peak: number }> };
        const steps = new Map<number, number>();
        const to = Math.floor(envelope[envelope.length - 1].t / 0.025);
        envelope.forEach(({ t, peak }) => {
          const step = Math.floor(t / 0.025);
          if (step < to && step >= to - seconds / 0.025) {
            steps.set(step, Math.max(peak, steps.get(step) ?? 0));
          }
        });
        const sorted = [...steps.values()].sort((a, b) => a - b);
        return { quietest: sorted[0], usual: sorted[Math.floor(sorted.length / 2)] };
      }, seconds);

    const { panel, board } = await openBoard(page);
    await openFiles(board, "Amp", [ampFile("One.nam", 20), ampFile("Two.nam", 30), ampFile("Three.nam", 40)]);
    await press(panel.getByRole("button", { name: "Listen" }));
    const amp = board.getByRole("combobox", { name: "Amp model" });
    // Each file is tried out once, offline, and then loaded once.
    await expect.poll(modelsRead).toBeGreaterThanOrEqual(6);
    await page.waitForTimeout(600);
    const before = await modelsRead();
    const change = async () => {
      for (const label of ["Two", "Three", "One", "Three", "Two", "One"]) {
        await amp.selectOption({ label });
        await page.waitForTimeout(350);
      }
    };

    await change();
    const guitar = await levels(2);
    expect(guitar.usual).toBeGreaterThan(0.01);
    expect(guitar.quietest).toBeGreaterThan(guitar.usual * 0.5);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.locator("body").press("Space");
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await change();
    expect(await modelsRead()).toBe(before);
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  });

  test("files that do not work are told of, and a deleted amp can be brought back", async ({ page }) => {
    const { board } = await openBoard(page);
    await openFiles(board, "Amp", [
      textFile("pack.nam", "PK\u0003\u0004…"),
      textFile("notes.nam", "hello"),
      brokenAmpFile("broken.nam"),
    ]);
    await expect(board.getByRole("alert").getByRole("listitem")).toHaveText([
      "pack.nam is an archive: unpack it and open the files inside.",
      "notes.nam is not an amp model (.nam).",
      /^broken\.nam could not be used\. /,
    ]);
    await isOn(board, "Amp", false);

    await openFiles(board, "Amp", ampFile("Good.nam", 5));
    await expect(board.getByRole("alert")).toHaveCount(0);
    await savePreset(board, "Good one");
    await press(board.getByRole("button", { name: "Delete Good from this browser" }));
    await isOn(board, "Amp", false);

    // Its preset still asks for it, and says what is the matter.
    await press(board.getByRole("button", { name: "Revert to the saved preset" }));
    await expect(row(board, "Amp")).toHaveText("Amp · missing");
    await expect(board.getByText("Good is not in this browser any more.")).toBeVisible();
    await openFiles(board, "Amp", ampFile("Renamed.nam", 5));
    await expect(row(board, "Amp")).toHaveText("Amp · Renamed");

    await openFiles(board, "Cabinet", [textFile("notes.wav", "hello"), wavFile("song.wav", new Float32Array(48_000 * 6))]);
    await expect(board.getByRole("alert").getByRole("listitem")).toHaveText([
      "notes.wav is not a sound file this browser can read (.wav).",
      "song.wav lasts 6 s: a recording, not a speaker's impulse response.",
    ]);
  });

  test("an amp and a speaker that were gone are heard again once their files are opened", async ({ page }) => {
    const { panel, board } = await openBoard(page);
    await press(panel.getByRole("button", { name: "Listen" }));
    const heard = async () => {
      await page.waitForTimeout(400);
      return addedHarmonics(page);
    };
    const revert = () => press(board.getByRole("button", { name: "Revert to the saved preset" }));

    await openFiles(board, "Amp", ampFile("Loud.nam", 40));
    await savePreset(board, "Loud one");
    const loud = await heard();
    await press(board.getByRole("button", { name: "Delete Loud from this browser" }));
    await revert();
    await expect(row(board, "Amp")).toHaveText("Amp · missing");
    expect(await heard()).toBeLessThan(loud / 5);
    await openFiles(board, "Amp", ampFile("Loud.nam", 40));
    await expect(row(board, "Amp")).toHaveText("Amp · Loud");
    expect(await heard()).toBeGreaterThan(loud / 2);

    await openFiles(board, "Cabinet", darkSpeaker("Dark.wav", 60));
    await press(board.getByRole("button", { name: "Save Loud one" }));
    expect(await heard()).toBeLessThan(loud / 2);
    await press(board.getByRole("button", { name: "Delete Dark from this browser" }));
    await revert();
    await expect(row(board, "Cabinet")).toHaveText("Cabinet · missing");
    expect(await heard()).toBeGreaterThan(loud / 2);
    await openFiles(board, "Cabinet", darkSpeaker("Dark.wav", 60));
    expect(await heard()).toBeLessThan(loud / 2);
  });

  test("an amp whose engine did not download is heard once it is switched off and on", async ({ page }) => {
    let { panel, board } = await openBoard(page);
    await openFiles(board, "Amp", ampFile("Loud.nam", 40));
    await page.route(/neural-amp-modeler-wasm/, (route) => route.abort());
    await page.reload();
    ({ panel, board } = await openBoard(page));
    await press(panel.getByRole("button", { name: "Listen" }));
    await page.waitForTimeout(400);
    await isOn(board, "Amp", true);
    const without = await addedHarmonics(page);
    await page.unroute(/neural-amp-modeler-wasm/);
    await press(board.getByRole("button", { name: "Amp on", exact: true }));
    await press(board.getByRole("button", { name: "Amp on", exact: true }));
    await isOn(board, "Amp", true);
    await expect.poll(() => addedHarmonics(page), { timeout: 10_000 }).toBeGreaterThan(without * 5 + 0.02);
  });

  test("with an interface at 96 kHz an amp still plays at the rate it is made for", async ({ page }) => {
    await page.addInitScript(deviceAt, 96_000);
    const { panel, board } = await openBoard(page);
    await expect(panel.getByTestId("guitar-latency")).toContainText("48 kHz");
    await press(panel.getByRole("button", { name: "Listen" }));
    await page.waitForTimeout(400);
    const clean = await addedHarmonics(page);
    await openFiles(board, "Amp", ampFile("Loud.nam", 40));
    await page.waitForTimeout(400);
    expect(await addedHarmonics(page)).toBeGreaterThan(clean * 5 + 0.02);
  });

  test("the preset changes with the track, and the one I had is not lost", async ({ page }) => {
    let { board } = await openBoard(page);
    const preset = () => board.getByRole("combobox", { name: "Preset" }).locator("option:checked");
    const follow = () => board.getByRole("checkbox", { name: "Change with the track" });
    const choose = (track: string) => press(page.getByRole("button", { name: new RegExp(`^${track}, `) }));
    await board.getByRole("combobox", { name: "Preset" }).selectOption({ label: "Bass" });

    await follow().check();
    await choose("Rhythm Guitar");
    await expect(preset()).toHaveText("Crunch");
    await choose("Lead Guitar");
    await expect(preset()).toHaveText("Lead");
    await expect(board.getByText("Lead Guitar: distorted guitar.")).toBeVisible();
    await board.getByRole("combobox", { name: "Preset" }).selectOption({ label: "Clean" });
    await choose("Drums");
    await expect(preset()).toHaveText("Clean");
    await choose("Bass");
    await expect(preset()).toHaveText("Bass");

    await page.reload();
    ({ board } = await openBoard(page));
    await expect(follow()).toBeChecked();
    await choose("Lead Guitar");
    await expect(preset()).toHaveText("Clean");
    await choose("Rhythm Guitar");
    await expect(preset()).toHaveText("Crunch");
    await follow().uncheck();
    await expect(preset()).toHaveText("Bass");
  });
});

test("an amp on a song's track is heard, and leaves the track where it is panned", async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await press(page.getByRole("button", { name: "Solo Rhythm Guitar" }));
  await page.getByRole("slider", { name: "Rhythm Guitar pan" }).fill("-60");
  await press(page.getByRole("button", { name: "Effects on Rhythm Guitar" }));
  const board = page.getByRole("group", { name: "Rhythm Guitar effects" });
  await openFiles(board, "Amp", ampFile("Small.nam", 3));
  await isOn(board, "Amp", true);
  await isOn(board, "Drive", false);

  /** The left and the right over the first two seconds of the song. */
  const play = async () => {
    await press(page.getByRole("button", { name: "Stop", exact: true }));
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.locator("body").press("Space");
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await page.waitForTimeout(400);
    const sum = [0, 0];
    for (let index = 0; index < 16; index += 1) {
      await page.waitForTimeout(100);
      (await page.evaluate(outputChannelRms)).forEach((level, side) => (sum[side] += level / 16));
    }
    await press(page.getByRole("button", { name: "Pause", exact: true }));
    return { left: sum[0], right: sum[1] };
  };
  const through = await play();
  await press(board.getByRole("button", { name: "Amp on", exact: true }));
  const without = await play();
  // The synthesizer pans with square roots: 60 to the left is twice as much on the left. An amp
  // is exactly there; without one the sampled guitar's own left and right come on top.
  expect(without.left).toBeGreaterThan(0.005);
  expect(without.left / without.right).toBeGreaterThan(1.8);
  expect(through.left / through.right).toBeCloseTo(2, 1);
  expect(Math.abs(through.left / without.left - 1)).toBeGreaterThan(0.1);
});

test.describe("measured", () => {
  test.beforeEach(({ page }) => page.goto("/"));

  const EFFECTS = "/src/features/effects/effects.ts";
  const STORE = "/src/features/tones/toneStore.ts";

  /** Puts a model into the browser's storage as it is, without trying it out. */
  const keep = (page: Page, tones: Array<{ id: string; model: string; trimDb?: number }>) =>
    page.evaluate(
      async ({ tones, path }) => {
        const store = await import(/* @vite-ignore */ path);
        for (const { id, model, trimDb = 0 } of tones) {
          const entry = { id, kind: "amp", name: id, addedAt: 0, usedAt: 0, trimDb };
          await store.keepTone(entry, new TextEncoder().encode(model).buffer);
        }
      },
      { tones, path: STORE },
    );
  const modelOf = (gain: number) => (ampFile("", gain).buffer as unknown as { toString(): string }).toString();

  test("an opened amp is as loud as the built-in presets", async ({ page }) => {
    const levels = await page.evaluate(
      async ({ models, effectsPath }) => {
        const [openTonePath, presetsPath] = ["/src/features/tones/openTone.ts", "/src/features/effects/presets.ts"];
        const { openTone, strumContext, strumLevelDb } = await import(/* @vite-ignore */ openTonePath);
        const { FACTORY_PRESETS, board } = await import(/* @vite-ignore */ presetsPath);
        const fx = await import(/* @vite-ignore */ effectsPath);
        type Settings = { kind: string; enabled: boolean; params: Record<string, number>; file?: { id: string } };
        const levelOf = async (settings: Settings[]) => {
          const context = strumContext();
          const chain = await Promise.all(
            settings.map(({ kind, enabled, params, file }) =>
              fx.createEffect(context, kind, params, { bypassed: !enabled, file: file?.id }),
            ),
          );
          await Promise.all(chain.map((effect) => effect.loaded()));
          const [input, output] = [new GainNode(context), new GainNode(context)];
          fx.connectChain(input, chain, output);
          return (await strumLevelDb(context, input, output)) as number;
        };
        const named = (name: string) => FACTORY_PRESETS.find((preset: { name: string }) => preset.name === name).board;
        const amps: number[] = [];
        for (const model of models) {
          const file = await openTone("amp", new File([model], "amp.nam"));
          const rig = board({ cabinet: { enabled: true } }) as Settings[];
          amps.push(await levelOf(rig.map((effect) => (effect.kind === "amp" ? { ...effect, enabled: true, file } : effect))));
        }
        return { presets: [await levelOf(named("Crunch")), await levelOf(named("Lead"))], amps };
      },
      // From clean to a wall of distortion: 40 dB apart as they are.
      { models: [0.5, 5, 50].map(modelOf), effectsPath: EFFECTS },
    );
    const mean = (levels.presets[0] + levels.presets[1]) / 2;
    levels.amps.forEach((level) => expect(Math.abs(level - mean)).toBeLessThan(1));
  });

  test("a speaker file is as loud at any rate of the sound device", async ({ page }) => {
    // It answers a moment late: resampled, one that starts on the first sample loses a part of its start.
    const samples = Float32Array.from({ length: 4800 }, (_, index) => (index < 100 ? 0 : 0.2 * Math.exp((100 - index) / 5)));
    const bytes = Array.from(new Uint8Array(wavFile("Speaker.wav", samples).buffer as ArrayBuffer));
    const levels = await page.evaluate(
      async ({ bytes, effectsPath }) => {
        const [openTonePath, dspPath] = ["/src/features/tones/openTone.ts", "/src/features/effects/dsp.ts"];
        const { openTone } = await import(/* @vite-ignore */ openTonePath);
        const { levelDb } = await import(/* @vite-ignore */ dspPath);
        const fx = await import(/* @vite-ignore */ effectsPath);
        const tone = await openTone("cabinet", new File([new Uint8Array(bytes)], "Speaker.wav"));
        const levels: number[] = [];
        for (const rate of [48_000, 44_100, 96_000, 192_000]) {
          const context = new OfflineAudioContext(1, rate, rate);
          const cabinet = await fx.createEffect(context, "cabinet", {}, { file: tone.id });
          await cabinet.loaded();
          const source = new OscillatorNode(context, { frequency: 330 });
          fx.connectChain(source, [cabinet], context.destination);
          source.start();
          levels.push(levelDb((await context.startRendering()).getChannelData(0), rate / 2));
        }
        return levels;
      },
      { bytes, effectsPath: EFFECTS },
    );
    levels.forEach((level) => expect(Math.abs(level - levels[0])).toBeLessThan(0.3));
  });

  test("another amp, or the amp off and on, comes in without a click", async ({ page }) => {
    await keep(page, [
      { id: "soft", model: modelOf(1), trimDb: 0 },
      { id: "hard", model: modelOf(4), trimDb: -6 },
    ]);
    const samples = await page.evaluate(async (path) => {
      const fx = await import(/* @vite-ignore */ path);
      const rate = 48_000;
      const context = new OfflineAudioContext(1, rate * 3, rate);
      const source = new OscillatorNode(context, { frequency: 220 });
      const level = new GainNode(context, { gain: 0.3 });
      const amp = await fx.createEffect(context, "amp", {}, { file: "soft" });
      await amp.loaded();
      source.connect(level);
      fx.connectChain(level, [amp], context.destination);
      const at = (seconds: number, change: () => void | Promise<void>) =>
        void context.suspend(seconds).then(async () => {
          await change();
          void context.resume();
        });
      at(0.5, () => {
        amp.setFile("hard");
        return amp.loaded();
      });
      at(1, () => amp.setBypassed(true));
      // Time for it to go to rest, which happens by the clock on the wall.
      at(1.2, () => new Promise((resolve) => setTimeout(resolve, 200)));
      at(1.5, () => amp.setBypassed(false));
      at(2, () => {
        amp.setFile(null);
      });
      source.start();
      return Array.from((await context.startRendering()).getChannelData(0));
    }, EFFECTS);
    const largest = (from: number, to: number, value: (index: number) => number) => {
      let most = 0;
      for (let index = Math.round(from * 48_000); index < to * 48_000; index += 1) {
        most = Math.max(most, Math.abs(value(index)));
      }
      return most;
    };
    const peak = (from: number, to: number) => largest(from, to, (index) => samples[index]);
    const step = (from: number, to: number) => largest(from, to, (index) => samples[index] - samples[index - 1]);
    // Each of them is heard: tanh(0.3); tanh(1.2) 6 dB lower; the sound as it is; the amp again; none.
    expect(peak(0.3, 0.5)).toBeCloseTo(Math.tanh(0.3), 2);
    expect(peak(0.8, 1)).toBeCloseTo(Math.tanh(1.2) * 0.501, 2);
    expect(peak(1.3, 1.5)).toBeCloseTo(0.3, 2);
    expect(peak(1.8, 2)).toBeCloseTo(Math.tanh(1.2) * 0.501, 2);
    expect(peak(2.5, 3)).toBeCloseTo(0.3, 2);
    // Nowhere does the wave jump further than the steeper of the two sounds does by itself.
    expect(step(0.3, 3)).toBeLessThan(step(0.8, 1) * 1.1);
  });

  test("an amp that is switched off takes no processor time", async ({ page }) => {
    await keep(page, [{ id: "heavy", model: heavyAmpModel() }]);
    const { on, off } = await page.evaluate(async (path) => {
      const fx = await import(/* @vite-ignore */ path);
      const rate = 48_000;
      const context = new OfflineAudioContext(1, rate * 11, rate);
      const source = new OscillatorNode(context, { frequency: 220 });
      const amp = await fx.createEffect(context, "amp", {}, { file: "heavy" });
      await amp.loaded();
      fx.connectChain(source, [amp], context.destination);
      const times: number[] = [];
      const at = (seconds: number, change?: () => void | Promise<void>) =>
        void context.suspend(seconds).then(async () => {
          times.push(performance.now());
          await change?.();
          times.push(performance.now());
          void context.resume();
        });
      at(0.5);
      at(5.5, () => amp.setBypassed(true));
      at(5.6, () => new Promise((resolve) => setTimeout(resolve, 200)));
      at(10.6);
      source.start();
      await context.startRendering();
      return { on: times[2] - times[1], off: times[6] - times[5] };
    }, EFFECTS);
    expect(off).toBeLessThan(on / 5);
  });

  test("the delay of a speaker file is known when a take is put in its place", async ({ page }) => {
    const late = new Float32Array(1024);
    late[480] = 1;
    const bytes = Array.from(new Uint8Array(wavFile("late.wav", late).buffer as ArrayBuffer));
    const [builtIn, real] = await page.evaluate(async (bytes) => {
      const paths = ["tones/openTone", "effects/rack", "effects/presets", "recording/rackLatency"];
      const [{ openTone }, { EffectRack }, { board }, { rackLatencyMs }] = await Promise.all(
        paths.map((path) => import(/* @vite-ignore */ `/src/features/${path}.ts`)),
      );
      const tone = await openTone("cabinet", new File([new Uint8Array(bytes)], "late.wav"));
      // From now on a file takes a while to read: the measuring has to wait for it.
      const decode = BaseAudioContext.prototype.decodeAudioData;
      BaseAudioContext.prototype.decodeAudioData = async function (data: ArrayBuffer) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return decode.call(this, data);
      };
      const delays: number[] = [];
      for (const file of [undefined, tone]) {
        const rack = new EffectRack();
        const settings = board({ cabinet: { enabled: true } }) as Array<{ kind: string }>;
        rack.setBoard(settings.map((effect) => (effect.kind === "cabinet" && file ? { ...effect, file } : effect)), true);
        delays.push(await rackLatencyMs(rack, 48_000));
      }
      return delays;
    }, bytes);
    // A filter starts at once; this speaker answers 480 samples later.
    expect(builtIn).toBeLessThan(1);
    expect(real).toBeCloseTo(10, 0);
  });
});
